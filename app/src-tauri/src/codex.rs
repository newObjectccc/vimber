//! Codex only runs hooks the user has trusted by hand, so its state is read from
//! the rollout transcript it already writes.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

use crate::env;

fn root() -> PathBuf {
    env::login_env()
        .get("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::home_dir().join(".codex"))
        .join("sessions")
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk(&path, out);
        } else if path.extension().is_some_and(|e| e == "jsonl") {
            out.push(path);
        }
    }
}

pub fn find(id: &str) -> Option<PathBuf> {
    static CACHE: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);
    let mut guard = CACHE.lock().unwrap();
    let cache = guard.get_or_insert_with(HashMap::new);
    if let Some(path) = cache.get(id).filter(|p| p.is_file()) {
        return Some(path.clone());
    }
    let mut files = vec![];
    walk(&root(), &mut files);
    let suffix = format!("-{id}.jsonl");
    let found = files
        .into_iter()
        .find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().ends_with(&suffix)))?;
    cache.insert(id.into(), found.clone());
    Some(found)
}

/// The rollout a freshly started codex created in `cwd`, ignoring ids already owned by other cards.
pub fn discover(cwd: &str, since_ms: u64, claimed: &HashSet<String>) -> Option<String> {
    let cwd = fs::canonicalize(cwd).ok()?;
    let mut files = vec![];
    walk(&root(), &mut files);
    let mut candidates: Vec<(u64, String)> = files
        .into_iter()
        .filter_map(|path| {
            let created = fs::metadata(&path).ok()?.created().ok()?;
            let created = created.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
            if created + 2000 < since_ms {
                return None;
            }
            let mut first = String::new();
            BufReader::new(File::open(&path).ok()?).read_line(&mut first).ok()?;
            let meta: Value = serde_json::from_str(&first).ok()?;
            let payload = &meta["payload"];
            let id = payload["id"].as_str()?.to_string();
            // Subagent threads carry an object here; only interactive sessions qualify.
            if payload["source"].is_object() || payload["source"] == "exec" || claimed.contains(&id) {
                return None;
            }
            (fs::canonicalize(payload["cwd"].as_str()?).ok()? == cwd).then_some((created, id))
        })
        .collect();
    candidates.sort();
    candidates.into_iter().next().map(|(_, id)| id)
}

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct State {
    pub event: Option<String>,
    pub prompt: Option<String>,
}

pub fn state(id: &str) -> State {
    let Some(path) = find(id) else { return State::default() };
    State { event: last_event(&path, 256 * 1024), prompt: first_prompt(&path) }
}

fn last_event(path: &Path, tail: u64) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(tail))).ok()?;
    let mut bytes = vec![];
    file.read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    text.lines().rev().find_map(|line| {
        if !line.contains("\"task_started\"") && !line.contains("\"task_complete\"") && !line.contains("\"turn_aborted\"") {
            return None;
        }
        let v: Value = serde_json::from_str(line).ok()?;
        let kind = v["payload"]["type"].as_str()?;
        (v["type"] == "event_msg" && ["task_started", "task_complete", "turn_aborted"].contains(&kind))
            .then(|| kind.to_string())
    })
}

fn first_prompt(path: &Path) -> Option<String> {
    let reader = BufReader::new(File::open(path).ok()?);
    reader.lines().take(400).map_while(Result::ok).find_map(|line| {
        let v: Value = serde_json::from_str(&line).ok()?;
        let p = &v["payload"];
        if v["type"] != "response_item" || p["type"] != "message" || p["role"] != "user" {
            return None;
        }
        let text = p["content"].as_array()?.iter().find_map(|c| c["text"].as_str())?.trim();
        // Injected context (instructions, environment) is wrapped in tags or headed by markdown.
        (!text.starts_with('<') && !text.starts_with('#')).then(|| text.to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn rollout(lines: &[&str]) -> PathBuf {
        let path = std::env::temp_dir().join(format!("vc-rollout-{}.jsonl", uuid::Uuid::new_v4()));
        let mut f = File::create(&path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
        path
    }

    #[test]
    fn reads_latest_turn_event_and_first_real_prompt() {
        let path = rollout(&[
            r#"{"type":"session_meta","payload":{"id":"x","cwd":"/tmp"}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>..</environment_context>"}]}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"fix the login bug"}]}}"#,
            r#"{"type":"event_msg","payload":{"type":"task_started"}}"#,
            r#"{"type":"event_msg","payload":{"type":"task_complete"}}"#,
            r#"{"type":"event_msg","payload":{"type":"task_started"}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call_output","output":"\"task_complete\""}}"#,
        ]);
        assert_eq!(last_event(&path, 1 << 20).as_deref(), Some("task_started"));
        assert_eq!(first_prompt(&path).as_deref(), Some("fix the login bug"));
        fs::remove_file(path).unwrap();
    }
}
