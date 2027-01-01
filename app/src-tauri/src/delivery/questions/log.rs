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
    // A pasted XML example or an ordinary prompt must not turn into an
    // answer in history and silently change the current turn's identity.
    if entries.is_empty() || entries.len() > 8 {
        return None;
    }
    for r in &entries {
        let (kind, call, index): (String, String, usize) = serde_json::from_str(&r.key).ok()?;
        if kind != "request_user_input_async"
            || call.is_empty()
            || call.len() > 256
            || index >= 8
            || r.question.trim().is_empty()
            || r.answer.trim().is_empty()
        {
            return None;
        }
    }
    Some(entries)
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
        if !matches!(
            row["method"].as_str(),
            Some("session/update" | "_x.ai/session/update")
        ) || reader::hidden(&row)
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
                pending =
                    group(&p["rawInput"], Agent::Grok).map(|qs| (p["toolCallId"].clone(), qs));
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
    fn received(&self, row: &Value, sid: &str, values: &[String], sent: &[Answer]) -> bool {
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
                ids.iter()
                    .zip(values)
                    .zip(sent)
                    .all(|((id, answer), given)| {
                        let expected = if given.picks.is_empty() {
                            serde_json::json!(["None of the above", format!("user_note: {answer}")])
                        } else {
                            serde_json::json!([answer])
                        };
                        result["answers"][id]["answers"] == expected
                    })
            }
            Target::Grok => {
                let Some(p) = crate::grok::update(row, sid) else {
                    return false;
                };
                let Some(replies) = p["rawOutput"]["UserAnswered"]["answers"].as_array() else {
                    return false;
                };
                p["sessionUpdate"] == "tool_call_update"
                    && p["toolCallId"] == self.call
                    && p["status"] == "completed"
                    && p["rawOutput"]["type"] == "AskUserQuestion"
                    && replies.len() == sent.len()
                    && replies
                        .iter()
                        .zip(&self.form.questions)
                        .zip(sent)
                        .all(|((a, q), given)| {
                            let picks: Vec<_> =
                                given.picks.iter().map(|&i| &q.choices[i].label).collect();
                            a["question"] == q.title
                                && a["picked"] == serde_json::json!(picks)
                                && a["typed"].as_str().unwrap_or_default() == given.text
                        })
            }
        }
    }

    pub(super) fn confirm(
        &self,
        core: &Core,
        item: &Item,
        values: &[String],
        sent: &[Answer],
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
            if rows(&bytes)
                .any(|v| self.received(&v, item.sid.as_deref().unwrap_or(""), values, sent))
            {
                return Ok(());
            }
        }
        Err(uncertain())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pending() -> Value {
        json!({"type":"event_msg","payload":{"type":"item_completed","thread_id":"sid",
        "item":{"type":"AgentMessage","id":"call","delivery":"async","questions":[
            {"title":"Package?","options":["Stable","Preview"]},{"title":"Notes?"}
        ]}}})
    }

    fn reply(index: usize, question: &str, answer: &str) -> Value {
        let rows =
            json!([{"question":question,"answer":answer,"questionItemId":key("call",index)}]);
        let text = format!(
            "<send_user_message_question_reply>\n{rows}\n</send_user_message_question_reply>"
        );
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":text}]}})
    }

    fn event(kind: &str) -> Value {
        json!({"type":"event_msg","payload":{"type":kind}})
    }

    #[test]
    fn queued_questions_keep_their_original_index_and_end_with_the_turn() {
        let first = reply(0, "Package?", "Preview");
        let second = reply(1, "Notes?", "OK");
        assert!(codex([pending()].into_iter(), "other", 0).is_none());
        let (_, _, original, total) = codex([pending()].into_iter(), "sid", 1).unwrap();
        assert_eq!(total, 2);
        let (call, target, questions, remaining) =
            codex([pending(), first.clone()].into_iter(), "sid", 0).unwrap();
        assert_eq!(remaining, 1);
        assert_eq!(original[0].title, questions[0].title);
        assert!(matches!(target, Target::Async { index: 1 }));
        let request = Request {
            call,
            target,
            form: Form {
                token: "test".into(),
                questions,
                remaining,
            },
            file: (0, 0),
            offset: 0,
        };
        assert!(!request.received(&first, "sid", &["Preview".into()], &[]));
        assert!(!request.received(&second, "sid", &["other".into()], &[]));
        assert!(request.received(&second, "sid", &["OK".into()], &[]));
        for end in [
            second,
            event("task_complete"),
            event("turn_aborted"),
            event("task_started"),
        ] {
            assert!(codex([pending(), first.clone(), end].into_iter(), "sid", 0).is_none());
        }
        let text = reader::message("codex", &first).unwrap().1;
        assert_eq!(display_reply(&text).as_deref(), Some("Package?\nPreview"));
        assert!(display_reply(&text.replace("request_user_input_async", "other")).is_none());
        assert!(display_reply(&format!("sample {text}")).is_none());
    }

    #[test]
    fn no_form_from_text_another_tool_or_a_completed_call() {
        let args = json!({"questions":[{"question":"Package?","id":"pkg","options":[{"label":"Preview"}]}]});
        let call = json!({"type":"response_item","payload":{"type":"function_call","name":"request_user_input",
            "namespace":"message_user","call_id":"call2","arguments":args.to_string()}});
        let output = json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call2",
            "output":json!({"answers":{"pkg":{"answers":["Preview"]}}}).to_string()}});
        let (id, target, questions, _) = codex([call.clone()].into_iter(), "sid", 0).unwrap();
        let req = Request {
            call: id,
            target,
            form: Form {
                token: "test".into(),
                questions,
                remaining: 1,
            },
            file: (0, 0),
            offset: 0,
        };
        let sent = [Answer {
            picks: vec![0],
            text: String::new(),
        }];
        assert!(req.received(&output, "sid", &["Preview".into()], &sent));
        assert!(!req.received(&output, "sid", &["wrong".into()], &sent));
        let mut other = call.clone();
        other["payload"]["namespace"] = json!("external");
        assert!(codex([other].into_iter(), "sid", 0).is_none());
        assert!(codex([call, output].into_iter(), "sid", 0).is_none());
        assert!(codex(rows(json!({"type":"event_msg","payload":{"type":"agent_message","message":pending().to_string()}}).to_string().as_bytes()),"sid",0).is_none());
    }

    #[test]
    fn grok_requires_the_live_read_only_question_and_exact_picks() {
        let frame = |update: Value| json!({"method":"session/update","params":{"sessionId":"g","update":update}});
        let mut ask = frame(json!({"sessionUpdate":"tool_call","toolCallId":"ask",
            "_meta":{"x.ai/tool":{"name":"ask_user_question","kind":"ask_user","read_only":true,"namespace":"grok_build"}},
            "rawInput":{"questions":[{"question":"Build?","multi_select":true,"options":[{"label":"A"},{"label":"B"}]}]}}));
        let done = frame(
            json!({"sessionUpdate":"tool_call_update","toolCallId":"ask","status":"completed",
            "rawOutput":{"type":"AskUserQuestion","UserAnswered":{"answers":[{"question":"Build?","picked":["A","B"]}]}}}),
        );
        assert!(grok([ask.clone()].into_iter(), "wrong").is_none());
        let (call, target, questions, remaining) = grok([ask.clone()].into_iter(), "g").unwrap();
        let req = Request {
            call,
            target,
            form: Form {
                token: "test".into(),
                questions,
                remaining,
            },
            file: (0, 0),
            offset: 0,
        };
        let mut sent = [Answer {
            picks: vec![0, 1],
            text: String::new(),
        }];
        assert!(req.received(&done, "g", &[], &sent));
        sent[0].picks.pop();
        assert!(!req.received(&done, "g", &[], &sent));
        assert!(grok([ask.clone(), done].into_iter(), "g").is_none());
        ask["params"]["update"]["_meta"]["x.ai/tool"]["read_only"] = json!(false);
        assert!(grok([ask].into_iter(), "g").is_none());
    }
}
