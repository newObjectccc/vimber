//! Layout stays in state.json. A transactional journal owns task identity,
//! immutable dispatch inputs, links, worker receipts and completion.
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};

use super::model::*;

fn sql(e: rusqlite::Error) -> String {
    if matches!(e.sqlite_error_code(), Some(rusqlite::ErrorCode::ConstraintViolation)) {
        crate::language::text("Task or session already being handled. Refresh to see the existing workflow.", "已有相同任务或会话正在处理，请刷新查看原流程").into()
    } else {
        crate::tr_format!("Work Station database error · {e}", "工作台数据库错误：{e}")
    }
}

fn encode<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|_| crate::language::text("Couldn’t encode Work Station record", "工作台记录编码失败").to_string())
}
fn decode<T: DeserializeOwned>(value: String) -> Result<T, String> {
    serde_json::from_str(&value).map_err(|_| crate::language::text("Incompatible record format. Keep the database and check your app version.", "记录格式不兼容，请保留数据库并检查应用版本").to_string())
}

pub fn open(home: &Path) -> Result<Connection, String> {
    let path = home.join("station.sqlite3");
    let c = crate::private_store::sqlite(&path)?;
    let version: i32 = c
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(sql)?;
    if version > 1 {
        return Err(crate::language::text("Database created by a newer Work Station. Update the app.", "数据库由更新的工作台创建，请升级应用").into());
    }
    if version == 0 {
        c.execute_batch(
            "
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS changes (id INTEGER PRIMARY KEY CHECK(id=1), n INTEGER NOT NULL);
            INSERT OR IGNORE INTO changes VALUES (1,0);
            CREATE TABLE IF NOT EXISTS switches (plugin TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS feeds (source TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS items (
                id TEXT PRIMARY KEY, source TEXT NOT NULL, account TEXT NOT NULL,
                present INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS source_index ON items(source,account);
            CREATE TABLE IF NOT EXISTS runs (
                id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS claims (
                item TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id));
            CREATE TABLE IF NOT EXISTS cards (
                id TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id));
            CREATE TABLE IF NOT EXISTS writers (
                workspace TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id));
            CREATE TABLE IF NOT EXISTS evidence (
                run TEXT PRIMARY KEY REFERENCES runs(id), patch TEXT NOT NULL);
            PRAGMA user_version = 1;
            COMMIT;
        ",
        )
        .map_err(sql)?;
    }
    // Additive storage, so older installations still read existing workflows.
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS source_threads (
        item TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, version TEXT NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS source_links (
        item TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, version TEXT NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS duty_drafts (
        issue TEXT PRIMARY KEY, day TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS linear_delegations (
        id TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS linear_launches (
        id TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);",
    )
    .map_err(sql)?;
    Ok(c)
}

pub fn write<T>(conn: &mut Connection, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql)?;
    let output = f(&tx)?;
    tx.execute("UPDATE changes SET n=n+1 WHERE id=1", []).map_err(sql)?;
    tx.commit().map_err(sql)?;
    Ok(output)
}

pub(super) fn list<T: DeserializeOwned>(conn: &Connection, stmt: &str) -> Result<Vec<T>, String> {
    let mut q = conn.prepare(stmt).map_err(sql)?;
    let rows = q.query_map([], |r| r.get::<_, String>(0)).map_err(sql)?;
    rows.map(|r| decode(r.map_err(sql)?)).collect()
}

pub fn switches(conn: &Connection) -> Result<Value, String> {
    let mut obj = json!({});
    let mut stmt = conn.prepare("SELECT plugin,enabled FROM switches").map_err(sql)?;
    let entries = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))
        .map_err(sql)?;
    for entry in entries {
        let (plugin, enabled) = entry.map_err(sql)?;
        obj[plugin] = json!(enabled);
    }
    Ok(obj)
}

pub fn toggle(conn: &Connection, plugin: &str, enabled: Option<bool>) -> Result<(), String> {
    if !super::files::name(plugin) {
        return Err(crate::language::text("Invalid plugin ID", "插件标识无效").into());
    }
    if let Some(enabled) = enabled {
        conn.execute(
            "INSERT OR REPLACE INTO switches VALUES(?1,?2)",
            params![plugin, enabled],
        )
        .map_err(sql)?;
    } else {
        conn.execute("DELETE FROM switches WHERE plugin=?1", [plugin])
            .map_err(sql)?;
    }
    Ok(())
}

pub fn feed(conn: &Connection, source: &str) -> Result<Option<FeedState>, String> {
    conn.query_row("SELECT data FROM feeds WHERE source=?1", [source], |r| r.get(0))
        .optional()
        .map_err(sql)?
        .map(decode)
        .transpose()
}

pub fn item(conn: &Connection, id: &str) -> Result<Item, String> {
    original(conn, id, None)
}

// A reply reminder can outlive local task archival. Only open its exact,
// still-connected version. Hidden inputs must never become dispatchable.
pub fn original(conn: &Connection, id: &str, version: Option<&str>) -> Result<Item, String> {
    decode(
        conn.query_row(
            "SELECT data FROM items WHERE id=?1 AND present AND
             ((?2 IS NULL AND NOT hidden) OR json_extract(data,'$.version')=?2)",
            params![id, version],
            |r| r.get(0),
        )
        .optional()
        .map_err(sql)?
        .ok_or(crate::language::text("Task expired, removed or outside this account. Sync again.", "任务已失效、移除或不在当前账号，请重新同步"))?,
    )
}

pub fn put(conn: &Connection, item: &Item, present: bool) -> Result<(), String> {
    // Archiving applies only to the version the user saw. Repeated full
    // scans must not resurrect it, but a revised requirement belongs in
    // pending even when the provider reuses the same issue ID.
    conn.execute(
        "INSERT INTO items(id,source,account,present,data) VALUES(?1,?2,?3,?4,?5)
        ON CONFLICT(id) DO UPDATE SET present=excluded.present,data=excluded.data,
        hidden=CASE WHEN items.hidden AND json_extract(items.data,'$.version')=?6 THEN 1 ELSE 0 END",
        params![item.id, item.source, item.account, present, encode(item)?, item.version],
    )
    .map_err(sql)?;
    Ok(())
}

pub fn disconnect(conn: &Connection, source: &str) -> Result<(), String> {
    conn.execute("DELETE FROM source_links WHERE item IN (SELECT id FROM items WHERE source=?1)", [source])
        .map_err(sql)?;
    conn.execute("DELETE FROM source_threads WHERE item IN (SELECT id FROM items WHERE source=?1)", [source])
        .map_err(sql)?;
    conn.execute("DELETE FROM feeds WHERE source=?1", [source])
        .map_err(sql)?;
    conn.execute("DELETE FROM items WHERE source=?1", [source])
        .map_err(sql)?;
    Ok(())
}

pub fn sync(conn: &Connection, state: &FeedState, full: bool, items: &[(Item, bool)]) -> Result<(), String> {
    if full {
        conn.execute("UPDATE items SET present=0 WHERE source=?1", [&state.source])
            .map_err(sql)?;
    }
    for (item, present) in items {
        if *present {
            put(conn, item, true)?;
        } else {
            conn.execute("UPDATE items SET present=0 WHERE id=?1", [&item.id])
                .map_err(sql)?;
        }
    }
    conn.execute(
        "INSERT OR REPLACE INTO feeds VALUES(?1,?2)",
        params![state.source, encode(state)?],
    )
    .map_err(sql)?;
    Ok(())
}

pub fn hide(conn: &Connection, id: &str, version: &str, hidden: bool) -> Result<(), String> {
    let n = conn
        .execute(
            "UPDATE items SET hidden=?1 WHERE id=?2 AND present AND json_extract(data,'$.version')=?3
             AND id NOT IN (SELECT item FROM claims)",
            params![hidden, id, version],
        )
        .map_err(sql)?;
    if n == 0 {
        return Err(crate::language::text("Task updated, removed or in progress. Refresh and check.", "任务已更新、移除或正在处理中，请刷新后核对").into());
    }
    Ok(())
}

/// One decision can cover a mail thread and its issue. Do not let a stale
/// confirmation hide just the first few sources or a newly claimed item.
pub fn archive_brief(conn: &mut Connection, items: &[Ref]) -> Result<(), String> {
    if items.is_empty() {
        return Err(crate::language::text("Choose material to archive first", "请先选择要归档的资料").into());
    }
    write(conn, |c| {
        for r in items {
            item(c, &r.id)?;
            hide(c, &r.id, &r.version, true)?;
        }
        Ok(())
    })
}

#[test]
fn archive_brief_is_atomic_and_uses_the_confirmed_versions() {
    let dir = super::test_dir();
    let mut c = open(&dir).unwrap();
    let make = |id: &str| {
        let i = Item {
            title: id.into(),
            external: id.into(),
            ..Default::default()
        }
        .finish("manual", "local")
        .unwrap();
        put(&c, &i, true).unwrap();
        Ref {
            id: i.id,
            version: i.version,
        }
    };
    let a = make("PAY-1");
    let b = make("mail");
    let stale = Ref {
        id: b.id.clone(),
        version: "previous".into(),
    };
    assert!(archive_brief(&mut c, &[]).is_err());
    assert!(archive_brief(&mut c, &[a.clone(), stale]).is_err());
    assert!(archive_brief(&mut c, &[a.clone(), a.clone()]).is_err());
    assert!(item(&c, &a.id).is_ok() && item(&c, &b.id).is_ok());
    archive_brief(&mut c, &[a.clone(), b.clone()]).unwrap();
    assert!(original(&c, &a.id, Some("unrelated")).is_err());
    assert_eq!(original(&c, &a.id, Some(&a.version)).unwrap().version, a.version);
    assert!(item(&c, &a.id).is_err() && item(&c, &b.id).is_err());
    hide(&c, &a.id, &a.version, false).unwrap();
    assert!(item(&c, &a.id).is_ok() && item(&c, &b.id).is_err());
    drop(c);
    std::fs::remove_dir_all(dir).unwrap();
}

pub fn runs(conn: &Connection) -> Result<Vec<Run>, String> {
    list(conn, "SELECT data FROM runs ORDER BY at DESC, rowid DESC")
}

pub fn snapshot(conn: &mut Connection, since: Option<u64>) -> Result<Value, String> {
    let tx = conn.transaction().map_err(sql)?;
    let revision: i64 = tx
        .query_row("SELECT n FROM changes WHERE id=1", [], |r| r.get(0))
        .map_err(sql)?;
    if since == Some(revision as u64) {
        return Ok(Value::Null);
    }
    let items: Vec<Item> = list(
        &tx,
        "SELECT data FROM items WHERE present AND NOT hidden ORDER BY rowid DESC",
    )?;
    let hidden: Vec<Item> = list(
        &tx,
        "SELECT data FROM items WHERE present AND hidden ORDER BY rowid DESC",
    )?;
    let mut feeds: Vec<FeedState> = list(&tx, "SELECT data FROM feeds")?;
    for feed in &mut feeds {
        feed.cursor.clear();
    }
    let runs = runs(&tx)?;
    let delegations: Vec<Value> = list(
        &tx,
        "SELECT data FROM linear_delegations ORDER BY at DESC, rowid DESC",
    )?;
    let launches: Vec<Value> = list(
        &tx,
        "SELECT data FROM linear_launches ORDER BY at DESC, rowid DESC",
    )?;
    tx.commit().map_err(sql)?;
    Ok(
        json!({ "revision": revision, "items":items, "hidden":hidden, "feeds":feeds, "runs":runs, "launches":launches, "delegations":delegations }),
    )
}

pub fn find(conn: &Connection, id: &str) -> Result<Option<Run>, String> {
    conn.query_row("SELECT data FROM runs WHERE id=?1", [id], |r| r.get(0))
        .optional()
        .map_err(sql)?
        .map(decode)
        .transpose()
}

pub fn get(conn: &Connection, id: &str, seq: u64) -> Result<Run, String> {
    let run = find(conn, id)?.ok_or(crate::language::text("Dispatch not found", "未找到这次派发"))?;
    if run.seq != seq {
        return Err(crate::language::text("Workflow updated. Check the latest status.", "流程已有更新，请查看最新状态").into());
    }
    Ok(run)
}

pub fn insert(conn: &Connection, run: &Run) -> Result<(), String> {
    if conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM writers WHERE workspace=?1)",
            [run.cwd()],
            |row| row.get::<_, bool>(0),
        )
        .map_err(sql)?
    {
        return Err(crate::language::text("An automatic workflow is using this folder. Choose another worktree or wait for it to finish.", "此目录正由自动流程使用，请选择独立工作树或等待原流程结束").into());
    }
    if run.auto && runs(conn)?.iter().any(|r| !r.phase.closed() && r.cwd() == run.cwd()) {
        return Err(crate::language::text("An unfinished workflow is using this folder. Choose a separate worktree.", "此目录还有未结束流程，请选择独立工作树").into());
    }
    conn.execute(
        "INSERT INTO runs VALUES(?1,?2,?3,?4)",
        params![run.id, run.seq as i64, encode(run)?, crate::poll::now_ms() as i64],
    )
    .map_err(sql)?;
    for item in &run.inputs {
        conn.execute("INSERT INTO claims VALUES(?1,?2)", params![item.id, run.id])
            .map_err(sql)?;
    }
    conn.execute("INSERT INTO cards VALUES(?1,?2)", params![run.card, run.id])
        .map_err(sql)?;
    if run.auto {
        conn.execute("INSERT INTO writers VALUES(?1,?2)", params![run.cwd(), run.id])
            .map_err(|_| crate::language::text("An automatic workflow is active in this workspace. Choose another folder or finish the original workflow first.", "这个工作区已有自动流程，请选独立目录或先完成原流程"))?;
    }
    Ok(())
}

pub fn save(conn: &Connection, run: &Run, expected: u64) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE runs SET seq=?1,data=?2,at=?3 WHERE id=?4 AND seq=?5",
            params![
                run.seq as i64,
                encode(run)?,
                crate::poll::now_ms() as i64,
                run.id,
                expected as i64
            ],
        )
        .map_err(sql)?;
    if changed != 1 || run.seq <= expected {
        return Err(crate::language::text("Workflow changed. Ignored stale action.", "流程已改变，旧操作已忽略").into());
    }
    if run.phase.closed() {
        conn.execute("DELETE FROM claims WHERE run=?1", [&run.id])
            .map_err(sql)?;
        conn.execute("DELETE FROM cards WHERE run=?1", [&run.id]).map_err(sql)?;
        conn.execute("DELETE FROM writers WHERE run=?1", [&run.id])
            .map_err(sql)?;
        if run.phase == Phase::Accepted {
            for input in &run.inputs {
                let reviewed = run.review_inputs.iter().find(|i| i.id == input.id).unwrap_or(input);
                // The review may have re-read a version ahead of the feed.
                // Never overwrite a *different* version synced during review.
                conn.execute(
                    "UPDATE items SET hidden=1,data=?1 WHERE id=?2
                     AND json_extract(data,'$.version') IN (?3,?4)",
                    params![encode(reviewed)?, input.id, input.version, reviewed.version],
                )
                .map_err(sql)?;
            }
        }
    }
    if let Some(card) = &run.review_card {
        if !run.phase.closed() {
            conn.execute("INSERT OR IGNORE INTO cards VALUES(?1,?2)", params![card, run.id])
                .map_err(sql)?;
        }
    }
    Ok(())
}

pub fn freeze(conn: &Connection, run: &Run, patch: &str) -> Result<(), String> {
    conn.execute("INSERT OR REPLACE INTO evidence VALUES(?1,?2)", params![run.id, patch])
        .map_err(sql)?;
    Ok(())
}

pub fn patch(conn: &Connection, id: &str) -> Result<String, String> {
    conn.query_row("SELECT patch FROM evidence WHERE run=?1", [id], |r| r.get(0))
        .optional()
        .map_err(sql)?
        .ok_or(crate::language::text("No frozen changes", "没有冻结的变更").into())
}
