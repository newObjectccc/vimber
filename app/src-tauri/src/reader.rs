//! Read-only sources. Nothing here attaches a client, changes pane mode or starts an agent.
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::{history, tmux::Tmux};

// Bound work on JSONL files containing large tool results and images, and the
// amount of text sent to the webview. Never persist the result in state.json.
const LOG_BYTES: u64 = 16 * 1024 * 1024;
const VIEW_BYTES: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
pub struct Reading {
    text: String,
    partial: bool,
}

pub fn markdown(path: &Path) -> Result<Reading, String> {
    let mut bytes = Vec::new();
    File::open(path).and_then(|f| f.take(VIEW_BYTES as u64 + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    let partial = bytes.len() > VIEW_BYTES;
    bytes.truncate(VIEW_BYTES);
    if let Err(err) = std::str::from_utf8(&bytes) {
        if !partial || err.error_len().is_some() {
            return Err(crate::language::text("Save shared context as UTF-8", "请用 UTF-8 保存共识").into());
        }
        bytes.truncate(err.valid_up_to());
    }
    let text = String::from_utf8(bytes).map_err(|e| e.to_string())?;
    if text.contains('\0') { return Err(crate::language::text("Shared context requires plain-text Markdown", "共识需要纯文本 Markdown").into()); }
    Ok(Reading { text, partial })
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
        return Err(crate::language::text("Invalid card ID", "无效的卡片编号").into());
    }
    // Join soft wraps so a search can span the old terminal's right edge.
    let text = tmux.run(&["capture-pane", "-p", "-e", "-J", "-S", "-", "-t", &format!("=vc-{id}:")])?;
    Ok(tail(text, false))
}

/// Only accept an exact built-in session id. No arbitrary path is supplied by the UI.
fn log_path(root: &Path, agent: &str, sid: &str) -> Option<PathBuf> {
    history::unique(root, agent, sid).ok()
}

pub(crate) fn hidden(v: &Value) -> bool {
    v["isMeta"] == true || v["isSidechain"] == true || v["isVisible"] == false || v["hidden"] == true
        || matches!(v["visibility"].as_str(), Some("llm_only" | "hidden" | "internal"))
}

// Allow only ordinary user and assistant message text. Never render tool payloads,
// hidden/system context, thinking blocks or sidechains as conversation.
pub(crate) fn message(agent: &str, v: &Value) -> Option<(bool, String)> {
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
    visible_text(user, parts).map(|s| (user, s))
}

pub(crate) fn visible_text(user: bool, parts: Vec<&str>) -> Option<String> {
    let texts: Vec<_> = parts.into_iter().filter(|s| {
        let s = s.trim_start();
        !s.is_empty() && !(user && ["<system-reminder", "<environment_context", "<permissions instructions",
            "以下是用户为本会话连接的 Markdown 共识", "本轮没有生效的画布共识",
            "The user linked the following Markdown context to this session for this turn only.", "No canvas context applies to this turn.",
            "<INSTRUCTIONS>", "# AGENTS.md instructions", "<user_instructions", "<turn_aborted",
            "<local-command-", "<command-", "Conversation history has been compacted", "Background Execute command finished."]
            .iter().any(|prefix| s.starts_with(prefix)))
    }).collect();
    (!texts.is_empty()).then(|| texts.join("\n"))
}

pub(crate) fn read_tail(mut file: File) -> Option<(Vec<u8>, bool)> {
    let size = file.metadata().ok()?.len();
    let start = size.saturating_sub(LOG_BYTES);
    // Check the preceding byte so a complete line at the boundary is kept.
    file.seek(SeekFrom::Start(start.saturating_sub(1))).ok()?;
    let mut bytes = Vec::new();
    file.take(LOG_BYTES + u64::from(start > 0)).read_to_end(&mut bytes).ok()?;
    Some((bytes, start > 0))
}

// ACP rows carry their own session identity, even inside a verified file.
pub(crate) fn bound_message(agent: &str, sid: &str, row: &Value) -> Option<(bool, String)> {
    if agent == "grok" {
        crate::grok::update(row, sid)?;
        return crate::grok::message(row);
    }
    message(agent, row)
}

fn parse_log(file: File, agent: &str, sid: &str) -> Option<Reading> {
    let (bytes, partial) = read_tail(file)?;
    let mut text = String::new();
    let mut last = None;
    for line in bytes.split(|&b| b == b'\n').skip(usize::from(partial)) {
        let Ok(v) = serde_json::from_slice::<Value>(line) else { continue };
        let Some((user, body)) = bound_message(agent, sid, &v) else { continue };
        if last != Some(user) {
            if last.is_some() {
                text.push_str("\n\n");
            }
            text.push_str("── ");
            text.push_str(if user { crate::language::text("You", "你") } else { agent });
            text.push_str(" ──");
            last = Some(user);
        }
        text.push('\n');
        text.push_str(body.trim_end());
    }
    (!text.is_empty()).then(|| tail(text, partial))
}

pub fn conversation(agent: &str, sid: &str) -> Option<Reading> {
    let file = File::open(log_path(&history::root(agent)?, agent, sid)?).ok()?;
    parse_log(file, agent, sid)
}

// Clipboard and Pocket download offers share the same final-answer filter.
pub(crate) fn final_answer(agent: &str, v: &Value) -> bool {
    let m = if agent == "codex" {
        &v["payload"]
    } else {
        &v["message"]
    };
    !hidden(v)
        && !hidden(m)
        && (m["phase"].is_null() || m["phase"] == "final_answer")
        && !matches!(m["stopReason"].as_str(), Some("error" | "aborted"))
}

// Copy the last visible answer, never tool output, internal messages or the user's prompt.
// Use the same file resolution, size bound and filtering as read-only browsing.
fn reply(agent: &str, v: &Value) -> Option<String> {
    if !final_answer(agent, v) {
        return None;
    }
    if agent == "codex" && v["type"] == "event_msg" {
        let m = &v["payload"];
        return match m["type"].as_str()? {
            "task_complete" => m["last_agent_message"].as_str().map(str::to_owned),
            "agent_message" => m["message"].as_str().map(str::to_owned),
            _ => None,
        };
    }
    let (user, body) = message(agent, v)?;
    (!user).then_some(body)
}

fn last_reply(agent: &str, bytes: &[u8], partial: bool) -> Option<String> {
    let start = if partial { bytes.iter().position(|&b| b == b'\n')? + 1 } else { 0 };
    bytes[start..].rsplit(|&b| b == b'\n').find_map(|line| {
        let v = serde_json::from_slice::<Value>(line).ok()?;
        reply(agent, &v).filter(|s| !s.trim().is_empty())
    })
}

#[tauri::command(async)]
pub fn latest_reply(agent: String, sid: String) -> Result<String, String> {
    let path = history::root(&agent).and_then(|root| log_path(&root, &agent, &sid)).ok_or(crate::language::text("No replies found for this session. Use yv to copy the card preview.", "没有找到这个会话的回答。可用 yv 复制卡片预览"))?;
    let file = File::open(path).map_err(|e| e.to_string())?;
    let (bytes, partial) = read_tail(file).ok_or(crate::language::text("Can’t read session history", "无法读取会话记录"))?;
    let text = if agent == "grok" {
        crate::grok::last_reply(&bytes, partial, &sid)
    } else {
        last_reply(&agent, &bytes, partial)
    }.ok_or(crate::language::text("No copyable reply in recent history", "最近的会话记录中没有可复制的回答"))?;
    if text.len() > VIEW_BYTES {
        return Err(crate::language::text("Reply exceeds 2 MiB", "回答超过 2 MiB").into());
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use serde_json::json;

    #[test]
    fn clipboard_only_uses_the_last_visible_assistant_reply() {
        let data = r#"{"type":"message","message":{"role":"assistant","content":"older"}}
{"type":"message","message":{"role":"assistant","content":[{"type":"thinking","thinking":"skip"},{"type":"text","text":"reply"},{"type":"text","text":"ignore","visibility":"hidden"}]}}
{"type":"message","message":{"role":"user","content":"never copy me"}}
{"type":"message","message":{"role":"assistant","content":[{"type":"tool_use","name":"test"}]}}
{"type":"message","message":{"role":"assistant","stopReason":"error","content":"not a reply"}}
{"type":"message","message":{"role":"assistant","content":"hidden","visibility":"internal"}}
{"type":"message","isSidechain":true,"message":{"role":"assistant","content":"not on this branch"}}
{"bad"#;
        assert_eq!(last_reply("droid", data.as_bytes(), false).as_deref(), Some("reply"));
        assert_eq!(last_reply("pi", data.as_bytes(), true).as_deref(), Some("reply"));
        let lines = r#"{"type":"event_msg","payload":{"type":"task_complete","last_agent_message":"done"}}
{"type":"event_msg","payload":{"type":"agent_message","message":"progress","phase":"commentary"}}
{"type":"response_item","payload":{"type":"message","role":"assistant","phase":"commentary","content":"preview"}}"#;
        assert_eq!(last_reply("codex", lines.as_bytes(), false).as_deref(), Some("done"));
        assert!(last_reply("codex", lines.as_bytes(), true).is_none());
    }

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
        for text in ["The user linked the following Markdown context to this session for this turn only. notes", "No canvas context applies to this turn.",
            "以下是用户为本会话连接的 Markdown 共识\\nprivate", "本轮没有生效的画布共识。"] {
            let context = json!({"type":"user","message":{"role":"user","content":text}});
            assert!(message("claude", &context).is_none());
        }
        let system = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>abc"},{"type":"input_text","text":"查询"}]}});
        assert_eq!(message("codex", &system), Some((true, "查询".into())));
        assert!(message("codex", &json!({"type":"response_item","payload":{"type":"reasoning","role":"assistant","content":"hidden"}})).is_none());
    }

    #[test]
    fn locates_only_the_requested_log_and_skips_incomplete_lines() {
        crate::language::set(Some("zh-CN"));
        let home = std::env::temp_dir().join(format!("vc-read-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".pi/agent/sessions/project");
        fs::create_dir_all(&dir).unwrap();
        let sid = uuid::Uuid::new_v4().to_string();
        let path = dir.join(format!("date_{sid}.jsonl"));
        fs::write(&path, b"bad\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"hello\"}}\n{\"type\":").unwrap();
        assert_eq!(log_path(&home.join(".pi/agent/sessions"), "pi", &sid), Some(path.clone()));
        assert!(log_path(&home.join(".pi/agent/sessions"), "pi", "../x").is_none());
        assert!(log_path(&home.join(".pi/agent/sessions"), "pi", &sid[1..]).is_none());
        for (agent, folder) in [("claude", ".claude/projects"), ("droid", ".factory/sessions")] {
            let dir = home.join(folder).join("project");
            fs::create_dir_all(&dir).unwrap();
            let file = dir.join(format!("{sid}.jsonl"));
            fs::write(&file, b"").unwrap();
            assert_eq!(log_path(&home.join(folder), agent, &sid), Some(file));
        }
        assert!(log_path(&home, "custom", &sid).is_none());
        let result = parse_log(File::open(path).unwrap(), "pi", "").unwrap();
        assert_eq!(result.text, "── 你 ──\nhello");
        assert!(!result.partial);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn long_log_keeps_complete_records_at_the_cut() {
        crate::language::set(Some("zh-CN"));
        use std::io::Write;
        let path = std::env::temp_dir().join(format!("vc-log-{}", uuid::Uuid::new_v4()));
        let line = b"{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"edge\"}}\n";
        let mut file = File::create(&path).unwrap();
        file.write_all(b"skipped\n").unwrap();
        file.write_all(line).unwrap();
        file.set_len(LOG_BYTES + 8).unwrap();
        let result = parse_log(File::open(&path).unwrap(), "pi", "").unwrap();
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
