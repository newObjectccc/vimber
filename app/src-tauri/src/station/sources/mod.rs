//! Read-only providers. Cursor advancement and the complete batch commit in
//! one transaction. A failed fetch cannot clear the last successful inbox.
pub(super) mod account;
mod auth;
mod http;
pub(super) mod linear;
mod providers;

use super::{
    db, files,
    model::{FeedState, Item},
};
use crate::poll::now_ms;
use http::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

const LINEAR: &str = "linear.mine";
const OUTLOOK: &str = "outlook.flagged";
const FEISHU: &str = "feishu.my_tasks";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Sync {
    pub source: String,
    pub token: Option<String>,
    pub remember: Option<bool>,
    pub folder: Option<String>,
    #[serde(default)]
    pub full: bool,
}

pub(super) fn validate(source: &str) -> Result<(), String> {
    if matches!(source, LINEAR | OUTLOOK | FEISHU) || source.strip_prefix("file.").is_some_and(files::name) {
        Ok(())
    } else {
        Err(crate::language::text("Unknown data source", "未知数据源").into())
    }
}

pub fn has(home: &Path, source: &str, oauth: bool) -> bool {
    source.starts_with("file.") || auth::has(home, if source == LINEAR && oauth { linear::KEY } else { source })
}

pub fn sync(home: &Path, request: Sync) -> Result<Value, String> {
    let source = &request.source;
    validate(source)?;
    let _lock = files::lock(home, source)?;
    let mut conn = db::open(home)?;
    let previous = db::feed(&conn, source)?;
    if source == LINEAR && previous.as_ref().is_some_and(|s| s.oauth) {
        if request.token.as_ref().is_some_and(|s| !s.is_empty()) {
            return Err(crate::language::text("Already authorized in the browser. Disconnect before switching accounts.", "已通过浏览器授权，请先断开后再换账号").into());
        }
        return linear::sync(home, &mut conn, previous.unwrap());
    }
    let was_saved = previous.as_ref().is_some_and(|p| p.remembered);
    let mut state = previous.clone().unwrap_or_else(|| FeedState {
        source: source.clone(),
        ..FeedState::default()
    });
    let mut full = request.full || source != OUTLOOK || state.cursor.is_empty();
    let items = if source.starts_with("file.") {
        let (account, items) = providers::local(home, source)?;
        state.account = account;
        items
    } else {
        let token = match request.token.as_deref().filter(|s| !s.is_empty()) {
            Some(value) => value.to_string(),
            None => auth::read(home, source, was_saved)?,
        };
        let client = Client::new(source, &token)?;
        let batch = fetch_remote(&client, &request, &mut state, &mut full)?;
        auth::save(home, source, &token, state.remembered, was_saved)?;
        batch
    };
    state.at = now_ms();
    db::write(&mut conn, |c| db::sync(c, &state, full, &items))?;
    Ok(json!({"more":state.more, "count":items.iter().filter(|(_,present)| *present).count()}))
}

// The built-in workflow and signed sources share the same identity checks,
// read-only HTTP clients, folder validation and delta handling. A source
// package never supplies a URL, cursor, token, account or request parameters.
fn fetch_remote(
    client: &Client,
    request: &Sync,
    state: &mut FeedState,
    full: &mut bool,
) -> Result<providers::Batch, String> {
    let account = providers::identity(client, &request.source)?;
    if !state.account.is_empty() && state.account != account {
        return Err(crate::language::text("Different account detected. Disconnect the original account first. Dispatched tasks keep their original account records.", "检测到另一个账号，请先断开原账号再连接。已派任务保留原账号记录").into());
    }
    state.account = account;
    state.source.clone_from(&request.source);
    if request.source == OUTLOOK {
        let folder = request.folder.as_deref().unwrap_or(&state.folder).trim();
        let folder = if folder.is_empty() { "inbox" } else { folder };
        if folder.len() > 512 {
            return Err(crate::language::text("Folder ID too long", "文件夹 ID 过长").into());
        }
        *full |= folder != state.folder;
        state.folder = folder.to_string();
        if *full {
            state.cursor.clear();
        }
    }
    let items = providers::fetch(client, state)?;
    state.remembered = request.remember.unwrap_or(state.remembered);
    Ok(items)
}

pub fn disconnect(home: &Path, source: &str) -> Result<(), String> {
    validate(source)?;
    let _lock = files::lock(home, source)?;
    let mut conn = db::open(home)?;
    let state = db::feed(&conn, source)?.unwrap_or_default();
    let key = if source == LINEAR && state.oauth {
        linear::KEY
    } else {
        source
    };
    auth::remove(home, key, state.remembered)?;
    db::write(&mut conn, |c| db::disconnect(c, source))
}

/// Never silently fall back to the cached copy when review requires a live read.
pub fn reread(home: &Path, old: &Item) -> Result<Item, String> {
    let conn = db::open(home)?;
    if old.source == "manual" {
        return db::item(&conn, &old.id);
    }
    validate(&old.source)?;
    let _lock = files::lock(home, &old.source)?;
    let state = db::feed(&conn, &old.source)?.ok_or(crate::language::text("Source disconnected. Reconnect the original account.", "来源已断开，请重新连接原账号"))?;
    if old.account != state.account {
        return Err(crate::language::text("Source account changed. Paused.", "来源账号已改变，已暂停").into());
    }
    if old.source.starts_with("file.") {
        return providers::local(home, &old.source)?
            .1
            .into_iter()
            .map(|x| x.0)
            .find(|i| i.id == old.id)
            .ok_or(crate::language::text("Original task no longer in file", "原任务已不在文件中").into());
    }
    if old.source == LINEAR && state.oauth {
        return linear::reread(home, &state, old);
    }
    let token = auth::read(home, &old.source, state.remembered)?;
    providers::one(&Client::new(&old.source, &token)?, old)
}

#[cfg(test)]
mod tests;
