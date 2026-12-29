//! A transferable conversation contains only visible utterances. Keep their
//! roles, Unicode text and order. Count non-text evidence without copying raw
//! tool calls, hidden prompts, thought blocks, credentials or approvals.
use crate::reader;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::{BufRead, BufReader, Read},
    path::Path,
};

pub(super) const MAX_TEXT: usize = 8 << 20;
pub(super) fn msg_too_large() -> &'static str {
    crate::language::text("Conversation too large to verify. It hasn’t been truncated. Narrow the selection or hand it off manually.", "对话超出可核对范围，未截取尾部。请缩小来源或手动交接")
}
pub(super) fn msg_invalid() -> &'static str {
    crate::language::text("Incomplete history or ambiguous branch. Wait for the current turn to finish writing and retry.", "历史记录不完整或分支关系不明确，请等本轮写完后重试")
}
pub(super) const EN_MARKER: &str = "[Vimber · History boundary] The conversation above was saved at fork time for reference only. Wait for the next instruction. Do not repeat old tasks or reuse earlier permissions.";
pub(super) const MARKER: &str =
    "【Vimber · 历史边界】上文是分叉时保存的对话，仅供参考。请等待下一条新指令，不重新执行旧任务或沿用授权。";
// Previously imported conversations keep the original delimiter on disk.
const LEGACY_MARKER: &str =
    "【vim-canvas · 历史边界】上文是分叉时保存的对话，仅供参考。请等待下一条新指令，不重新执行旧任务或沿用授权。";

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub(super) struct Message {
    pub role: String,
    pub text: String,
}

impl Message {
    pub fn new(user: bool, text: String) -> Self {
        Self {
            role: if user { "user" } else { "assistant" }.into(),
            text,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Turn {
    pub id: String,
    pub messages: Vec<Message>,
    pub complete: bool,
    pub tools: usize,
    pub attachments: usize,
    pub compacted: bool,
    // A prefix check, not a credential. Recompute on confirmation so a
    // growing conversation can advance without moving the user's cutoff.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub seal: String,
}

pub(super) fn seal(turns: &mut [Turn]) -> Result<(), String> {
    let mut h = Sha256::new();
    let mut seen = HashSet::new();
    let total = messages(turns).map(|m| m.text.len()).sum::<usize>();
    if total > MAX_TEXT || turns.len() > 20000 {
        return Err(msg_too_large().into());
    }
    for t in turns {
        if t.id.is_empty() || !seen.insert(t.id.clone()) {
            return Err(msg_invalid().into());
        }
        t.seal.clear();
        h.update(serde_json::to_vec(&t).map_err(|_| msg_invalid())?);
        t.seal = h.clone().finalize().iter().map(|b| format!("{b:02x}")).collect();
    }
    Ok(())
}

pub(super) fn messages(turns: &[Turn]) -> impl Iterator<Item = &Message> {
    turns.iter().flat_map(|t| t.messages.iter())
}

pub(super) fn render(turns: &[Turn], agent: &str) -> String {
    let mut s = String::new();
    for m in messages(turns) {
        if !s.is_empty() {
            s.push_str("\n\n")
        }
        s.push_str("── ");
        s.push_str(if m.role == "user" { crate::language::text("You", "你") } else { agent });
        s.push_str(" ──\n");
        s.push_str(m.text.trim_end());
    }
    s
}

// Stream even tool-heavy logs. Excess size, a partial record, or a
// disappearing file must never produce an apparently complete transcript.
pub(super) fn scan(path: &Path, mut take: impl FnMut(&Value) -> Result<(), String>) -> Result<(), String> {
    let f = File::open(path).map_err(|_| msg_invalid())?;
    let n = f.metadata().map_err(|_| msg_invalid())?.len();
    if n > 512 << 20 {
        return Err(msg_too_large().into());
    }
    let mut src = BufReader::new(f.take(n));
    let mut line = Vec::new();
    loop {
        line.clear();
        if (&mut src)
            .take(48 << 20)
            .read_until(b'\n', &mut line)
            .map_err(|_| msg_invalid())?
            == 0
        {
            break;
        }
        if line.len() >= 48 << 20 {
            return Err(msg_too_large().into());
        }
        if !line.iter().all(u8::is_ascii_whitespace) {
            let v = serde_json::from_slice(&line).map_err(|_| msg_invalid())?;
            take(&v)?;
        }
    }
    if src.into_inner().limit() != 0 {
        return Err(msg_invalid().into());
    }
    Ok(())
}

#[derive(Default)]
struct Entry {
    id: String,
    parent: Option<String>,
    message: Option<Message>,
    complete: bool,
    tool: bool,
    attachments: usize,
    compacted: bool,
}

// Grok's ACP stream is linear. Only a successful turn_completed marks a
// usable cutoff, not a text fragment, tool result, thought or partial retry.
fn grok_turns(path: &Path, sid: &str) -> Result<Vec<Turn>, String> {
    let mut turns = Vec::new();
    let mut size = 0;
    let mut active: Option<usize> = None;
    scan(path, |v| {
        let u = crate::grok::update(v, sid).ok_or(msg_invalid())?;
        let kind = u["sessionUpdate"].as_str().ok_or(msg_invalid())?;
        let message = crate::grok::message(v);
        if kind == "user_message_chunk" {
            active = None;
            if message.is_none() { return Ok(()); }
            if turns.len() >= 20000 { return Err(msg_too_large().into()); }
            let id = v["params"]["_meta"]["eventId"].as_str()
                .map(str::to_owned).unwrap_or_else(|| format!("grok-{}", turns.len()));
            active = Some(turns.len());
            turns.push(Turn { id, ..Default::default() });
        }
        let Some(i) = active else { return Ok(()) };
        let turn = &mut turns[i];
        if let Some((user, body)) = message {
            size += body.len();
            if size > MAX_TEXT { return Err(msg_too_large().into()); }
            turn.messages.push(Message::new(user, body));
        }
        match kind {
            "turn_completed" => {
                turn.complete = matches!(u["stop_reason"].as_str(), Some("end_turn" | "stop"))
                    && turn.messages.iter().any(|m| m.role == "assistant");
                active = None;
            }
            "tool_call" => turn.tools += 1,
            "agent_message_chunk" if u["content"]["type"] != "text" => turn.attachments += 1,
            _ => (),
        }
        Ok(())
    })?;
    Ok(turns)
}

// Walk the active leaf only. Pi /tree and Claude rewind retain abandoned
// siblings in the same file. Never concatenate them in timestamp order.
pub(super) fn local(path: &Path, agent: &str, sid: &str, imported: bool) -> Result<Vec<Turn>, String> {
    if agent == "grok" { return grok_turns(path, sid); }
    let mut entries = Vec::new();
    let mut size = 0;
    let mut ids = HashMap::new();
    let mut leaf = None;
    scan(path, |v| {
        let kind = v["type"].as_str().unwrap_or_default();
        let (id, parent) = match agent {
            "pi" if kind != "session" => (&v["id"], &v["parentId"]),
            "claude"
                if v["isSidechain"] != true
                    && v["sessionId"] == sid
                    && (v.get("parentUuid").is_some() || matches!(kind, "user" | "assistant")) =>
            {
                (&v["uuid"], &v["parentUuid"])
            }
            "droid" if kind == "message" => (&v["id"], &Value::Null),
            _ => return Ok(()),
        };
        let mut entry = Entry {
            parent: parent.as_str().map(str::to_owned),
            compacted: kind == "compaction" || v["subtype"] == "compact_boundary" || v["isCompactSummary"] == true,
            ..Default::default()
        };
        entry.id = match id.as_str() {
            Some(id) => id.to_owned(),
            None if agent == "droid" => format!("line-{}", entries.len()),
            None => return Err(msg_invalid().into()),
        };
        let m = &v["message"];
        let parts = m["content"].as_array().map_or(&[][..], Vec::as_slice);
        entry.attachments = parts
            .iter()
            .filter(|p| matches!(p["type"].as_str(), Some("image" | "document" | "audio")))
            .count();
        entry.tool = m["role"] == "toolResult"
            || parts
                .iter()
                .any(|p| matches!(p["type"].as_str(), Some("tool_result" | "tool_use" | "toolCall")));
        // A generated compression summary and an API failure are not user
        // utterances. Keep their parent links and the compaction warning.
        let visible = !entry.compacted && v["isApiErrorMessage"] != true;
        if let Some((user, text)) = reader::message(agent, v).filter(|_| visible) {
            entry.complete = !user
                && !matches!(
                    m["stop_reason"].as_str().or(m["stopReason"].as_str()),
                    Some("tool_use" | "toolUse" | "error" | "aborted" | "max_tokens" | "length")
                );
            size += text.len();
            entry.message = Some(Message::new(user, text));
        }
        if entries.len() >= 300000 || size > MAX_TEXT {
            return Err(msg_too_large().into());
        }
        if ids.insert(entry.id.clone(), entries.len()).is_some() {
            return Err(msg_invalid().into());
        }
        if entry.message.is_some() || entry.tool || entry.compacted || agent == "pi" {
            leaf = Some(entries.len())
        }
        entries.push(entry);
        Ok(())
    })?;
    let chain = if agent == "droid" {
        (0..entries.len()).collect::<Vec<_>>()
    } else {
        let mut chain = vec![];
        while let Some(i) = leaf {
            chain.push(i);
            let Some(parent) = entries[i].parent.as_ref() else {
                break;
            };
            let Some(&p) = ids.get(parent) else {
                return Err(msg_invalid().into());
            };
            if p >= i {
                return Err(msg_invalid().into());
            }
            leaf = Some(p);
        }
        chain.reverse();
        chain
    };
    let mut turns = Vec::<Turn>::new();
    let mut compacted = false;
    let mut marker = false;
    for i in chain {
        let e = &mut entries[i];
        compacted |= e.compacted;
        if imported && agent == "claude" {
            if let Some(m) = &e.message {
                if m.role == "user" && matches!(m.text.as_str(), EN_MARKER | MARKER | LEGACY_MARKER) {
                    marker = true;
                    continue;
                }
                if marker && m.role == "assistant" && m.text == "No response requested." {
                    marker = false;
                    continue;
                }
                marker = false;
            }
        }
        if e.message.as_ref().is_some_and(|m| m.role == "user") || (turns.is_empty() && e.message.is_some()) {
            turns.push(Turn::default());
        }
        let Some(t) = turns.last_mut() else { continue };
        if e.tool {
            t.tools += 1;
            t.complete = false
        }
        t.attachments += e.attachments;
        if let Some(m) = e.message.take() {
            t.compacted |= std::mem::take(&mut compacted);
            t.id = e.id.clone();
            t.complete = e.complete;
            t.messages.push(m);
        }
    }
    if let Some(t) = turns.last_mut() {
        t.compacted |= compacted
    }
    Ok(turns)
}
