//! Persisted Codex forks can contain just a parent ID and ordinal. Reading
//! the child's JSONL tail would silently drop the entire inherited conversation.
use super::{
    pipe::Pipe,
    transcript::{self, Message, Turn, msg_invalid, MAX_TEXT, msg_too_large},
};
use crate::{env, history, reader};
use serde_json::{json, Value};
use std::{collections::HashSet, fs, path::Path, process::Command};

struct Server {
    pipe: Pipe,
    seq: u64,
}

impl Server {
    fn open(cwd: &str) -> Result<Self, String> {
        let mut cmd = Command::new(env::which("codex").ok_or(crate::language::text("Codex CLI not found", "找不到 Codex CLI"))?);
        cmd.current_dir(cwd)
            .env_clear()
            .envs(env::login_env())
            .args(["app-server", "--stdio"]);
        let mut s = Self {
            pipe: Pipe::start(&mut cmd, "Codex")?,
            seq: 0,
        };
        s.call(
            "initialize",
            json!({"clientInfo":{"name":"vim_canvas","version":env!("CARGO_PKG_VERSION")}}),
        )?;
        s.pipe.send(json!({"method":"initialized","params":{}}))?;
        Ok(s)
    }
    fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.seq += 1;
        self.pipe.send(json!({"id":self.seq,"method":method,"params":params}))?;
        loop {
            let mut v = self.pipe.read()?;
            if v["id"] != self.seq || v.get("method").is_some() {
                continue;
            }
            if v.get("error").is_some() || !v["result"].is_object() {
                return Err(crate::tr_format!(
                    "Codex {method} failed. Check the CLI version, account or local session history.", "Codex {method} 失败。请检查 CLI 版本、登录账号或会话是否仍在本地"
                ));
            }
            return Ok(v["result"].take());
        }
    }

    fn turns(&mut self, sid: &str, cwd: &str) -> Result<Vec<Turn>, String> {
        let read = self.call("thread/read", json!({"threadId":sid}))?;
        let th = &read["thread"];
        if th["id"] != sid
            || th["cwd"].as_str().and_then(|d| fs::canonicalize(d).ok()) != fs::canonicalize(cwd).ok()
        {
            return Err(crate::language::text("Codex returned a different session or folder", "Codex 返回的会话或目录不匹配").into());
        }
        let mut cursor = Value::Null;
        let mut seen = HashSet::new();
        let mut result = vec![];
        let mut size = 0;
        let mut compacted = false;
        loop {
            let page = self.call(
                "thread/turns/list",
                json!({"threadId":sid,"sortDirection":"asc","itemsView":"full","limit":25,"cursor":cursor}),
            )?;
            for row in page["data"].as_array().ok_or(msg_invalid())? {
                if row["itemsView"] != "full" {
                    return Err(crate::language::text("Codex returned incomplete turns. Update the CLI and retry.", "Codex 未返回完整回合，请升级 CLI 后重试").into());
                }
                let mut turn = Turn {
                    id: row["id"].as_str().ok_or(msg_invalid())?.to_owned(),
                    complete: row["status"] == "completed",
                    ..Default::default()
                };
                for item in row["items"].as_array().ok_or(msg_invalid())? {
                    extract(item, &mut turn);
                }
                compacted |= turn.compacted;
                if turn.messages.is_empty() {
                    continue;
                }
                turn.compacted = std::mem::take(&mut compacted);
                size += turn.messages.iter().map(|m| m.text.len()).sum::<usize>();
                if size > MAX_TEXT || result.len() >= 20000 {
                    return Err(msg_too_large().into());
                }
                result.push(turn);
            }
            cursor = page["nextCursor"].clone();
            if cursor.is_null() {
                break;
            }
            if !cursor.is_string() || !seen.insert(cursor.clone()) {
                return Err(msg_invalid().into());
            }
        }
        if let Some(t) = result.last_mut() {
            t.compacted |= compacted
        }
        Ok(result)
    }
}

fn extract(item: &Value, t: &mut Turn) {
    if reader::hidden(item) {
        return;
    }
    let m = match item["type"].as_str() {
        Some("userMessage") => {
            let mut parts = Vec::new();
            for part in item["content"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|p| !reader::hidden(p))
            {
                if part["type"] == "text" {
                    if let Some(s) = part["text"].as_str() {
                        parts.push(s)
                    }
                } else {
                    t.attachments += 1
                }
            }
            reader::visible_text(true, parts).map(|s| Message::new(true, s))
        }
        Some("agentMessage" | "plan") => item["text"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| Message::new(false, s.into())),
        Some("contextCompaction") => {
            t.compacted = true;
            None
        }
        Some("imageView" | "imageGeneration") => {
            t.attachments += 1;
            None
        }
        Some(
            "commandExecution"
            | "fileChange"
            | "mcpToolCall"
            | "dynamicToolCall"
            | "collabAgentToolCall"
            | "webSearch",
        ) => {
            t.tools += 1;
            None
        }
        _ => None,
    };
    if let Some(m) = m {
        t.messages.push(m)
    }
}

pub(super) fn read(sid: &str, cwd: &str) -> Result<Vec<Turn>, String> {
    let mut s = Server::open(cwd)?;
    let turns = s.turns(sid, cwd)?;
    s.pipe.close()?;
    Ok(turns)
}

fn child_id(response: &Value) -> Result<String, String> {
    response["thread"]["id"]
        .as_str()
        .filter(|s| history::valid_id(s))
        .map(str::to_string)
        .ok_or(msg_invalid().into())
}

pub(super) fn fork(parent: &str, cwd: &str, turns: &[Turn]) -> Result<String, String> {
    let mut s = Server::open(cwd)?;
    let anchor = turns.last().ok_or(msg_invalid())?;
    let res = s.call(
        "thread/fork",
        json!({"threadId":parent,"lastTurnId":anchor.id,"cwd":cwd,"excludeTurns":true}),
    )?;
    let sid = child_id(&res)?;
    if res["thread"]["forkedFromId"] != parent || sid == parent {
        return Err(msg_invalid().into());
    }
    let mut inherited = s.turns(&sid, cwd)?;
    transcript::seal(&mut inherited)?;
    if inherited.len() != turns.len() || inherited.last().is_none_or(|t| t.seal != anchor.seal) {
        return Err(crate::language::text("Native fork didn’t match the preview. Nothing sent. Try turn-by-turn text.", "原生分叉没有精确复现预览，未发送。可改选逐轮文字").into());
    }
    s.pipe.close()?;
    Ok(sid)
}

// An imported prefix is model-visible but is not listed as new Codex turns.
// Keep it in the canvas snapshot too, so further forks include it exactly once.
pub(super) fn inject(cwd: &str, turns: &[Turn]) -> Result<String, String> {
    let mut s = Server::open(cwd)?;
    let sid = child_id(&s.call("thread/start", json!({"cwd":cwd}))?)?;
    let items: Vec<_> = transcript::messages(turns)
        .map(|m| {
            json!({
                "type":"message","role":m.role,
                "content":[{"type":if m.role=="user"{"input_text"}else{"output_text"},"text":m.text}]
            })
        })
        .collect();
    for chunk in items.chunks(80) {
        s.call("thread/inject_items", json!({"threadId":sid,"items":chunk}))?;
    }
    s.pipe.close()?;
    let root = history::root("codex").ok_or(msg_invalid())?;
    let path = history::locate(&root, "codex", &sid, Path::new(cwd))?;
    let mut check = transcript::messages(turns);
    transcript::scan(&path, |v| {
        if let Some((user, text)) = reader::message("codex", v) {
            if Some(&Message::new(user, text)) != check.next() {
                return Err(crate::language::text("The text written by Codex differs from the fork preview", "Codex 写入的文字与分叉预览不符").into());
            }
        }
        Ok(())
    })?;
    if check.next().is_some() {
        return Err(crate::language::text("Codex didn’t save all history. Nothing sent.", "Codex 没有保存全部历史，未发送").into());
    }
    Ok(sid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_visible_dialogue_crosses_the_cli_boundary() {
        let mut t = Turn::default();
        for item in [
            json!({"type":"userMessage","content":[
                {"type":"text","text":"<environment_context>private"},
                {"type":"text","text":"你好\n  ab 👋"},
                {"type":"image","url":"data:omit"},
                {"type":"text","text":"omit","isVisible":false}]}),
            json!({"type":"agentMessage","text":"progress"}),
            json!({"type":"reasoning","text":"private"}),
            json!({"type":"agentMessage","text":"private","visibility":"internal"}),
            json!({"type":"commandExecution","aggregatedOutput":"private"}),
            json!({"type":"mcpToolCall","result":"private"}),
            json!({"type":"contextCompaction"}),
            json!({"type":"agentMessage","text":"final"}),
        ] {
            extract(&item, &mut t);
        }
        assert_eq!(t.attachments, 1);
        assert_eq!(t.tools, 2);
        assert!(t.compacted);
        assert_eq!(
            t.messages,
            vec![
                Message::new(true, "你好\n  ab 👋".into()),
                Message::new(false, "progress".into()),
                Message::new(false, "final".into())
            ]
        );
    }
}
