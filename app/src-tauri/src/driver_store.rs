//! Signed UI drivers are optional. The app owns the trust list and services.
//! The database records user choices, including removal of a bundled default.
use crate::private_store::{read, sqlite};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use uuid::Uuid;

mod updates;

pub(crate) const LIMIT: usize = 512 * 1024;
const DOMAIN: &str = "Vimber driver v1\n";
fn msg_changed() -> &'static str {
    crate::language::text("Official plugin changed. Reload and retry.", "官方插件已变化，请重新加载后重试")
}
fn msg_bad_signature() -> &'static str {
    crate::language::text("Invalid official plugin signature. Download again.", "官方插件签名无效，请重新下载")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Publisher {
    service: String,
    repository: String,
    public_key: String,
}
type Publishers = BTreeMap<String, Publisher>;

fn publishers() -> &'static Publishers {
    static TRUST: OnceLock<Publishers> = OnceLock::new();
    TRUST.get_or_init(|| {
        serde_json::from_str(include_str!("../../plugins/official-keys.json"))
            .expect("invalid driver trust list")
    })
}

pub(crate) fn reserved(id: &str) -> bool {
    publishers().contains_key(id)
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Catalog,
    Require {
        id: String,
    },
    Activate {
        drivers: BTreeMap<String, Option<String>>,
    },
    Check {
        id: String,
        expected: Option<String>,
    },
    FetchOfficial {
        id: String,
    },
    Configure {
        id: String,
        expected: Option<String>,
        repo: String,
        automatic: bool,
        pinned: bool,
    },
    ApplyQueued {
        id: String,
        expected: Option<String>,
        content: String,
    },
    Queue {
        id: String,
        expected: Option<String>,
        content: Option<String>,
    },
    Rollback {
        id: String,
        expected: Option<String>,
    },
    Install {
        id: String,
        expected: Option<String>,
        content: String,
    },
    Remove {
        id: String,
        expected: Option<String>,
    },
    Restore {
        id: String,
        expected: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    format: String,
    payload: String,
    signature: String,
}

fn verify(id: &str, publisher: &Publisher, raw: &str) -> Result<(), String> {
    if raw.len() > LIMIT {
        return Err(crate::language::text("Official plugin exceeds 512 KiB", "官方插件超过 512 KiB").into());
    }
    let env: Envelope = serde_json::from_str(raw).map_err(|_| crate::language::text("Corrupt official plugin file", "官方插件文件损坏"))?;
    if env.format != "vimber-driver/1" {
        return Err(crate::language::text("Incompatible official plugin format", "官方插件格式不兼容").into());
    }
    let key: [u8; 32] = STANDARD
        .decode(&publisher.public_key)
        .ok()
        .and_then(|b| b.try_into().ok())
        .ok_or(msg_bad_signature())?;
    let signature = STANDARD
        .decode(env.signature)
        .ok()
        .and_then(|s| Signature::from_slice(&s).ok())
        .ok_or(msg_bad_signature())?;
    VerifyingKey::from_bytes(&key)
        .map_err(|_| msg_bad_signature())?
        .verify_strict(format!("{DOMAIN}{}", env.payload).as_bytes(), &signature)
        .map_err(|_| msg_bad_signature())?;
    let p: Value = serde_json::from_str(&env.payload).map_err(|_| crate::language::text("Corrupt plugin details", "插件信息损坏"))?;
    let version: Vec<_> = p["version"].as_str().unwrap_or("").split('.').collect();
    if p["api"] != 1
        || p["serviceVersion"] != 1
        || p["id"] != id
        || p["service"] != publisher.service
        || p["entry"]["api"] != 1
        || p["entry"]["id"] != id
        || p["entry"]["view"]["slot"] != "sidebar.top"
        || !p["code"].as_str().is_some_and(|v| !v.trim().is_empty())
        || !p["css"].is_string()
        || version.len() != 3
        || version.iter().any(|v| {
            v.is_empty()
                || v.len() > 6
                || (v.len() > 1 && v.starts_with('0'))
                || !v.bytes().all(|c| c.is_ascii_digit())
        })
    {
        return Err(crate::language::text("Incompatible official plugin ID, version or API", "官方插件标识、版本或接口不兼容").into());
    }
    Ok(())
}

fn plugins_dir() -> Result<PathBuf, String> {
    let path = std::env::current_exe().map_err(|_| crate::language::text("Application folder not found", "找不到应用目录"))?;
    let parent = path.parent().ok_or(crate::language::text("Application folder not found", "找不到应用目录"))?;
    if parent.ends_with("Contents/MacOS") {
        Ok(parent.parent().unwrap().join("Resources/Plugins"))
    } else {
        Ok(parent.join("Plugins"))
    }
}

fn bundled(dir: &Path, id: &str, publisher: &Publisher) -> Result<Option<String>, String> {
    if !dir.try_exists().map_err(|_| crate::language::text("Can’t check bundled plugins folder", "无法检查随附插件目录"))? {
        return Ok(None);
    }
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(crate::language::text("Invalid bundled plugins folder", "随附插件目录无效").into());
    }
    let path = dir.join(format!("{id}.vimber"));
    if !path.try_exists().map_err(|_| crate::language::text("Can’t inspect bundled plugin", "无法检查随附插件"))? {
        return Ok(None);
    }
    let raw = read(&path, LIMIT as u64)?;
    verify(id, publisher, &raw)?;
    Ok(Some(raw))
}

fn sql(e: rusqlite::Error) -> String {
    crate::tr_format!("Official plugin storage error · {e}", "官方插件存储错误：{e}")
}

fn open(home: &Path) -> Result<Connection, String> {
    let conn = sqlite(&home.join("drivers.sqlite3"))?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS drivers (
        id TEXT PRIMARY KEY, revision TEXT NOT NULL, removed INTEGER NOT NULL, content TEXT
    );
    CREATE TABLE IF NOT EXISTS driver_updates (
        id TEXT PRIMARY KEY, repo TEXT NOT NULL DEFAULT '', automatic INTEGER NOT NULL DEFAULT 1,
        pinned INTEGER NOT NULL DEFAULT 0, previous TEXT, queued TEXT
    );",
    )
    .map_err(sql)?;
    Ok(conn)
}

#[derive(Default)]
struct Choice {
    revision: Option<String>,
    removed: bool,
    content: Option<String>,
}

fn choice(conn: &Connection, id: &str) -> Result<Choice, String> {
    conn.query_row(
        "SELECT revision,removed,substr(content,1,?2) FROM drivers WHERE id=?1",
        params![id, (LIMIT + 1) as i64],
        |row| {
            Ok(Choice {
                revision: row.get(0)?,
                removed: row.get(1)?,
                content: row.get(2)?,
            })
        },
    )
    .optional()
    .map(|v| v.unwrap_or_default())
    .map_err(sql)
}

fn catalog(conn: &Connection, dir: &Path, trust: &Publishers) -> Result<Value, String> {
    let mut rows = Vec::new();
    for (id, publisher) in trust {
        let row = choice(conn, id)?;
        let default = bundled(dir, id, publisher);
        // Isolate a damaged installation. A bad override must never silently
        // switch the user back to another release or execute its contents.
        let installed = row
            .content
            .as_deref()
            .map(|raw| verify(id, publisher, raw).map(|_| raw))
            .transpose();
        rows.push(json!({
            "id":id, "revision":row.revision, "removed":row.removed,
            "updates":updates::settings(conn, id)?,
            "error":installed.as_ref().err(), "content":installed.ok().flatten(),
            "bundleError":default.as_ref().err(), "bundled":default.ok().flatten(),
        }));
    }
    Ok(Value::Array(rows))
}

// Service access is granted only after a verified driver factory has been
// mounted. A catalog read alone (e.g. for the derivation wizard) grants nothing.
#[derive(Default)]
pub(crate) struct Access(Mutex<BTreeMap<String, Option<String>>>);

impl Access {
    #[cfg(test)]
    pub(crate) fn mounted_for_test(id: &str) -> Self {
        Self(Mutex::new(BTreeMap::from([(id.to_owned(), None)])))
    }

    // Negotiate against the exact signed provider mounted in this window.
    pub(crate) fn require_source(&self, home: &Path, minimum: [u32; 3]) -> Result<(), String> {
        let id = "work-station";
        self.require(home, id)?;
        let state = choice(&open(home)?, id)?;
        let raw = match state.content {
            Some(value) => value,
            None => bundled(&plugins_dir()?, id, &publishers()[id])?.ok_or(msg_changed())?,
        };
        verify(id, &publishers()[id], &raw)?;
        let env: Envelope = serde_json::from_str(&raw).map_err(|_| msg_changed())?;
        let pack: Value = serde_json::from_str(&env.payload).map_err(|_| msg_changed())?;
        let version = pack["version"].as_str()
            .and_then(crate::plugin_store::extensions::version).ok_or(msg_changed())?;
        if pack["extensionPoints"]["workstation.source"] != 1
            || version[0] != minimum[0] || version < minimum {
            return Err(crate::language::text("Incompatible with the current Work Station. Update and try again.", "来源与当前 Work Station 不兼容，请更新后再试").into());
        }
        self.require(home, id)
    }

    pub(crate) fn require(&self, home: &Path, id: &str) -> Result<(), String> {
        let active = self.0.lock().map_err(|_| msg_changed())?;
        let expected = active
            .get(id)
            .ok_or(crate::language::text("Install and enable the official plugin in the plugin manager first", "请先在插件管理中安装并启用对应的官方插件"))?;
        // A different instance may have removed or replaced the package.
        // Check the short revision, without loading code on every service call.
        let actual: Option<String> = open(home)?
            .query_row("SELECT revision FROM drivers WHERE id=?1", [id], |r| {
                r.get(0)
            })
            .optional()
            .map_err(sql)?;
        if expected != &actual {
            return Err(msg_changed().into());
        }
        Ok(())
    }
}

fn activate(
    conn: &Connection,
    dir: &Path,
    trust: &Publishers,
    id: &str,
    revision: &Option<String>,
) -> Result<(), String> {
    let publisher = trust.get(id).ok_or(crate::language::text("Unknown official plugin", "未知官方插件"))?;
    let choice = choice(conn, id)?;
    if choice.removed || choice.revision != *revision {
        return Err(msg_changed().into());
    }
    if let Some(content) = choice.content {
        verify(id, publisher, &content)?;
    } else if bundled(dir, id, publisher)?.is_none() {
        return Err(msg_changed().into());
    }
    Ok(())
}

fn apply(
    home: &Path,
    dir: &Path,
    trust: &Publishers,
    access: &Access,
    req: Request,
) -> Result<Value, String> {
    if let Request::Require { id } = &req {
        access.require(home, id)?;
        return Ok(Value::Null);
    }
    // Network I/O must never hold the mount mutex, nor a SQLite transaction.
    if let Request::Check { id, expected } = req {
        return updates::check(home, dir, trust, &id, expected);
    }
    if let Request::FetchOfficial { id } = req {
        return updates::fetch_official(trust, &id, updates::get);
    }
    let mut active = access.0.lock().map_err(|_| msg_changed())?;
    if matches!(req, Request::Activate { .. }) {
        active.clear();
    }
    let mut conn = open(home)?;
    let queued = matches!(&req, Request::ApplyQueued { .. });
    let rollback = matches!(&req, Request::Rollback { .. });
    let (id, expected, removed, content) = match req {
        Request::Require { .. } | Request::Check { .. } | Request::FetchOfficial { .. } => unreachable!(),
        Request::Configure {
            id,
            expected,
            repo,
            automatic,
            pinned,
        } => {
            let result = updates::configure(
                &mut conn, dir, trust, &id, expected, &repo, automatic, pinned,
            )?;
            active.remove(&id);
            return Ok(result);
        }
        Request::Queue {
            id,
            expected,
            content,
        } => {
            return updates::queue(&mut conn, dir, trust, &id, expected, content);
        }
        Request::Rollback { id, expected } => {
            let content = updates::settings(&conn, &id)?["previous"]
                .as_str()
                .ok_or(crate::language::text("No previous version to restore", "暂无可回退版本"))?
                .to_owned();
            (id, expected, false, Some(content))
        }
        Request::Activate { drivers } => {
            let mut failures = json!({});
            for (id, revision) in drivers {
                match activate(&conn, dir, trust, &id, &revision) {
                    Ok(()) => {
                        active.insert(id, revision);
                    }
                    Err(error) => failures[id] = json!(error),
                }
            }
            return Ok(failures);
        }
        Request::Catalog => return catalog(&conn, dir, trust),
        Request::ApplyQueued {
            id,
            expected,
            content,
        }
        | Request::Install {
            id,
            expected,
            content,
        } => (id, expected, false, Some(content)),
        Request::Remove { id, expected } => (id, expected, true, None),
        Request::Restore { id, expected } => (id, expected, false, None),
    };
    let publisher = trust.get(&id).ok_or(crate::language::text("Unknown official plugin", "未知官方插件"))?;
    if let Some(raw) = &content {
        verify(&id, publisher, raw)?;
    } else if !removed && bundled(dir, &id, publisher)?.is_none() {
        return Err(crate::language::text("No bundled version to restore", "没有可恢复的随附版本").into());
    }
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql)?;
    let old = choice(&tx, &id)?;
    if old.revision != expected {
        return Err(msg_changed().into());
    }
    if removed {
        tx.execute("DELETE FROM driver_updates WHERE id=?1", [&id])
            .map_err(sql)?;
    } else {
        let options = updates::settings(&tx, &id)?;
        if options["pinned"] == true && !rollback {
            return Err(crate::language::text("Version pinned. Unpin it first.", "版本已锁定，请先解除锁定").into());
        }
        let prior = updates::current(&old, dir, &id, publisher);
        if queued
            && (options["queued"].as_str() != content.as_deref()
                || updates::package_version(content.as_deref().ok_or(msg_changed())?)?
                    <= updates::package_version(prior.as_deref().ok_or(msg_changed())?)?)
        {
            return Err(msg_changed().into());
        }
        let next = content
            .clone()
            .or_else(|| bundled(dir, &id, publisher).ok().flatten());
        // Preserve the exact bytes, including a previously bundled version.
        let previous = prior
            .filter(|v| Some(v) != next.as_ref())
            .or_else(|| options["previous"].as_str().map(str::to_owned));
        tx.execute("INSERT INTO driver_updates(id,previous,pinned) VALUES(?1,?2,?3)
                    ON CONFLICT(id) DO UPDATE SET previous=excluded.previous,pinned=excluded.pinned,queued=NULL",
                   params![id,previous,rollback]).map_err(sql)?;
    }
    // Rotate on every change, including restore, to reject stale dialogs.
    let revision = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT OR REPLACE INTO drivers(id,revision,removed,content) VALUES(?1,?2,?3,?4)",
        params![id, revision, removed, content],
    )
    .map_err(sql)?;
    tx.commit().map_err(sql)?;
    active.remove(&id);
    Ok(json!({"revision":revision}))
}

pub(crate) fn handle(home: &Path, access: &Access, req: Request) -> Result<Value, String> {
    apply(home, &plugins_dir()?, publishers(), access, req)
}

#[cfg(test)]
mod tests;
