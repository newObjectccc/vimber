use std::fs;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::env;

pub fn load(home: &Path) -> Result<Option<Value>, String> {
    let file = home.join("state.json");
    let data = match fs::read(&file) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(crate::tr_format!("Can’t read canvas. Autosave paused · {e}", "无法读取画布，已暂停自动保存：{e}")),
    };
    match serde_json::from_slice::<Value>(&data) {
        Ok(v) if v.is_object() => Ok(Some(v)),
        _ => {
            // A read failure or a failed backup must never become a blank autosave.
            let backup = home.join(format!("state.broken-{}.json", uuid::Uuid::new_v4()));
            fs::rename(&file, backup).map_err(|e| crate::tr_format!("Can’t preserve damaged canvas. Autosave paused · {e}", "无法保留损坏的画布，已暂停自动保存：{e}"))?;
            Ok(None)
        }
    }
}

// The folders that some CLIs read must match the graph saved last.
static ORDER: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn save(home: &Path, state: &Value) -> Result<(), String> {
    let _order = ORDER.lock().unwrap_or_else(|e| e.into_inner());
    save_json(home, "state.json", state)?;
    crate::consensus::sync(home, state);
    Ok(())
}

/// Notes or this app may have changed since the last save.
pub fn sync(home: &Path) {
    let _order = ORDER.lock().unwrap_or_else(|e| e.into_inner());
    if let Ok(Some(state)) = load(home) {
        crate::consensus::sync(home, &state);
    }
}

pub(crate) fn save_json(home: &Path, name: &str, state: &Value) -> Result<(), String> {
    let data = serde_json::to_vec(state).map_err(|e| e.to_string())?;
    save_bytes(home, name, &data)
}

pub(crate) fn save_bytes(home: &Path, name: &str, data: &[u8]) -> Result<(), String> {
    let tmp = home.join(format!("{name}.{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&tmp)?;
        file.write_all(data)?;
        fs::rename(&tmp, home.join(name))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| e.to_string())
}

fn expand(input: &str) -> String {
    let home = env::home_dir().display().to_string();
    match input {
        "~" => home,
        _ if input.starts_with("~/") => format!("{home}{}", &input[1..]),
        _ if input.starts_with('/') => input.into(),
        _ => format!("{home}/{input}"),
    }
}

/// Directory suggestions for `:add`, keeping whatever prefix style was typed.
/// An exact name comes first, then prefix matches, then names containing it,
/// because Enter adds the first one.
pub fn complete_dir(input: &str) -> Vec<String> {
    let (head, partial) = match input.rfind('/') {
        Some(i) => input.split_at(i + 1),
        None => ("~/", if input == "~" { "" } else { input }),
    };
    let needle = partial.to_lowercase();
    let mut found: Vec<(u8, String, String)> = fs::read_dir(expand(head))
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| e.path().is_dir())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| partial.starts_with('.') || !n.starts_with('.'))
                .filter_map(|n| {
                    let lower = n.to_lowercase();
                    let rank = match () {
                        _ if lower == needle => 0,
                        _ if lower.starts_with(&needle) => 1,
                        _ if lower.contains(&needle) => 2,
                        _ => return None,
                    };
                    Some((rank, lower, format!("{head}{n}/")))
                })
                .collect()
        })
        .unwrap_or_default();
    found.sort();
    found.into_iter().map(|(_, _, path)| path).collect()
}

#[derive(serde::Serialize)]
pub struct ProjectDirs {
    pub items: Vec<String>,
    pub create: bool,
    pub error: Option<String>,
}

// Completion can return no matches for a file, an unreadable location or
// an empty folder. Only genuinely missing names offer the create action.
fn missing_project(input: &str) -> Result<Option<PathBuf>, String> {
    let name = input.trim();
    if name.is_empty() || name.chars().any(char::is_control) {
        return Err(crate::language::text("Enter a project folder name", "请输入项目目录名").into());
    }
    let path: PathBuf = Path::new(&expand(name)).components().collect();
    for dir in path.ancestors() {
        match fs::symlink_metadata(dir) {
            Ok(m) if m.is_dir() || (m.is_symlink() && dir.is_dir()) => {
                return Ok((dir != path).then(|| path.clone()));
            }
            Ok(_) => {
                return Err(crate::tr_format!("Not a directory · {name}", "不是目录：{name}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // mkdir -p on missing/../other would also create "missing".
                if dir.file_name().is_none() {
                    return Err(crate::language::text("Check the folder before ..", "请检查 .. 之前的目录").into());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                return Err(crate::tr_format!("Permission denied · {name}", "没有访问权限：{name}"));
            }
            Err(e) => return Err(crate::tr_format!("Can’t access {name} · {e}", "无法访问 {name} · {e}")),
        }
    }
    Err(crate::tr_format!("Folder not found · {name}", "目录不存在：{name}"))
}

pub fn project_dirs(input: &str) -> ProjectDirs {
    let items = complete_dir(input);
    let candidate = if input.trim().is_empty() { Ok(None) } else { missing_project(input) };
    ProjectDirs {
        items,
        create: matches!(candidate, Ok(Some(_))),
        error: candidate.err(),
    }
}

// Only the desktop project command opts into writes. Keep resolve_dir
// read-only for session startup, plugins, Pocket and existing selections.
pub fn create_project_dir(input: &str) -> Result<String, String> {
    if let Some(path) = missing_project(input)? {
        fs::create_dir_all(path).map_err(|e| match e.kind() {
            std::io::ErrorKind::PermissionDenied => crate::tr_format!(
                "Can’t create {input} · Choose a writable parent folder",
                "无法创建 {input}，请选择有写入权限的上级目录"
            ),
            _ => crate::tr_format!("Can’t create {input} · {e}", "无法创建 {input} · {e}"),
        })?;
    }
    resolve_dir(input)
}

pub fn resolve_dir(input: &str) -> Result<String, String> {
    let path = fs::canonicalize(expand(input.trim())).map_err(|_| crate::tr_format!("Folder not found · {input}", "目录不存在：{input}"))?;
    if !path.is_dir() {
        return Err(crate::tr_format!("Not a directory · {input}", "不是目录：{input}"));
    }
    Ok(path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn autosave_preserves_unreadable_data_and_roundtrips_the_latest_state() {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("vc-store-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&home).unwrap();
        let path = home.join("state.json");
        assert!(load(&home).unwrap().is_none());
        fs::create_dir(&path).unwrap();
        assert!(load(&home).is_err());
        assert!(save(&home, &Value::Null).is_err());
        assert_eq!(fs::read_dir(&home).unwrap().count(), 1);
        fs::remove_dir(&path).unwrap();
        fs::write(&path, b"{malformed").unwrap();
        assert!(load(&home).unwrap().is_none());
        let backup = fs::read_dir(&home).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read(backup).unwrap(), b"{malformed");
        for draft in ["a", "保留\n草稿"] {
            let state = serde_json::json!({"cards":[{"id":"c1", "draft":draft}]});
            save(&home, &state).unwrap();
            assert_eq!(load(&home).unwrap(), Some(state));
        }
        assert_eq!(fs::metadata(path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn only_submitting_a_new_project_creates_folders() {
        let root = std::env::temp_dir().join(format!("vc-add-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("demo-ios")).unwrap();
        let name = format!("{}/demo", root.display());
        let listed = project_dirs(&name);
        assert_eq!(listed.items, [format!("{name}-ios/")]);
        assert!(listed.create);
        let nested = format!("{name}/中文 demo/");
        let preview = project_dirs(&nested);
        assert!(preview.items.is_empty() && preview.create && preview.error.is_none());
        assert!(resolve_dir(&nested).is_err());
        assert!(!root.join("demo").exists());

        let path = create_project_dir(&nested).unwrap();
        assert_eq!(path, fs::canonicalize(&nested).unwrap().display().to_string());
        assert_eq!(fs::read_dir(&path).unwrap().count(), 0);
        assert!(!project_dirs(&nested).create);
        assert!(!project_dirs(&name).create);
        fs::write(root.join("demo/中文 demo/keep"), "existing").unwrap();
        assert_eq!(create_project_dir(&nested).unwrap(), path);
        assert_eq!(fs::read_to_string(root.join("demo/中文 demo/keep")).unwrap(), "existing");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn directory_conflicts_never_overwrite_or_register_a_file() {
        use std::os::unix::fs::symlink;
        let root = std::env::temp_dir().join(format!("vc-add-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let file = root.join("taken");
        assert!(project_dirs(file.to_str().unwrap()).create);
        fs::write(&file, "unchanged").unwrap(); // File appeared while the popup was open.
        symlink(root.join("missing"), root.join("broken")).unwrap();
        for bad in ["taken", "taken/", "taken/sub", "broken", "broken/child", "wrong/../sibling"] {
            let input = root.join(bad);
            let input = input.to_str().unwrap();
            let list = project_dirs(input);
            assert!(!list.create && list.error.is_some(), "{bad}");
            assert!(create_project_dir(input).is_err(), "{bad}");
        }
        assert!(create_project_dir("  ").is_err());
        assert!(create_project_dir("bad\nname").is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "unchanged");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn completes_and_resolves_directories() {
        let root = std::env::temp_dir().join(format!("vc-dirs-{}", uuid::Uuid::new_v4()));
        for d in ["alpha", "Albatross", ".hidden", "beta", "royal", "al-x", "al"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        fs::write(root.join("alfile"), "").unwrap();
        let head = format!("{}/", root.display());
        let expect = |names: &[&str]| names.iter().map(|n| format!("{head}{n}/")).collect::<Vec<_>>();
        assert_eq!(
            complete_dir(&format!("{head}al")),
            expect(&["al", "al-x", "Albatross", "alpha", "royal"])
        );
        assert!(!complete_dir(&head).iter().any(|s| s.contains(".hidden")));
        assert!(resolve_dir(&format!("{head}beta")).is_ok());
        assert!(resolve_dir(&format!("{head}alfile")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
