//! The trusted host installs packages. It never executes their source.
//! The catalog contains neither plugin code nor private state. Settings changes
//! rotate the revision to invalidate work from older views, even after reinstall.
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use uuid::Uuid;

pub(crate) mod extensions;

const MAX_PACKAGE: usize = 256 * 1024;
const MAX_STORAGE: usize = 64 * 1024;
const MAX_INSTALLED: usize = 32;
fn msg_changed() -> &'static str {
    crate::language::text("Plugin changed. Reload and retry.", "插件已更改，请重新加载后重试")
}
const CAPABILITIES: &[&str] = &[
    "projects.read",
    "agents.read",
    "sessions.read",
    "canvas.read",
    "sessions.open",
    "terminal.open",
    "files.pick",
    "network.read",
    "storage",
];

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Catalog,
    Extensions,
    Extension { change: extensions::Change },
    ExtensionLoad { binding: extensions::Binding },
    Install {
        bundle: Value,
        grants: Vec<String>,
        expected: Option<String>,
    },
    Settings {
        id: String,
        revision: String,
        grants: Vec<String>,
        enabled: bool,
    },
    Remove {
        id: String,
        revision: String,
    },
    Load {
        id: String,
        revision: String,
    },
    Save {
        id: String,
        revision: String,
        data: Value,
    },
}

fn sql(e: rusqlite::Error) -> String {
    crate::tr_format!("Plugin storage error · {e}", "插件存储错误：{e}")
}

fn open(home: &Path) -> Result<Connection, String> {
    let c = crate::private_store::sqlite(&home.join("plugins.sqlite3"))?;
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS packages (
          id TEXT PRIMARY KEY, manifest TEXT NOT NULL, source TEXT NOT NULL, revision TEXT NOT NULL,
          grants TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL DEFAULT '{}');
         CREATE TABLE IF NOT EXISTS extensions (
          id TEXT PRIMARY KEY, revision TEXT NOT NULL, enabled INTEGER NOT NULL,
          removed INTEGER NOT NULL, content TEXT, previous TEXT, instance TEXT NOT NULL);",
    )
    .map_err(sql)?;
    Ok(c)
}

fn check_grants(manifest: &Value, granted: &[String]) -> Result<(), String> {
    let requested = manifest["permissions"].as_array().ok_or(crate::language::text("Missing plugin permission declarations", "缺少插件权限声明"))?;
    for (i, p) in requested.iter().enumerate() {
        if !p.as_str().is_some_and(|k| CAPABILITIES.contains(&k)) || requested[..i].contains(p) {
            return Err(crate::language::text("Invalid permission declarations", "权限声明无效").into());
        }
    }
    for (i, g) in granted.iter().enumerate() {
        if !requested.iter().any(|p| p == g) || granted[..i].contains(g) {
            return Err(crate::language::text("Undeclared or duplicate permission", "未声明的权限或重复授权").into());
        }
        if matches!(g.as_str(), "sessions.open" | "terminal.open" | "canvas.read")
            && !granted.iter().any(|p| p == "sessions.read")
        {
            return Err(crate::language::text("This permission also requires session read access", "该权限需要同时允许读取会话").into());
        }
    }
    Ok(())
}

fn catalog(c: &Connection) -> Result<Value, String> {
    let mut q = c
        .prepare("SELECT id,manifest,revision,grants,enabled FROM packages ORDER BY rowid")
        .map_err(sql)?;
    let entries = q.query_map([], |row| {
        let id: String = row.get(0)?;
        let manifest: String = row.get(1)?;
        let revision: String = row.get(2)?;
        let grants: String = row.get(3)?;
        let enabled: bool = row.get(4)?;
        let grants = serde_json::from_str::<Vec<String>>(&grants).unwrap_or_default();
        Ok(json!({"file":format!("{id}.vimber"), "content":manifest, "package":{ "revision":revision, "grants":grants, "enabled":enabled }}))
    }).map_err(sql)?;
    entries
        .collect::<Result<Vec<_>, _>>()
        .map(Value::Array)
        .map_err(sql)
}

fn install(
    c: &Connection,
    bundle: Value,
    grants: Vec<String>,
    expected: Option<String>,
) -> Result<(), String> {
    let m = &bundle["manifest"];
    let code = bundle["code"].as_str().ok_or(crate::language::text("Missing plugin code", "缺少插件代码"))?;
    let id = m["id"].as_str().ok_or(crate::language::text("Missing plugin ID", "缺少插件标识"))?;
    if bundle.to_string().len() > MAX_PACKAGE
        || code.trim().is_empty()
        || m["api"] != 2
        || m["view"]["kind"] != "panel"
        || m["view"]["slot"] != "sidebar.top"
        || !crate::plugin_catalog::name(id)
        || matches!(id, "constructor" | "prototype")
        || !m["view"]["title"]
            .as_str()
            .is_some_and(crate::plugin_catalog::view_title)
        || !m["command"].as_str().is_some_and(crate::plugin_catalog::name)
        || crate::plugin_catalog::reserved(id)
    {
        return Err(crate::language::text("Invalid plugin package or reserved ID", "无效的插件包或保留标识").into());
    }
    extensions::check_panel(c, id)?;
    check_grants(m, &grants)?;
    let grants = json!(grants).to_string();
    let rev = Uuid::new_v4().to_string();
    let mut entries = c
        .prepare("SELECT id,manifest,revision FROM packages")
        .map_err(sql)?;
    let mut rows = entries.query([]).map_err(sql)?;
    let mut count = 0;
    let mut previous = None;
    while let Some(row) = rows.next().map_err(sql)? {
        count += 1;
        let other: String = row.get(0).map_err(sql)?;
        if other == id {
            previous = Some(row.get::<_, String>(2).map_err(sql)?);
        } else {
            let saved: String = row.get(1).map_err(sql)?;
            let saved: Value = serde_json::from_str(&saved).map_err(|_| crate::language::text("Can’t read installed plugins", "无法读取已安装插件"))?;
            if saved["command"] == m["command"]
                || (!m["keys"]["open"].is_null() && saved["keys"]["open"] == m["keys"]["open"])
            {
                return Err(crate::tr_format!("Command or shortcut already used by {other}", "命令或快捷键已由 {other} 使用"));
            }
        }
    }
    if previous != expected {
        return Err(msg_changed().into());
    }
    if previous.is_none() && count >= MAX_INSTALLED {
        return Err(crate::language::text("You can install up to 32 standalone plugins", "最多可安装 32 个独立插件").into());
    }
    c.execute(
        "INSERT INTO packages(id,manifest,source,revision,grants) VALUES (?1,?2,?3,?4,?5)
         ON CONFLICT(id) DO UPDATE SET manifest=?2,source=?3,revision=?4,grants=?5",
        params![id, m.to_string(), code, rev, grants],
    )
    .map_err(sql)?;
    Ok(())
}

fn load(c: &Connection, id: &str, revision: &str) -> Result<Value, String> {
    let (code, grants, data): (String, String, String) = c
        .query_row(
            "SELECT source,grants,data FROM packages WHERE id=?1 AND revision=?2 AND enabled=1",
            [id, revision],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(sql)?
        .ok_or(msg_changed())?;
    let grants: Vec<String> = serde_json::from_str(&grants).map_err(|_| crate::language::text("Can’t read permissions", "无法读取授权"))?;
    let mut result = json!({"code":code, "grants":grants});
    if grants.iter().any(|x| x == "storage") {
        result["storage"] = serde_json::from_str(&data).map_err(|_| crate::language::text("Damaged plugin data", "插件数据损坏"))?;
    }
    Ok(result)
}

pub(crate) fn handle(home: &Path, request: Request) -> Result<Value, String> {
    use Request::*;
    let mut c = open(home)?;
    match &request {
        Catalog => return catalog(&c),
        Extensions => return extensions::catalog(&c),
        ExtensionLoad { binding } => return extensions::load(&c, binding),
        Load { id, revision } => return load(&c, id, revision),
        _ => {}
    }
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql)?;
    match request {
        Extension { change } => extensions::apply(&tx, change)?,
        Install {
            bundle,
            grants,
            expected,
        } => install(&tx, bundle, grants, expected)?,
        Settings {
            id,
            revision,
            grants,
            enabled,
        } => {
            let manifest: String = tx
                .query_row(
                    "SELECT manifest FROM packages WHERE id=?1 AND revision=?2",
                    [&id, &revision],
                    |row| row.get(0),
                )
                .optional()
                .map_err(sql)?
                .ok_or(msg_changed())?;
            check_grants(
                &serde_json::from_str(&manifest).map_err(|_| crate::language::text("Can’t read plugin", "无法读取插件"))?,
                &grants,
            )?;
            tx.execute(
                "UPDATE packages SET enabled=?1,grants=?2,revision=?3 WHERE id=?4",
                params![enabled, json!(grants).to_string(), Uuid::new_v4().to_string(), id],
            )
            .map_err(sql)?;
        }
        Remove { id, revision } => {
            if tx
                .execute("DELETE FROM packages WHERE id=?1 AND revision=?2", [id, revision])
                .map_err(sql)?
                != 1
            {
                return Err(msg_changed().into());
            }
        }
        Save { id, revision, data } => {
            if !data.is_object() || data.to_string().len() > MAX_STORAGE {
                return Err(crate::language::text("Plugin data must be a JSON object up to 64 KB", "插件数据需要是 64 KB 以内的 JSON 对象").into());
            }
            let count = tx
                .execute(
                    "UPDATE packages SET data=?1 WHERE id=?2 AND revision=?3 AND enabled=1
                 AND EXISTS (SELECT 1 FROM json_each(packages.grants) WHERE value='storage')",
                    params![data.to_string(), id, revision],
                )
                .map_err(sql)?;
            if count != 1 {
                return Err(crate::language::text("Plugin changed, disabled or missing storage permission", "插件已更改、停用或没有存储权限").into());
            }
        }
        _ => unreachable!(),
    }
    tx.commit().map_err(sql)?;
    Ok(Value::Null)
}

// Only an actual native chooser can supply a file. No path argument is
// accepted from a package, and no absolute path is returned to a package.
#[cfg(target_os = "linux")]
#[tauri::command]
pub(crate) fn choose_plugin_file(window: tauri::WebviewWindow, bundle: bool) -> Result<Option<Value>, String> {
    let kind = if bundle { crate::linux::Picker::Package } else { crate::linux::Picker::Data };
    crate::linux::choose(&window, kind, None)?
        .map(|path| read_selection(&path, bundle))
        .transpose()
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub(crate) fn choose_plugin_file(bundle: bool) -> Result<Option<Value>, String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseCancel, NSModalResponseOK};
    let panel = crate::open_panel(MainThreadMarker::new().ok_or(crate::language::text("Choose a file in the main window", "请在主窗口选择文件"))?)?;
    panel.setCanChooseFiles(true);
    panel.setCanChooseDirectories(false);
    panel.setCanCreateDirectories(false);
    panel.setAllowsMultipleSelection(false);
    let result = panel.runModal();
    if result == NSModalResponseCancel {
        return Ok(None);
    }
    if result == NSModalResponseOK {
        if let Some(path) = panel.URL().and_then(|url| url.path()) {
            return read_selection(Path::new(&path.to_string()), bundle).map(Some);
        }
    }
    Err(crate::language::text("Can’t select file", "无法选择文件").into())
}

fn read_selection(path: &Path, bundle: bool) -> Result<Value, String> {
    if bundle && path.extension().is_none_or(|ext| ext != "vimber") {
        return Err(crate::language::text("Choose a .vimber plugin package", "请选择 .vimber 插件包").into());
    }
    let name = path.file_name().ok_or(crate::language::text("Invalid filename", "无效文件名"))?.to_string_lossy();
    let limit = if bundle { crate::driver_store::LIMIT } else { MAX_STORAGE };
    let content = crate::private_store::read(path, limit as u64)?;
    if bundle && content.len() > MAX_PACKAGE
        && !serde_json::from_str::<Value>(&content).is_ok_and(|v| v["format"] == "vimber-driver/1")
    {
        return Err(crate::language::text("Standalone panel exceeds 256 KiB", "独立面板超过 256 KiB").into());
    }
    Ok(json!({"name":name,"content":content}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;
    use std::path::PathBuf;

    struct Sandbox(PathBuf);
    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    impl Sandbox {
        fn new() -> Self {
            let home = std::env::temp_dir().join(Uuid::new_v4().to_string());
            fs::create_dir(&home).unwrap();
            Self(home)
        }
        fn call(&self, req: Value) -> Result<Value, String> {
            handle(&self.0, serde_json::from_value(req).map_err(|e| e.to_string())?)
        }
        fn list(&self) -> Value {
            self.call(json!({"op":"catalog"})).unwrap()
        }
        fn rev(&self) -> Value {
            self.list()[0]["package"]["revision"].clone()
        }
    }
    fn package(name: &str) -> Value {
        json!({"op":"install", "grants":["storage"], "bundle":{
            "manifest":{"api":2, "id":name,"version":"1.0","description":"sample","view":{"slot":"sidebar.top","kind":"panel","title":"Sample","icon":"clock"},
                "keys":{}, "command":name,"permissions":["storage","sessions.read"]},
            "code":"function render() { return {ui:[]}; }"
        }})
    }

    #[test]
    fn revisions_isolate_updates_disable_revocation_and_uninstall() {
        let app = Sandbox::new();
        let create = package("demo");
        app.call(create.clone()).unwrap();
        let first = app.rev();
        let save = json!({"op":"save","id":"demo","revision":first,"data":{"detail":"local-only"}});
        let load = json!({"op":"load","id":"demo","revision":first});
        app.call(save.clone()).unwrap();
        assert_eq!(app.call(load.clone()).unwrap()["storage"]["detail"], "local-only");
        assert!(!app.list().to_string().contains("local-only"));
        assert!(!app.list().to_string().contains("function render"));
        assert!(app.call(create.clone()).is_err());
        let mut update = create.clone();
        update["expected"] = first.clone();
        update["bundle"]["manifest"]["version"] = json!("2.0");
        update["bundle"]["code"] = json!("versionTwo()");
        update["grants"] = json!([]);
        app.call(update.clone()).unwrap();
        let second = app.rev();
        assert_ne!(first, second);
        assert!(app.call(load).is_err());
        assert!(app.call(save.clone()).is_err());
        assert!(app.call(update).is_err());
        let fresh = app
            .call(json!({"op":"load","id":"demo","revision":second}))
            .unwrap();
        assert_eq!(fresh["code"], "versionTwo()");
        assert!(fresh.get("storage").is_none());
        assert!(app
            .call(json!({"op":"save","id":"demo","revision":second,"data":{}}))
            .is_err());
        app.call(json!({"op":"settings","id":"demo","revision":second,"enabled":false,"grants":["storage"]}))
            .unwrap();
        let disabled = app.rev();
        assert!(app
            .call(json!({"op":"load","id":"demo","revision":disabled}))
            .is_err());
        assert!(app
            .call(json!({"op":"save","id":"demo","revision":disabled,"data":{}}))
            .is_err());
        assert!(app
            .call(json!({"op":"remove","id":"demo","revision":second}))
            .is_err());
        app.call(
            json!({"op":"settings","id":"demo","revision":disabled,"enabled":true,"grants":["storage"]}),
        )
        .unwrap();
        assert_eq!(
            app.call(json!({"op":"load","id":"demo","revision":app.rev()}))
                .unwrap()["storage"]["detail"],
            "local-only"
        );
        app.call(json!({"op":"remove","id":"demo","revision":app.rev()}))
            .unwrap();
        assert_eq!(app.list(), json!([]));
        app.call(create).unwrap();
        assert!(app.call(save).is_err());
        assert_eq!(
            app.call(json!({"op":"load","id":"demo","revision":app.rev()}))
                .unwrap()["storage"],
            json!({})
        );
    }

    #[test]
    fn install_checks_scope_identity_conflicts_and_bounds() {
        let app = Sandbox::new();
        for id in ["codediff", "work-station", ".hidden", "constructor", "a/b"] {
            assert!(app.call(package(id)).is_err());
        }
        let mut invalid = package("sample");
        invalid["grants"] = json!(["files.pick"]);
        assert!(app.call(invalid).is_err());
        let mut large = package("sample");
        large["bundle"]["code"] = json!("x".repeat(MAX_PACKAGE));
        assert!(app.call(large).is_err());
        app.call(package("demo")).unwrap();
        let current = app.rev();
        let mut duplicate = package("other");
        duplicate["bundle"]["manifest"]["command"] = json!("demo");
        assert!(app.call(duplicate).is_err());
        app.call(package("another")).unwrap();
        assert!(app
            .call(json!({"op":"load","id":"another","revision":current}))
            .is_err());
        assert!(app
            .call(json!({"op":"save","id":"demo","revision":current,"data":{"x":"a".repeat(MAX_STORAGE)}}))
            .is_err());
        assert!(app
            .call(json!({"op":"save","id":"demo","revision":current,"data":[1]}))
            .is_err());
        assert!(app.call(json!({"op":"settings","id":"demo","revision":current,"enabled":true,"grants":["terminal.open"]})).is_err());
        assert_eq!(app.rev(), current);
        assert_eq!(app.list().as_array().unwrap().len(), 2);
    }

    #[test]
    fn chooser_reads_only_bounded_regular_files_without_exposing_paths() {
        let app = Sandbox::new();
        let sample = app.0.join("hello.vimber");
        let text = app.0.join("text.txt");
        let link = app.0.join("link.vimber");
        fs::write(&text, "example").unwrap();
        fs::write(&sample, "bundle").unwrap();
        symlink(&text, &link).unwrap();
        assert_eq!(
            read_selection(&text, false).unwrap(),
            json!({"name":"text.txt","content":"example"})
        );
        assert!(read_selection(&text, true).is_err());
        assert_eq!(read_selection(&sample, true).unwrap()["content"], "bundle");
        assert!(read_selection(&link, true).is_err());
        assert!(read_selection(&app.0, false).is_err());
        fs::write(&text, [255, 255]).unwrap();
        assert!(read_selection(&text, false).is_err());
        fs::write(&sample, "a".repeat(MAX_PACKAGE + 1)).unwrap();
        assert!(read_selection(&sample, true).is_err());
    }
}
