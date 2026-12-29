use std::fs;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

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

pub fn save(home: &Path, state: &Value) -> Result<(), String> {
    save_json(home, "state.json", state)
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
