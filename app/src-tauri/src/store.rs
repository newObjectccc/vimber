use std::fs;
use std::path::Path;

use serde_json::Value;

use crate::env;

pub fn load(home: &Path) -> Option<Value> {
    let file = home.join("state.json");
    let text = fs::read_to_string(&file).ok()?;
    match serde_json::from_str(&text) {
        Ok(v) => Some(v),
        Err(_) => {
            // Keep the unreadable file so the next save cannot destroy the records.
            let _ = fs::rename(&file, home.join(format!("state.broken-{}.json", crate::poll::now_ms())));
            None
        }
    }
}

pub fn save(home: &Path, state: &Value) -> Result<(), String> {
    let tmp = home.join("state.json.tmp");
    let data = serde_json::to_vec(state).map_err(|e| e.to_string())?;
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, home.join("state.json")).map_err(|e| e.to_string())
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
    let path = fs::canonicalize(expand(input.trim())).map_err(|_| format!("目录不存在：{input}"))?;
    if !path.is_dir() {
        return Err(format!("不是目录：{input}"));
    }
    Ok(path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completes_and_resolves_directories() {
        let root = std::env::temp_dir().join(format!("vc-dirs-{}", uuid::Uuid::new_v4()));
        for d in ["alpha", "Albatross", ".hidden", "beta", "royal", "al-x", "al"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        fs::write(root.join("alfile"), "").unwrap();
        let head = format!("{}/", root.display());
        let expect = |names: &[&str]| names.iter().map(|n| format!("{head}{n}/")).collect::<Vec<_>>();
        assert_eq!(complete_dir(&format!("{head}al")), expect(&["al", "al-x", "Albatross", "alpha", "royal"]));
        assert!(!complete_dir(&head).iter().any(|s| s.contains(".hidden")));
        assert!(resolve_dir(&format!("{head}beta")).is_ok());
        assert!(resolve_dir(&format!("{head}alfile")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
