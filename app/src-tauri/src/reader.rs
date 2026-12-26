//! Read-only sources. Nothing here attaches a client, changes pane mode or starts an agent.
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::{codex, env, tmux::Tmux};

// Bound work on JSONL files containing large tool results and images, and the
// amount of text sent to the webview. Never persist the result in state.json.
const LOG_BYTES: u64 = 16 * 1024 * 1024;
const VIEW_BYTES: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
pub struct Reading {
    text: String,
    partial: bool,
}

fn tail(text: String, partial: bool) -> Reading {
    let cut = text.len().saturating_sub(VIEW_BYTES);
    if cut == 0 {
        return Reading { text, partial };
    }
    let start = text.ceil_char_boundary(cut);
    let rest = &text[start..];
    let start = rest.find('\n').filter(|&i| i < 4096).map_or(0, |i| i + 1);
    Reading { text: rest[start..].to_string(), partial: true }
}

pub fn scrollback(tmux: &Tmux, id: &str) -> Result<Reading, String> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("无效的卡片编号".into());
    }
    // Join soft wraps so a search can span the old terminal's right edge.
    let text = tmux.run(&["capture-pane", "-p", "-e", "-J", "-S", "-", "-t", &format!("=vc-{id}:")])?;
    Ok(tail(text, false))
}

/// Only accept an exact built-in session id. No arbitrary path is supplied by the UI.
fn log_path(home: &Path, agent: &str, sid: &str) -> Option<PathBuf> {
    if uuid::Uuid::parse_str(sid).ok()?.to_string() != sid {
        return None;
    }
    let folder = match agent {
        "codex" => return codex::find(sid),
        "droid" => ".factory/sessions",
        "claude" => ".claude/projects",
        "pi" => ".pi/agent/sessions",
        _ => return None,
    };
    let name = format!("{sid}.jsonl");
    for dir in fs::read_dir(home.join(folder)).ok()?.flatten() {
        let dir = dir.path();
        if agent == "pi" {
            let Ok(files) = fs::read_dir(dir) else { continue };
            let end = format!("_{name}");
            if let Some(f) = files.flatten().find(|f| f.file_name().to_string_lossy().ends_with(&end)) {
                return Some(f.path());
            }
        } else {
            let p = dir.join(&name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn hidden(v: &Value) -> bool {
    v["isMeta"] == true || v["isSidechain"] == true || v["isVisible"] == false
        || matches!(v["visibility"].as_str(), Some("llm_only" | "hidden" | "internal"))
}

// Allow only ordinary user and assistant message text. Never render tool payloads,
// hidden/system context, thinking blocks or sidechains as conversation.
fn message(agent: &str, v: &Value) -> Option<(bool, String)> {
    let kind = v["type"].as_str()?;
    let m = match (agent, kind) {
        ("codex", "response_item") if v["payload"]["type"] == "message" => &v["payload"],
        ("claude", "user" | "assistant") => &v["message"],
        ("droid" | "pi", "message") => &v["message"],
        _ => return None,
    };
    if hidden(v) || hidden(m) {
        return None;
    }
    let user = match m["role"].as_str()? {
        "user" => true,
        "assistant" => false,
        _ => return None,
    };
    let content = &m["content"];
    let parts: Vec<&str> = if let Some(text) = content.as_str() {
        vec![text]
    } else {
        content.as_array()?.iter().filter_map(|part| match part["type"].as_str()? {
            "text" | "input_text" | "output_text" if !hidden(part) => part["text"].as_str(),
            _ => None,
        }).collect()
    };
    let texts: Vec<_> = parts.into_iter().filter(|s| {
        let s = s.trim_start();
        !s.is_empty() && !(user && ["<system-reminder", "<environment_context", "<permissions instructions",
            "<INSTRUCTIONS>", "# AGENTS.md instructions", "<user_instructions", "<turn_aborted",
            "<local-command-", "<command-", "Conversation history has been compacted", "Background Execute command finished."]
            .iter().any(|prefix| s.starts_with(prefix)))
    }).collect();
    (!texts.is_empty()).then(|| (user, texts.join("\n")))
}

fn parse_log(mut file: File, agent: &str) -> Option<Reading> {
    let size = file.metadata().ok()?.len();
    let start = size.saturating_sub(LOG_BYTES);
    // Check the preceding byte so a complete line at the boundary is kept.
    file.seek(SeekFrom::Start(start.saturating_sub(1))).ok()?;
    let mut bytes = Vec::new();
    file.take(LOG_BYTES + u64::from(start > 0)).read_to_end(&mut bytes).ok()?;
    let mut text = String::new();
    let mut last = None;
    for line in bytes.split(|&b| b == b'\n').skip(usize::from(start > 0)) {
        let Ok(v) = serde_json::from_slice::<Value>(line) else { continue };
        let Some((user, body)) = message(agent, &v) else { continue };
        if last != Some(user) {
            if last.is_some() {
                text.push_str("\n\n");
            }
            text.push_str("── ");
            text.push_str(if user { "你" } else { agent });
            text.push_str(" ──");
            last = Some(user);
        }
        text.push('\n');
        text.push_str(body.trim_end());
    }
    (!text.is_empty()).then(|| tail(text, start > 0))
}

pub fn conversation(agent: &str, sid: &str) -> Option<Reading> {
    let file = File::open(log_path(&env::home_dir(), agent, sid)?).ok()?;
    parse_log(file, agent)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_only_conversation_text() {
        for (agent, row) in [
            ("codex", json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"hello"},{"type":"tool_result","text":"omit"}]}})),
            ("pi", json!({"type":"message","message":{"role":"assistant","content":[{"type":"thinking","text":"omit"},{"type":"text","text":"hello"}]}})),
            ("droid", json!({"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"hello"}]}})),
            ("claude", json!({"type":"assistant","message":{"role":"assistant","content":"hello"}})),
        ] {
            assert_eq!(message(agent, &row), Some((false, "hello".into())));
        }
        let hidden_row = json!({"type":"message","message":{"role":"user","content":"hidden","visibility":"llm_only"}});
        assert!(message("droid", &hidden_row).is_none());
        let parts = json!({"type":"message","message":{"role":"assistant","content":[
            {"type":"text","text":"hidden","visibility":"hidden"},
            {"type":"text","text":"visible"}
        ]}});
        assert_eq!(message("droid", &parts), Some((false, "visible".into())));
        let meta = json!({"type":"user","isMeta":true,"message":{"role":"user","content":"hidden"}});
        assert!(message("claude", &meta).is_none());
        let system = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>abc"},{"type":"input_text","text":"查询"}]}});
        assert_eq!(message("codex", &system), Some((true, "查询".into())));
        assert!(message("codex", &json!({"type":"response_item","payload":{"type":"reasoning","role":"assistant","content":"hidden"}})).is_none());
    }

    #[test]
    fn locates_only_the_requested_log_and_skips_incomplete_lines() {
        let home = std::env::temp_dir().join(format!("vc-read-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".pi/agent/sessions/project");
        fs::create_dir_all(&dir).unwrap();
        let sid = uuid::Uuid::new_v4().to_string();
        let path = dir.join(format!("date_{sid}.jsonl"));
        fs::write(&path, b"bad\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"hello\"}}\n{\"type\":").unwrap();
        assert_eq!(log_path(&home, "pi", &sid), Some(path.clone()));
        assert!(log_path(&home, "pi", "../x").is_none());
        assert!(log_path(&home, "pi", &sid[1..]).is_none());
        for (agent, folder) in [("claude", ".claude/projects"), ("droid", ".factory/sessions")] {
            let dir = home.join(folder).join("project");
            fs::create_dir_all(&dir).unwrap();
            let file = dir.join(format!("{sid}.jsonl"));
            fs::write(&file, b"").unwrap();
            assert_eq!(log_path(&home, agent, &sid), Some(file));
        }
        assert!(log_path(&home, "custom", &sid).is_none());
        let result = parse_log(File::open(path).unwrap(), "pi").unwrap();
        assert_eq!(result.text, "── 你 ──\nhello");
        assert!(!result.partial);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn long_log_keeps_complete_records_at_the_cut() {
        use std::io::Write;
        let path = std::env::temp_dir().join(format!("vc-log-{}", uuid::Uuid::new_v4()));
        let line = b"{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"edge\"}}\n";
        let mut file = File::create(&path).unwrap();
        file.write_all(b"skipped\n").unwrap();
        file.write_all(line).unwrap();
        file.set_len(LOG_BYTES + 8).unwrap();
        let result = parse_log(File::open(&path).unwrap(), "pi").unwrap();
        assert!(result.partial);
        assert_eq!(result.text, "── 你 ──\nedge");
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn view_is_bounded_and_stays_utf8() {
        let out = tail("界".repeat(VIEW_BYTES / 3 + 1), false);
        assert!(out.partial);
        assert!(out.text.len() <= VIEW_BYTES);
        assert!(out.text.ends_with('界'));
    }
}
