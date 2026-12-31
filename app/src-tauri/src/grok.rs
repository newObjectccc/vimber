//! Grok Build persists one ACP update stream per UUID. The CLI owns
//! events.jsonl while that session is open. No hooks or user config edits.
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

use crate::{
    history, reader,
    session_log::{Log, State},
};
use serde_json::Value;

fn regular(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.is_file())
}

fn summary(path: &Path, sid: &str) -> Option<Value> {
    let dir = path.parent()?;
    if path.file_name()? != "updates.jsonl"
        || dir.file_name()? != sid
        || !dir.symlink_metadata().ok()?.is_dir()
        || !dir.parent()?.symlink_metadata().ok()?.is_dir()
    {
        return None;
    }
    let meta = dir.join("summary.json");
    if !regular(&meta) {
        return None;
    }
    let v: Value = serde_json::from_reader(File::open(meta).ok()?.take(2 << 20)).ok()?;
    (v["info"]["id"] == sid && v["info"]["cwd"].is_string()).then_some(v)
}

pub fn empty(path: &Path, sid: &str) -> bool {
    summary(path, sid).is_some_and(|s| s["num_messages"] == 0)
}

pub fn verified(path: &Path, sid: &str, cwd: Option<&Path>) -> bool {
    let Some(meta) = summary(path, sid) else {
        return false;
    };
    if cwd.is_some_and(|dir| !history::same_dir(meta["info"]["cwd"].as_str().unwrap_or_default(), dir)) {
        return false;
    }
    // A real, never-prompted TUI has a summary but no updates.jsonl yet.
    // Never treat a lost transcript as permission to open a fresh chat.
    let md = match path.symlink_metadata() {
        Ok(md) if md.is_file() => md,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return meta["num_messages"] == 0,
        _ => return false,
    };
    if md.len() == 0 {
        return meta["num_messages"] == 0;
    }
    let Ok(file) = File::open(path) else { return false };
    let mut first = Vec::new();
    if BufReader::new(file.take(16 << 20))
        .read_until(b'\n', &mut first)
        .is_err()
    {
        return false;
    }
    serde_json::from_slice::<Value>(&first).is_ok_and(|row| update(&row, sid).is_some())
}

// The CLI resumes from its private chat file. Verify only the file metadata;
// never expose the model's raw context to the canvas. A public transcript
// can still be read if the private file was lost, but must not be resumed.
pub fn resumable(path: &Path, sid: &str) -> bool {
    if !path
        .with_file_name("chat_history.jsonl")
        .symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() > 0)
    {
        return false;
    }
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(e) => return e.kind() == std::io::ErrorKind::NotFound && empty(path, sid),
    };
    let Ok(meta) = file.metadata() else { return false };
    if meta.len() == 0 {
        return empty(path, sid);
    }
    // Most final records are small. Only expand the window for a large tool update.
    for budget in [8192, 256 << 10, 16 << 20] {
        let offset = meta.len().saturating_sub(budget);
        let mut data = Vec::new();
        if file.seek(SeekFrom::Start(offset)).is_err()
            || (&mut file).take(budget).read_to_end(&mut data).is_err()
            || data.len() as u64 != meta.len() - offset
        {
            return false;
        }
        let Some(rows) = data.strip_suffix(b"\n") else {
            return false;
        };
        if offset > 0 && !rows.contains(&b'\n') {
            continue;
        }
        let Some(last) = rows.rsplit(|b| *b == b'\n').next() else {
            return false;
        };
        return serde_json::from_slice::<Value>(last).is_ok_and(|v| update(&v, sid).is_some());
    }
    false
}

// Do not follow a /new or /resume performed in the terminal onto a
// different canvas card. Never infer a binding just from a matching cwd.
pub fn owned(root: &Path, cwd: &Path, files: &[PathBuf], sid: &str) -> Option<(String, PathBuf)> {
    let root = root.canonicalize().ok()?;
    let mut active = files
        .iter()
        .filter(|f| f.ends_with("events.jsonl") && f.ancestors().nth(3) == Some(root.as_path()));
    let events = active.next()?;
    if active.any(|other| other != events) || !regular(events) {
        return None;
    }
    let path = events.with_file_name("updates.jsonl");
    verified(&path, sid, Some(cwd)).then(|| (sid.to_owned(), path))
}

pub fn update<'a>(row: &'a Value, sid: &str) -> Option<&'a Value> {
    let params = &row["params"];
    let method = row["method"].as_str()?;
    if !matches!(method, "session/update" | "_x.ai/session/update") || params["sessionId"] != sid {
        return None;
    }
    params["update"].as_object()?;
    Some(&params["update"])
}

/// Both text and image readers must exclude private ACP events, tool data,
/// thoughts and hidden content, including visibility flags in metadata.
fn public_content(row: &Value) -> Option<(bool, &Value)> {
    let params = &row["params"];
    let u = &params["update"];
    let content = &u["content"];
    if row["method"] != "session/update"
        || [
            row,
            params,
            u,
            content,
            &row["_meta"],
            &params["_meta"],
            &u["_meta"],
            &content["_meta"],
        ]
        .iter()
        .any(|v| reader::hidden(v) || v["hidden"] == true || v["isHidden"] == true)
    {
        return None;
    }
    let user = match u["sessionUpdate"].as_str()? {
        "user_message_chunk" => true,
        "agent_message_chunk" => false,
        _ => return None,
    };
    Some((user, content))
}

pub fn message(row: &Value) -> Option<(bool, String)> {
    let (user, content) = public_content(row)?;
    if content["type"] != "text" {
        return None;
    }
    reader::visible_text(user, vec![content["text"].as_str()?]).map(|s| (user, s))
}

// Only a bound user image may be projected to Pocket. Never follow a URI
// or treat an arbitrary ACP resource as an image.
pub(crate) fn user_image<'a>(row: &'a Value, sid: &str) -> Option<(&'a str, &'a str)> {
    update(row, sid)?;
    let (true, content) = public_content(row)? else { return None };
    if content["type"] != "image" {
        return None;
    }
    Some((content["mimeType"].as_str()?, content["data"].as_str()?))
}

// Grok appends this snapshot even on --resume of a never-prompted session.
// It is not a turn boundary, and cannot turn a failed/busy turn into success.
fn empty_tasks(u: &Value) -> bool {
    u["sessionUpdate"] == "background_tasks" && u["tasks"].as_array().is_some_and(Vec::is_empty)
}

// Only project a category. The original failure may include private URLs,
// credentials or provider responses, and HTTP failures also include 4xx/5xx.
fn failure(u: &Value) -> &'static str {
    let connection_failed = || {
        ["reason", "message", "agent_result"].iter().any(|key| {
            u[*key]
                .as_str()
                .is_some_and(|s| s.contains("error sending request for url") || s.contains("client error (Connect)"))
        })
    };
    match u["error_type"].as_str() {
        Some("auth" | "authentication") => "authentication_failed",
        Some("rate_limit" | "rate_limited") => "rate_limit",
        Some("http") | None if connection_failed() => "network_error",
        _ => "request_failed",
    }
}

fn record(state: &mut State, row: &Value, u: &Value, modified: u64) {
    let event = match u["sessionUpdate"].as_str() {
        _ if state.event.is_none() && empty_tasks(u) => "SessionStart",
        Some("user_message_chunk") => {
            if state.prompt.is_none() {
                state.prompt = message(row).map(|(_, s)| s.chars().take(256).collect());
            }
            state.error = None;
            "task_started"
        }
        Some("retry_state") if u["type"] == "failed" => {
            state.error = Some(failure(u));
            "StopFailure"
        }
        Some("retry_state") => {
            // Retries belong to the original turn. Advancing event_at here
            // could make a dead turn look active when the card is resumed.
            state.network_retry = if state.event.as_deref() == Some("task_started")
                && u["type"] == "retrying"
                && failure(u) == "network_error"
            {
                u["attempt"]
                    .as_u64()
                    .filter(|n| (1..=9999).contains(n))
                    .map(|n| n as u32)
            } else {
                None
            };
            return;
        }
        Some("agent_message_chunk" | "agent_thought_chunk" | "tool_call" | "tool_call_update") => {
            state.network_retry = None;
            return;
        }
        Some("turn_completed") => match u["stop_reason"].as_str() {
            Some("end_turn" | "stop") => {
                state.error = None;
                "task_complete"
            }
            Some("cancelled" | "canceled" | "interrupted" | "aborted") => {
                state.error = None;
                "turn_aborted"
            }
            _ => {
                state.error.get_or_insert_with(|| failure(u));
                "StopFailure"
            }
        },
        _ => return,
    };
    state.network_retry = None;
    state.event = Some(event.into());
    state.event_at = timestamp_ms(row).unwrap_or(modified);
}

pub fn timestamp_ms(row: &Value) -> Option<u64> {
    row["timestamp_us"]
        .as_u64()
        .map(|ts| ts / 1000)
        .or_else(|| row["params"]["_meta"]["agentTimestampMs"].as_u64())
        .or_else(|| row["timestamp"].as_u64()?.checked_mul(1000))
}

impl Log {
    pub fn read_grok(&mut self, path: &Path, sid: &str) -> Option<&State> {
        if !regular(path) {
            return None;
        }
        self.read(path, |state, line, modified| {
            let Ok(row) = serde_json::from_slice::<Value>(line) else {
                return;
            };
            if let Some(u) = update(&row, sid) {
                record(state, &row, u, modified);
            }
        })
    }
}

// Don't copy the partial response of a failed, interrupted or active turn.
pub fn last_reply(bytes: &[u8], partial: bool, sid: &str) -> Option<String> {
    reply(bytes, partial, sid, false)
}

// Clipboard history may fall back to a previous answer. Handoffs must only
// read the exact last completed turn, even if it returned no assistant text.
pub(crate) fn completed_reply(bytes: &[u8], partial: bool, sid: &str) -> Option<(String, usize)> {
    let end = idle_end(bytes, partial, sid)?;
    Some((reply(&bytes[..end], partial, sid, true)?, end))
}

fn reply(bytes: &[u8], partial: bool, sid: &str, latest_only: bool) -> Option<String> {
    let start = if partial {
        bytes.iter().position(|b| *b == b'\n')? + 1
    } else {
        0
    };
    let mut completed = false;
    let mut parts = Vec::new();
    for line in bytes[start..].rsplit(|b| *b == b'\n') {
        if line.is_empty() {
            continue;
        }
        let row = serde_json::from_slice::<Value>(line).ok()?;
        let u = update(&row, sid)?;
        match u["sessionUpdate"].as_str() {
            Some("turn_completed") => {
                if (latest_only && completed) || !parts.is_empty() {
                    break;
                }
                completed = matches!(u["stop_reason"].as_str(), Some("end_turn" | "stop"));
            }
            Some("user_message_chunk") => {
                if latest_only || !parts.is_empty() {
                    break;
                }
                completed = false;
            }
            Some("agent_message_chunk") if completed => {
                if let Some((false, body)) = message(&row) {
                    parts.push(body);
                }
            }
            _ => (),
        }
    }
    parts.reverse();
    (!parts.is_empty()).then(|| parts.join("\n"))
}

// Offset after the committed turn. Background task updates don't start a new one.
fn idle_end(bytes: &[u8], partial: bool, sid: &str) -> Option<usize> {
    let rows = bytes.strip_suffix(b"\n")?;
    let mut end = bytes.len();
    for line in rows.rsplit(|b| *b == b'\n') {
        let row = serde_json::from_slice(line).ok()?;
        let u = update(&row, sid)?;
        if empty_tasks(u) {
            end -= line.len() + 1;
            continue;
        }
        return (u["sessionUpdate"] == "turn_completed"
            && matches!(u["stop_reason"].as_str(), Some("end_turn" | "stop"))).then_some(end);
    }
    // A tail cut from a large file cannot prove that this is an empty session.
    (!partial).then_some(0)
}

fn idle_tail(bytes: &[u8], partial: bool, sid: &str) -> bool {
    idle_end(bytes, partial, sid).is_some()
}

// Delivery requires both the original live session and the latest committed
// turn. A path picked from the directory alone is insufficient: /new and
// /resume can switch the conversation without changing the pane PID.
fn live_path(pid: u32, sid: &str, cwd: &Path) -> Result<PathBuf, String> {
    let root = history::root("grok").ok_or(crate::language::text("Grok session folder not found", "找不到 Grok 会话目录"))?;
    let files = crate::session_log::lsof(&[pid]);
    let (_, path) = files
        .get(&pid)
        .and_then(|f| owned(&root, cwd, f, sid))
        .ok_or(crate::language::text("Can’t verify the active Grok session. Check the original terminal.", "Grok 当前会话无法核实，请到原终端检查"))?;
    Ok(path)
}

pub(crate) fn live_event(pid: u32, sid: &str, cwd: &Path) -> Result<(Option<String>, u64), String> {
    let path = live_path(pid, sid, cwd)?;
    let mut log = crate::session_log::Log::default();
    let state = log.read_grok(&path, sid).ok_or(crate::language::text("Can’t verify the Grok turn", "无法核对 Grok 当前轮次"))?;
    Ok((state.event.clone(), state.event_at))
}

pub fn idle_revision(pid: u32, sid: &str, cwd: &Path) -> Result<String, String> {
    let path = live_path(pid, sid, cwd)?;
    if !path.exists() && empty(&path, sid) {
        return Ok(format!("grok:{sid}:empty"));
    }
    let check = crate::language::text("Grok is still working or its record is incomplete. Check the original terminal.", "Grok 尚未完成本轮或记录不完整，请到原终端核对");
    let mut file = File::open(&path).map_err(|_| check)?;
    let meta = file.metadata().map_err(|_| check)?;
    let start = meta.len().saturating_sub(256 * 1024);
    let mut tail = Vec::new();
    file.seek(SeekFrom::Start(start)).map_err(|_| check)?;
    file.take(meta.len() - start)
        .read_to_end(&mut tail)
        .map_err(|_| check)?;
    if tail.len() as u64 != meta.len() - start || !idle_tail(&tail, start != 0, sid) {
        return Err(check.into());
    }
    Ok(format!(
        "grok:{sid}:{}:{}:{}:{}",
        meta.ino(),
        meta.len(),
        meta.mtime(),
        meta.mtime_nsec()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, os::unix::fs::symlink};

    fn row(id: &str, kind: &str, text: &str) -> Value {
        json!({"method":"session/update","timestamp_us":24000000,
            "params":{"sessionId":id,"update":{"sessionUpdate":kind,"content":{"type":"text","text":text}}}})
    }

    #[test]
    fn grok_matches_only_the_original_workspace_and_session() {
        crate::language::set(Some("zh-CN"));
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(uuid::Uuid::new_v4().to_string());
        let sid = uuid::Uuid::new_v4().to_string();
        let dir = root.join("project").join(&sid);
        fs::create_dir_all(&dir).unwrap();
        let cwd = root.join("中文 path");
        fs::create_dir(&cwd).unwrap();
        let path = dir.join("updates.jsonl");
        let events = dir.join("events.jsonl");
        fs::write(&events, "").unwrap();
        let meta = dir.join("summary.json");
        let write_summary = |id: &str, count| {
            fs::write(
                &meta,
                json!({"info":{"id":id,"cwd":cwd},"num_messages":count}).to_string(),
            )
            .unwrap()
        };
        let locate = || history::locate(&root, "grok", &sid, &cwd);
        assert!(locate().is_err());
        write_summary(&sid, 0);
        assert_eq!(locate().unwrap(), path);
        assert!(!resumable(&path, &sid));
        fs::write(dir.join("chat_history.jsonl"), "{}\n").unwrap();
        assert!(resumable(&path, &sid));
        assert!(history::locate(&root, "grok", &sid, &root).is_err());
        assert!(history::locate(&root, "grok", "../other", &cwd).is_err());
        write_summary(&sid, 3);
        assert!(locate().is_err());
        fs::write(&path, row("wrong", "user_message_chunk", "wrong").to_string()).unwrap();
        assert!(locate().is_err());
        fs::write(&path, row(&sid, "user_message_chunk", "test").to_string()).unwrap();
        assert_eq!(locate().unwrap(), path);
        assert!(!resumable(&path, &sid));
        let first = row(&sid, "user_message_chunk", "test");
        let wrong = row("other", "agent_message_chunk", "other");
        fs::write(&path, format!("{first}\n{wrong}\n")).unwrap();
        assert!(!resumable(&path, &sid));
        fs::write(&path, format!("{first}\n")).unwrap();
        assert!(resumable(&path, &sid));
        write_summary("other", 3);
        assert!(locate().is_err());
        write_summary(&sid, 3);
        assert!(owned(&root, &cwd, std::slice::from_ref(&events), &sid).is_some());
        let other = root.join("other").join(&sid);
        fs::create_dir_all(&other).unwrap();
        assert!(locate().unwrap_err().contains("多份"));
        assert!(owned(&root, &cwd, &[events, other.join("events.jsonl")], &sid).is_none());
        fs::remove_dir(&other).unwrap();
        fs::rename(&path, dir.join("old")).unwrap();
        symlink(dir.join("old"), &path).unwrap();
        assert!(locate().is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn grok_does_not_display_thoughts_or_other_sessions() {
        let msg = |v: &Value| reader::bound_message("grok", "a", v);
        assert_eq!(
            msg(&row("a", "agent_message_chunk", "回答")),
            Some((false, "回答".into()))
        );
        assert!(msg(&row("b", "agent_message_chunk", "private")).is_none());
        for kind in [
            "agent_thought_chunk",
            "tool_call",
            "tool_call_update",
            "plan",
            "turn_completed",
        ] {
            assert!(msg(&row("a", kind, "private")).is_none());
        }
        let mut v = row("a", "user_message_chunk", "private");
        v["params"]["update"]["_meta"] = json!({"hidden":true});
        assert!(msg(&v).is_none());
        let mut v = row("a", "agent_message_chunk", "private");
        v["params"]["update"]["content"]["type"] = json!("image");
        assert!(msg(&v).is_none());
    }

    #[test]
    fn empty_background_snapshots_never_hide_pending_or_failed_turns() {
        let mut bg = row("a", "background_tasks", "");
        bg["params"]["update"]["tasks"] = json!([]);
        let mut done = row("a", "turn_completed", "");
        done["params"]["update"]["stop_reason"] = json!("end_turn");
        let start = row("a", "user_message_chunk", "in progress");
        let idle = |s: &str| idle_tail(s.as_bytes(), false, "a");
        assert!(idle(&format!("{bg}\n")));
        assert!(!idle_tail(format!("{bg}\n").as_bytes(), true, "a"));
        assert!(idle(&format!("{done}\n{bg}\n")));
        assert!(!idle(&format!("{done}\n{start}\n{bg}\n")));
        assert!(!idle(&format!("{done}\n{bg}")));
        done["params"]["update"]["stop_reason"] = json!("error");
        assert!(!idle(&format!("{done}\n{bg}\n")));
        bg["params"]["update"]["tasks"] = json!([{"id":"active"}]);
        assert!(!idle(&format!("{bg}\n")));
    }

    #[test]
    fn grok_stream_handles_aborts_partial_records_and_retries() {
        use std::io::Write;
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut file = File::create(&path).unwrap();
        let mut log = Log::default();
        let mut finish = row("a", "turn_completed", "");
        finish["method"] = json!("_x.ai/session/update");
        finish["params"]["update"]["stop_reason"] = json!("end_turn");
        let start = row("a", "user_message_chunk", "hello");
        writeln!(file, "{start}").unwrap();
        let s = log.read_grok(&path, "a").unwrap();
        assert_eq!(s.prompt.as_deref(), Some("hello"));
        assert_eq!(s.event_at, 24000);
        assert_eq!(s.event.as_deref(), Some("task_started"));
        writeln!(file, "{}", row("a", "agent_message_chunk", "first reply")).unwrap();
        write!(file, "{finish}").unwrap();
        assert_eq!(
            log.read_grok(&path, "a").unwrap().event.as_deref(),
            Some("task_started")
        );
        writeln!(file).unwrap();
        assert_eq!(
            log.read_grok(&path, "a").unwrap().event.as_deref(),
            Some("task_complete")
        );
        writeln!(file, "{}", row("a", "user_message_chunk", "oops")).unwrap();
        writeln!(file, "{}", row("a", "agent_message_chunk", "incomplete")).unwrap();
        let mut fail = row("a", "retry_state", "");
        fail["params"]["update"]["type"] = json!("failed");
        fail["params"]["update"]["error_type"] = json!("auth");
        let mut error = finish.clone();
        error["params"]["update"]["stop_reason"] = json!("error");
        writeln!(file, "{fail}\n{error}").unwrap();
        let s = log.read_grok(&path, "a").unwrap();
        assert_eq!(s.error, Some("authentication_failed"));
        assert_eq!(s.event.as_deref(), Some("StopFailure"));
        assert_eq!(
            last_reply(&fs::read(&path).unwrap(), false, "a").as_deref(),
            Some("first reply")
        );
        writeln!(file, "{start}").unwrap();
        error["params"]["update"]["stop_reason"] = json!("cancelled");
        writeln!(file, "{error}").unwrap();
        let s = log.read_grok(&path, "a").unwrap();
        assert_eq!(s.event.as_deref(), Some("turn_aborted"));
        assert!(s.error.is_none());
        fs::remove_file(path).unwrap();
    }
}
