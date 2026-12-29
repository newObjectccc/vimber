//! Bridge to the host's two fixed read-only transports. Only the native
//! layer ever handles credentials or provider-specific pagination.
use super::{auth, db, fetch_remote, now_ms, Client, Item, Sync, FEISHU, OUTLOOK};
use crate::{plugin_store::extensions::Active, station::require_driver, Core};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Credentials {
    token: String,
    remember: bool,
    folder: Option<String>,
}

pub(in crate::station) fn accepts(input: &str) -> bool {
    matches!(input, OUTLOOK | FEISHU)
}

pub(in crate::station) fn forget(
    home: &Path,
    conn: &Connection,
    source: &Active,
) -> Result<(), String> {
    if accepts(&source.input) {
        let saved = db::feed(conn, &source.source)?.is_some_and(|p| p.remembered);
        auth::remove(home, &source.source, saved)?;
    }
    Ok(())
}

fn client(input: &str, token: &str) -> Result<Client, String> {
    #[cfg(feature = "e2e")]
    if let Ok(port) = std::env::var("VIMBER_TEST_ACCOUNT_PORT") {
        // An E2E run with fake credentials can talk only to its own loopback
        // fixture. There is no endpoint override in the shipping binary.
        let port: u16 = port.parse().map_err(|_| crate::language::text("Invalid test port", "无效的测试端口"))?;
        if token != "test-token" {
            return Err(crate::language::text("Test mode accepts mock authorization only", "测试模式仅接受模拟授权").into());
        }
        return Ok(Client::local(input, &format!("http://127.0.0.1:{port}/")));
    }
    Client::new(input, token)
}

pub(in crate::station) fn sync(
    core: &Core,
    conn: &mut Connection,
    source: &Active,
    credentials: Option<Credentials>,
    map: impl FnOnce(&str, Vec<(Item, bool)>) -> Result<Vec<(Item, bool)>, String>,
) -> Result<Value, String> {
    let home = &core.home;
    let previous = db::feed(conn, &source.source)?;
    let saved = previous.as_ref().is_some_and(|p| p.remembered);
    let replacing = previous
        .as_ref()
        .is_some_and(|p| p.source_instance != source.instance);
    let existing = previous.filter(|p| p.source_instance == source.instance);
    if existing.is_none() && credentials.is_none() {
        return Err(crate::language::text("Connect this source first", "请先连接该来源").into());
    }
    let mut state = existing.unwrap_or_default();
    let token = match credentials.as_ref() {
        Some(c) => c.token.trim().to_owned(),
        None => auth::read(home, &source.source, state.remembered)?,
    };
    let request = Sync {
        source: source.input.clone(),
        token: None,
        remember: credentials.as_ref().map(|c| c.remember),
        folder: credentials.and_then(|c| c.folder),
        full: state.cursor.is_empty() || source.input != OUTLOOK,
    };
    let mut full = request.full;
    let client = client(&source.input, &token)?;
    let folder = state.folder.clone();
    let items = fetch_remote(&client, &request, &mut state, &mut full)?;
    if state.access_id.is_empty() || state.folder != folder {
        state.access_id = crate::station::model::uid();
    }
    let items = map(&state.account, items)?;
    state.source.clone_from(&source.source);
    state.source_instance.clone_from(&source.instance);
    state.at = now_ms();
    require_driver(core, conn, "work-station")?;
    source.commit(home, || {
        db::write(conn, |c| {
            if replacing {
                db::disconnect(c, &source.source)?;
            }
            db::sync(c, &state, full, &items)?;
            if request.remember.is_some() {
                auth::save(home, &source.source, &token, state.remembered, saved)?;
            }
            Ok(())
        })
    })?;
    Ok(json!({"more":state.more, "count":items.iter().filter(|(_,present)| *present).count()}))
}
