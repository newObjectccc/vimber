//! One authorization for the bundled station. The old GraphQL credential
//! slot is separate, including when upgrading an existing installation.
mod comments;
mod issues;
mod mcp;
mod oauth;

use super::{auth, db, files, http, now_ms, providers::Batch, FeedState, Item, LINEAR};
use oauth::{Attempt, Grant};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::Path;

pub use oauth::cancel;
pub(super) const KEY: &str = "linear.mcp";
const ISSUER: &str = "https://mcp.linear.app";

struct Http {
    origin: String,
    resource: String,
    agent: ureq::Agent,
}

impl Http {
    fn new() -> Self {
        Self {
            origin: ISSUER.to_owned(),
            resource: format!("{ISSUER}/mcp"),
            agent: http::agent(true),
        }
    }
    fn resource(&self) -> &str {
        &self.resource
    }
    fn endpoint(&self, path: &str) -> String {
        format!("{}/{path}", self.origin)
    }
}

fn http_error(code: u16, fallback: &str) -> String {
    match code {
        401 | 403 => mcp::msg_auth().to_string(),
        429 => crate::language::text("Linear rate limit reached. Refresh later.", "Linear 暂时限流，请稍后刷新").into(),
        500..=599 => crate::language::text("Linear temporarily unavailable. Try again later.", "Linear 服务暂不可用，请稍后重试").into(),
        _ => format!("{fallback}（HTTP {code}）"),
    }
}

fn save(home: &Path, grant: &Grant, remembered: bool) -> Result<(), String> {
    let encoded = serde_json::to_string(grant).map_err(|_| crate::language::text("Can’t save Linear authorization", "无法保存 Linear 授权"))?;
    auth::save(home, KEY, &encoded, remembered, false)
}

fn authorized<T>(
    home: &Path,
    state: &FeedState,
    request: impl Fn(&Http, &str) -> Result<T, String>,
) -> Result<T, String> {
    let http = Http::new();
    let grant = auth::read(home, KEY, state.remembered)?;
    let mut grant: Grant = serde_json::from_str(&grant).map_err(|_| mcp::msg_auth())?;
    let expired = grant.expired();
    if expired {
        grant.refresh(&http)?;
        save(home, &grant, state.remembered)?;
    }
    match request(&http, &grant.access_token) {
        Err(e) if !expired && mcp::is_auth_error(&e) && grant.refresh_token.is_some() => {
            grant.refresh(&http)?;
            save(home, &grant, state.remembered)?;
            request(&http, &grant.access_token)
        }
        other => other,
    }
}

fn read(home: &Path, state: &FeedState) -> Result<Batch, String> {
    let (account, items) = authorized(home, state, issues::read)?;
    if account != state.account {
        return Err(crate::language::text("Linear account changed. Disconnect and authorize again.", "Linear 账号已变化，请先断开再重新授权").into());
    }
    Ok(items)
}

// Resolve the upstream Issue from a still-present local revision. Never accept
// arbitrary account IDs, remote IDs or a query from a driver.
pub fn comments(home: &Path, conn: &Connection, id: &str, version: &str) -> Result<Value, String> {
    let _lock = files::lock(home, LINEAR)?;
    let item = db::original(conn, id, Some(version))?;
    let state = db::feed(conn, LINEAR)?.ok_or(crate::language::text("Connect Linear first", "请先连接 Linear"))?;
    if item.source != LINEAR || item.account != state.account {
        return Err(crate::language::text("Linear account or task changed. Refresh the list.", "Linear 账号或任务已变化，请刷新列表").into());
    }
    let rows = if state.oauth {
        authorized(home, &state, |http, token| {
            comments::read(http, token, &item)
        })?
    } else {
        let token = auth::read(home, LINEAR, state.remembered)?;
        comments::graphql(&http::Client::new(LINEAR, &token)?, &item)?
    };
    Ok(json!(rows))
}

fn commit(conn: &mut Connection, mut state: FeedState, items: Batch) -> Result<Value, String> {
    state.at = now_ms();
    db::write(conn, |c| db::sync(c, &state, true, &items))?;
    Ok(json!({"count":items.len(),"remembered":state.remembered}))
}

mod adapter;
pub(in crate::station) use adapter::read as adapter;

pub fn connect(home: &Path, job: &str) -> Result<Value, String> {
    connect_with(home, job, issues::read, None)
}

fn connect_with(
    home: &Path,
    job: &str,
    query: impl FnOnce(&Http, &str) -> Result<(String, Batch), String>,
    binding: Option<(&crate::Core, &crate::plugin_store::extensions::Active)>,
) -> Result<Value, String> {
    let attempt = Attempt::new(job)?;
    let _lock = files::lock(home, LINEAR)?;
    let mut conn = db::open(home)?;
    let old = db::feed(&conn, LINEAR)?;
    let http = Http::new();
    let grant = oauth::authorize(&http, &attempt, crate::station::open)?;
    attempt.check()?;
    let (account, items) = query(&http, &grant.access_token)?;
    attempt.check()?;
    if old.as_ref().is_some_and(|f| f.account != account) {
        return Err(crate::language::text("Authorized account differs from local records. Disconnect the original account first.", "授权账号与本地记录不同，请先断开原账号再连接").into());
    }
    let publish = || {
        attempt.check()?;
        let remembered = save(home, &grant, true).is_ok();
        if !remembered {
            if old.as_ref().is_some_and(|f| f.oauth && f.remembered) {
                return Err(crate::language::text("Can’t update Keychain. Previous authorization kept.", "无法更新钥匙串，原授权保留").into());
            }
            save(home, &grant, false)?;
        }
        let result = commit(
            &mut conn,
            FeedState {
                source: LINEAR.into(),
                account,
                remembered,
                oauth: true,
                ..Default::default()
            },
            items,
        )?;
        if let Some(previous) = old.filter(|f| !f.oauth) {
            auth::remove(home, LINEAR, previous.remembered)?;
        }
        Ok(result)
    };
    if let Some((core, source)) = binding {
        crate::station::require_driver(core, &db::open(home)?, "work-station")?;
        source.commit(home, publish)
    } else {
        publish()
    }
}

pub(super) fn sync(home: &Path, conn: &mut Connection, state: FeedState) -> Result<Value, String> {
    let items = read(home, &state)?;
    commit(conn, state, items)
}

pub(super) fn reread(home: &Path, state: &FeedState, old: &Item) -> Result<Item, String> {
    read(home, state)?
        .into_iter()
        .find(|(i, _)| i.id == old.id)
        .map(|(i, _)| i)
        .ok_or_else(|| crate::language::text("Issue closed or reassigned. Refresh the list.", "该 Issue 已关闭或改派，请刷新列表").into())
}

#[cfg(test)]
mod tests;
