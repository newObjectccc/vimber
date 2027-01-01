//! Allowlist the CLI records that describe a real, unanswered question.
//! No free-form assistant output, tool results, or pane contents become a form.
use super::*;
use crate::reader;
use std::{
    io::{Read, Seek, SeekFrom},
    os::unix::fs::MetadataExt,
};

#[derive(Debug)]
pub(super) enum Target {
    Async { index: usize },
    Sync(Vec<String>),
    Grok,
}

#[derive(Debug)]
pub(super) struct Request {
    pub form: Form,
    pub target: Target,
    call: String,
    file: (u64, u64),
    offset: u64,
}

#[derive(Deserialize)]
struct Reply {
    question: String,
    answer: String,
    #[serde(rename = "questionItemId")]
    key: String,
}

fn replies(s: &str) -> Option<Vec<Reply>> {
    let raw = s
        .trim()
        .strip_prefix("<send_user_message_question_reply>")?
        .strip_suffix("</send_user_message_question_reply>")?;
    let entries: Vec<Reply> = serde_json::from_str(raw).ok()?;
    (!entries.is_empty()).then_some(entries)
}

pub(crate) fn display_reply(body: &str) -> Option<String> {
    Some(
        replies(body)?
            .into_iter()
            .map(|r| format!("{}\n{}", r.question, r.answer))
            .collect::<Vec<_>>()
            .join("\n\n"),
    )
}

fn answered(row: &Value) -> Vec<Reply> {
    reader::message("codex", row)
        .and_then(|(user, body)| if user { replies(&body) } else { None })
        .unwrap_or_default()
}

fn key(call: &str, index: usize) -> String {
    serde_json::json!(["request_user_input_async", call, index]).to_string()
}

fn codex(
    rows: impl Iterator<Item = Value>,
    sid: &str,
    pos: usize,
) -> Option<(String, Target, Vec<Question>, usize)> {
    let mut queue = vec![];
    let mut sync = None;
    for v in rows {
        let p = &v["payload"];
        let item = &p["item"];
        if !v["type"].is_string() || reader::hidden(&v) || reader::hidden(p) || reader::hidden(item)
        {
            continue;
        }
        match (v["type"].as_str()?, p["type"].as_str().unwrap_or("")) {
            ("event_msg", "task_started" | "task_complete" | "turn_aborted") => {
                sync = None;
                queue.clear();
            }
            ("event_msg", "item_completed")
                if p["thread_id"] == sid
                    && item["type"] == "AgentMessage"
                    && item["delivery"] == "async"
                    && !item["questions"].is_null() =>
            {
                let Some(id) = field(&item["id"], 256) else {
                    continue;
                };
                let Some(questions) = group(item, Agent::Async) else {
                    continue;
                };
                for (index, q) in questions.into_iter().enumerate() {
                    queue.push((id.clone(), index, q));
                }
            }
            ("response_item", "message") if p["role"] == "user" => {
                for a in answered(&v) {
                    queue.retain(|(id, i, q)| key(id, *i) != a.key || a.question != q.title);
                }
            }
            ("response_item", "function_call")
                if p["name"] == "request_user_input"
                    && (p["namespace"].is_null() || p["namespace"] == "message_user") =>
            {
                sync = (|| {
                    let arg: Value = serde_json::from_str(p["arguments"].as_str()?).ok()?;
                    let qs = group(&arg, Agent::Codex)?;
                    let ids = arg["questions"]
                        .as_array()?
                        .iter()
                        .map(|q| field(&q["id"], 128))
                        .collect::<Option<Vec<_>>>()?;
                    if ids.iter().collect::<HashSet<_>>().len() != ids.len() {
                        return None;
                    }
                    Some((field(&p["call_id"], 256)?, Target::Sync(ids), qs, 0))
                })();
            }
            ("response_item", "function_call_output") => {
                if sync.as_ref().is_some_and(|(id, ..)| p["call_id"] == *id) {
                    sync = None;
                }
            }
            _ => {}
        }
    }
    if let Some(form) = sync {
        return Some(form);
    }
    let remaining = queue.len();
    let (id, index, q) = queue.into_iter().nth(pos)?;
    Some((id, Target::Async { index }, vec![q], remaining))
}

fn grok(
    rows: impl Iterator<Item = Value>,
    sid: &str,
) -> Option<(String, Target, Vec<Question>, usize)> {
    let mut pending = None;
    for row in rows {
        if row["method"] != "session/update"
            || reader::hidden(&row)
            || reader::hidden(&row["params"])
        {
            continue;
        }
        let Some(p) = crate::grok::update(&row, sid) else {
            continue;
        };
        let tool = &p["_meta"]["x.ai/tool"];
        match p["sessionUpdate"].as_str() {
            Some("tool_call")
                if tool["name"] == "ask_user_question"
                    && tool["namespace"] == "grok_build"
                    && tool["kind"] == "ask_user"
                    && tool["read_only"] == true
                    && !reader::hidden(p) =>
            {
                pending = group(&p["rawInput"], Agent::Grok)
                    .filter(|qs| qs.len() == 1)
                    .map(|qs| (p["toolCallId"].clone(), qs));
            }
            Some("tool_call_update")
                if pending
                    .as_ref()
                    .is_some_and(|(id, _)| *id == p["toolCallId"])
                    && matches!(
                        p["status"].as_str(),
                        Some("completed" | "failed" | "cancelled")
                    ) =>
            {
                pending = None
            }
            Some("user_message_chunk") => pending = None,
            _ => {}
        }
    }
    let (id, qs) = pending?;
    Some((field(&id, 256)?, Target::Grok, qs, 1))
}

// Long runs can contain images or multi-megabyte command output. Bound both
// disk IO and JSON parsing; never infer missing fields from the terminal.
fn rows(bytes: &[u8]) -> impl Iterator<Item = Value> + '_ {
    bytes
        .split(|&c| c == b'\n')
        .filter(|row| row.len() <= 128 * 1024)
        .filter_map(|row| {
            let s = std::str::from_utf8(row).ok()?;
            if [
                "task_started",
                "task_complete",
                "turn_aborted",
                "\"questions\"",
                "request_user_input",
                "function_call_output",
                "send_user_message_question_reply",
                "tool_call",
                "user_message_chunk",
            ]
            .iter()
            .any(|k| s.contains(k))
            {
                serde_json::from_str(s).ok()
            } else {
                None
            }
        })
}

pub(super) fn request(core: &Core, item: &Item, pane: &Pane) -> Option<Request> {
    let sid = item.sid.as_deref()?;
    let (mut file, _) = pocket::source(core, item).ok()?;
    let meta = file.metadata().ok()?;
    let start = meta.len().saturating_sub(4 * 1024 * 1024);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = vec![];
    file.take(meta.len() - start).read_to_end(&mut bytes).ok()?;
    if bytes.last() != Some(&b'\n') {
        return None;
    }
    let rows = rows(&bytes);
    let (call, target, questions, remaining) = if item.agent == "codex" {
        codex(rows, sid, terminal::position(&pane.screen).unwrap_or(0))?
    } else {
        grok(rows, sid)?
    };
    let identity = (meta.dev(), meta.ino());
    let key = pocket::binding(core, item).ok()?.key;
    let token = pocket::digest(
        &serde_json::to_vec(&(
            key,
            sid,
            identity,
            &pane.identity,
            &call,
            format!("{target:?}"),
            &questions,
        ))
        .ok()?,
    );
    let remaining = remaining.max(questions.len());
    Some(Request {
        call,
        target,
        form: Form {
            token,
            questions,
            remaining,
        },
        file: identity,
        offset: meta.len(),
    })
}

impl Request {
    fn received(&self, row: &Value, sid: &str, values: &[String]) -> bool {
        match &self.target {
            Target::Async { index } => answered(row).iter().any(|reply| {
                reply.key == key(&self.call, *index)
                    && reply.question == self.form.questions[0].title
                    && reply.answer == values[0]
            }),
            Target::Sync(ids) => {
                let p = &row["payload"];
                if row["type"] != "response_item"
                    || p["type"] != "function_call_output"
                    || p["call_id"] != self.call
                {
                    return false;
                }
                let Some(result) = p["output"]
                    .as_str()
                    .and_then(|s| serde_json::from_str::<Value>(s).ok())
                else {
                    return false;
                };
                ids.iter().zip(values).all(|(id, answer)| {
                    let answers = &result["answers"][id]["answers"];
                    answers == &serde_json::json!([answer])
                        || answers
                            == &serde_json::json!([
                                "None of the above",
                                format!("user_note: {answer}")
                            ])
                })
            }
            Target::Grok => {
                let Some(p) = crate::grok::update(row, sid) else {
                    return false;
                };
                let a = &p["rawOutput"]["UserAnswered"]["answers"][0];
                p["sessionUpdate"] == "tool_call_update"
                    && p["toolCallId"] == self.call
                    && p["status"] == "completed"
                    && p["rawOutput"]["type"] == "AskUserQuestion"
                    && a["question"] == self.form.questions[0].title
                    && a["picked"] == serde_json::json!(values)
            }
        }
    }

    pub(super) fn confirm(
        &self,
        core: &Core,
        item: &Item,
        values: &[String],
    ) -> Result<(), DeliveryError> {
        let (mut file, _) = pocket::source(core, item).map_err(|_| uncertain())?;
        let meta = file.metadata().map_err(|_| uncertain())?;
        if (meta.dev(), meta.ino()) != self.file {
            return Err(uncertain());
        }
        file.seek(SeekFrom::Start(self.offset))
            .map_err(|_| uncertain())?;
        let mut bytes = vec![];
        for _ in 0..24 {
            thread::sleep(Duration::from_millis(50));
            let budget = (512 * 1024usize).saturating_sub(bytes.len());
            if budget == 0 {
                break;
            }
            (&mut file)
                .take(budget as u64)
                .read_to_end(&mut bytes)
                .map_err(|_| uncertain())?;
            if rows(&bytes).any(|v| self.received(&v, item.sid.as_deref().unwrap_or(""), values)) {
                return Ok(());
            }
        }
        Err(uncertain())
    }
}
