//! A resume is an exact lookup, never "most recent in this directory".
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};

use crate::env;
use serde_json::Value;

pub fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id)
}

pub fn valid_card(id: &str) -> bool {
    !id.is_empty() && id.len() < 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn root(agent: &str) -> Option<PathBuf> {
    root_in(agent, &env::home_dir(), env::login_env())
}

fn root_in(agent: &str, home: &Path, vars: &std::collections::HashMap<String, String>) -> Option<PathBuf> {
    let at = |key: &str, default: PathBuf| {
        vars.get(key)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or(default)
    };
    Some(match agent {
        "claude" => at("CLAUDE_CONFIG_DIR", home.join(".claude")).join("projects"),
        "pi" => at(
            "PI_CODING_AGENT_SESSION_DIR",
            at("PI_CODING_AGENT_DIR", home.join(".pi/agent")).join("sessions"),
        ),
        "codex" => at("CODEX_HOME", home.join(".codex")).join("sessions"),
        "droid" => home.join(".factory/sessions"),
        "grok" => at("GROK_HOME", home.join(".grok")).join("sessions"),
        _ => return None,
    })
}

fn matches_name(agent: &str, name: &str, sid: &str) -> bool {
    let Some(stem) = name.strip_suffix(".jsonl") else {
        return false;
    };
    match agent {
        "codex" => stem.starts_with("rollout-") && stem.strip_suffix(sid).is_some_and(|s| s.ends_with('-')),
        "pi" => stem.strip_suffix(sid).is_some_and(|s| s.ends_with('_')),
        "claude" | "droid" => stem == sid,
        _ => false,
    }
}

// Do not follow directory symlinks or search backups, archives or nested subagent trees.
fn search(dir: &Path, depth: u8, agent: &str, sid: &str, found: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if found.len() > 1 {
            return;
        }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() && depth > 0 {
            if agent == "codex" && !entry.file_name().to_string_lossy().bytes().all(|b| b.is_ascii_digit()) {
                continue;
            }
            search(&entry.path(), depth - 1, agent, sid, found);
        } else if agent == "grok" && depth == 0 && kind.is_dir() && entry.file_name() == sid {
            found.push(entry.path().join("updates.jsonl"));
        } else if kind.is_file() && matches_name(agent, &entry.file_name().to_string_lossy(), sid) {
            found.push(entry.path());
        }
    }
}

pub(crate) fn same_dir(path: &str, cwd: &Path) -> bool {
    fs::canonicalize(path)
        .ok()
        .zip(fs::canonicalize(cwd).ok())
        .is_some_and(|(a, b)| a == b)
}

/// A filename alone doesn't establish identity. Check the agent's header and
/// canonical workspace, including paths reached through /tmp or a symlink.
// Only an exact, already bound SID may resume a Work Station exec log.
// Discovery on a new canvas card must still ignore non-interactive jobs.
pub fn verify_source(path: &Path, agent: &str, sid: &str, cwd: &Path, bound: bool) -> bool {
    if agent == "grok" {
        return crate::grok::verified(path, sid, Some(cwd));
    }
    let Ok(file) = File::open(path) else { return false };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return false;
    }
    let lines = BufReader::new(file.take(4 * 1024 * 1024)).lines();
    for line in lines.map_while(Result::ok).take(256) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            return false;
        };
        let kind = v["type"].as_str().unwrap_or_default();
        let header = match agent {
            "codex" if kind == "session_meta" => {
                let meta = &v["payload"];
                if !(matches!(meta["source"].as_str(), Some("cli" | "vscode")) || (bound && meta["source"] == "exec")) {
                    return false;
                }
                meta
            }
            "droid" if kind == "session_start" => &v,
            "pi" if kind == "session" => &v,
            // Claude writes mode and file-history rows before the first chat message.
            "claude" => {
                if v["isSidechain"] == true || v["sessionId"].as_str() != Some(sid) {
                    continue;
                }
                let Some(dir) = v["cwd"].as_str() else { continue };
                return same_dir(dir, cwd);
            }
            _ => return false,
        };
        return header["id"].as_str() == Some(sid) && header["cwd"].as_str().is_some_and(|p| same_dir(p, cwd));
    }
    false
}

pub fn unique(root: &Path, agent: &str, sid: &str) -> Result<PathBuf, String> {
    if !valid_id(sid) {
        return Err(crate::tr_format!("Invalid {agent} session ID. Original card kept. Press o to start another.", "{agent} 会话 ID 无效，保留原卡片。可按 o 另开"));
    }
    let mut found = vec![];
    search(root, if agent == "codex" { 3 } else { 1 }, agent, sid, &mut found);
    let why = match found.as_slice() {
        [] => crate::language::text("Original record not found", "找不到原始记录"),
        [path] if agent == "grok" && !crate::grok::verified(path, sid, None) => crate::language::text("Complete Grok history not found", "找不到完整的 Grok 原始记录"),
        [path] => return Ok(path.clone()),
        _ => crate::language::text("Multiple records with the same name", "找到多份同名记录"),
    };
    Err(problem(agent, sid, why))
}

fn problem(agent: &str, sid: &str, why: &str) -> String {
    crate::tr_format!(
        "{agent} {}… {why}. No new conversation started. Check the records and press i to retry or o to start another.", "{agent} {}… {why}，未新建对话。检查记录后按 i 重试，或按 o 另开",
        sid.chars().take(8).collect::<String>()
    )
}

pub fn locate(root: &Path, agent: &str, sid: &str, cwd: &Path) -> Result<PathBuf, String> {
    let path = unique(root, agent, sid)?;
    if verify_source(&path, agent, sid, cwd, true) {
        Ok(path)
    } else {
        Err(problem(agent, sid, crate::language::text("Incomplete record or project mismatch", "记录不完整或项目不匹配")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn configured_history_roots_match_the_agent_environment() {
        let home = Path::new("/home/test");
        let vars = std::collections::HashMap::from([
            ("CODEX_HOME".into(), "/different/codex".into()),
            ("CLAUDE_CONFIG_DIR".into(), "/different/claude".into()),
            ("PI_CODING_AGENT_DIR".into(), "/different/pi".into()),
            ("PI_CODING_AGENT_SESSION_DIR".into(), "/different/pi-logs".into()),
        ]);
        for (agent, expected) in [
            ("codex", "/different/codex/sessions"),
            ("claude", "/different/claude/projects"),
            ("pi", "/different/pi-logs"),
            ("droid", "/home/test/.factory/sessions"),
            ("grok", "/home/test/.grok/sessions"),
        ] {
            assert_eq!(root_in(agent, home, &vars).unwrap(), Path::new(expected));
        }
        assert!(root_in("other", home, &vars).is_none());
    }

    #[test]
    fn duplicates_and_links_never_pick_a_convenient_record() {
        crate::language::set(Some("zh-CN"));
        use std::os::unix::fs::symlink;

        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let sid = uuid::Uuid::new_v4().to_string();
        let root = dir.join("sessions");
        fs::create_dir_all(root.join("first")).unwrap();
        fs::create_dir_all(root.join("second")).unwrap();
        let first = root.join("first").join(format!("{sid}.jsonl"));
        let second = root.join("second").join(format!("{sid}.jsonl"));
        let source = dir.join("backup.jsonl");
        fs::write(&source, json!({"type":"session_start","id":sid,"cwd":dir}).to_string()).unwrap();
        symlink(&source, &first).unwrap();
        assert!(unique(&root, "droid", &sid).is_err());
        fs::remove_file(&first).unwrap();
        fs::copy(&source, &first).unwrap();
        fs::copy(&source, &second).unwrap();
        assert!(locate(&root, "droid", &sid, &dir).unwrap_err().contains("多份"));
        fs::remove_file(second).unwrap();
        assert_eq!(locate(&root, "droid", &sid, &dir).unwrap(), first);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn exact_history_for_each_cli() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).unwrap();
        let cwd = dir.canonicalize().unwrap();
        let sid = uuid::Uuid::new_v4().to_string();
        for (agent, filename, header) in [
            (
                "codex",
                format!("2026/12/26/rollout-date-{sid}.jsonl"),
                json!({"type":"session_meta","payload":{"id":sid,"cwd":cwd,"source":"cli"}}),
            ),
            (
                "claude",
                format!("proj/{sid}.jsonl"),
                json!({"type":"user","sessionId":sid,"cwd":cwd}),
            ),
            (
                "droid",
                format!("proj/{sid}.jsonl"),
                json!({"type":"session_start","id":sid,"cwd":cwd}),
            ),
            (
                "pi",
                format!("proj/2026_{sid}.jsonl"),
                json!({"type":"session","id":sid,"cwd":cwd}),
            ),
        ] {
            let root = dir.join(agent);
            let file = root.join(filename);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            assert!(locate(&root, agent, &sid, &cwd).is_err());
            fs::write(&file, format!("{header}\n")).unwrap();
            assert_eq!(locate(&root, agent, &sid, &cwd).unwrap(), file);
            assert!(locate(&root, agent, &sid, &root).is_err());
            assert!(locate(&root, agent, "../x", &cwd).is_err());
            fs::write(&file, "{\"type\":").unwrap();
            assert!(locate(&root, agent, &sid, &cwd).is_err());
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
