//! Read only the latest committed turn of the exact bound session. The normal
//! clipboard reader may fall back to an older answer; a relay must never do so.
use super::{files, poll, run, Path, PathBuf, Value, LIMIT};
use crate::{grok, history, reader};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
};

pub(super) fn mail(dir: &Path, ticket: &str, key: &str) -> Result<Option<String>, String> {
    let path = dir.join(format!("mail-{ticket}"));
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    let body = files::read(&path, LIMIT as u64)?;
    let reply = body
        .strip_prefix(key)
        .and_then(|s| s.strip_prefix('\n'))
        .ok_or(crate::language::text("Handoff came from a different terminal. Skipped.", "交接来自不同的终端，已跳过"))?;
    Ok(Some(reply.into()))
}

// Avoid walking history and deserializing unchanged or growing transcripts
// on every tick. Drop the cache with the task. Never cache pane contents.
#[derive(Default)]
pub(super) struct Tail {
    path: Option<PathBuf>,
    stamp: Option<(u64, u64, i64, i64)>,
    answer: Option<(String, u64)>,
}

impl Tail {
    pub fn read(&mut self, status: &Path, run: &run::Run) -> Option<(String, u64)> {
        let sid = run.sid.as_deref()?;
        let agent = run.agent.as_str();
        if !matches!(agent, "codex" | "grok") {
            let mut snap = poll::Snapshot::default();
            if poll::hook_state(status, &run.key, &mut snap)?.as_str() != sid
                || !(snap.event.as_deref() == Some("Stop")
                    || (snap.event.as_deref() == Some("Notification")
                        && snap.hook.as_ref()?["notification_type"] == "idle_prompt"))
            {
                return None;
            }
        }
        if self.path.is_none() {
            let root = history::root(agent)?;
            self.path = Some(history::locate(&root, agent, sid, Path::new(&run.cwd)).ok()?);
        }
        let path = self.path.as_ref()?;
        let Ok(file) = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
        else {
            // Rediscover moved or rotated logs on the next poll.
            *self = Self::default();
            return None;
        };
        let meta = file.metadata().ok()?;
        let stamp = (meta.ino(), meta.len(), meta.mtime(), meta.mtime_nsec());
        if !meta.is_file() || self.stamp.is_some_and(|s| s.0 != stamp.0) {
            *self = Self::default();
            return None;
        }
        if self.stamp != Some(stamp) {
            let (bytes, offset) = tail(file, &meta)?;
            self.answer = completed(agent, sid, &bytes, offset);
            self.stamp = Some(stamp);
        }
        self.answer.clone()
    }
}

fn tail(mut file: File, meta: &fs::Metadata) -> Option<(Vec<u8>, u64)> {
    let size = meta.len();
    let start = size.saturating_sub(512 * 1024);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::with_capacity((size - start) as usize);
    file.take(size - start).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 == size - start).then_some((bytes, start))
}

// The absolute end of the final record differentiates identical answers in
// consecutive turns, without counting later metadata as another answer.
fn completed(agent: &str, sid: &str, bytes: &[u8], offset: u64) -> Option<(String, u64)> {
    if agent == "grok" {
        let (text, end) = grok::completed_reply(bytes, offset > 0, sid)?;
        return Some((text, offset + end as u64));
    }
    let start = if offset > 0 {
        bytes.iter().position(|b| *b == b'\n')? + 1
    } else {
        0
    };
    let rows = bytes[start..].strip_suffix(b"\n")?;
    let mut done = false;
    let mut end = offset + bytes.len() as u64;
    for line in rows.rsplit(|b| *b == b'\n') {
        let position = end;
        end -= line.len() as u64 + 1;
        if line.is_empty() {
            continue;
        }
        let row: Value = serde_json::from_slice(line).ok()?;
        if reader::hidden(&row) {
            continue;
        }
        if agent == "codex" && row["type"] == "event_msg" {
            let event = &row["payload"];
            match event["type"].as_str()? {
                "task_complete"
                    if !done && event["error"].is_null() && reader::final_answer(agent, &row) =>
                {
                    if let Some(text) = event["last_agent_message"].as_str() {
                        return Some((text.into(), position));
                    }
                    done = true;
                }
                "task_started" | "task_complete" | "turn_aborted" | "user_message" | "error" => {
                    return None
                }
                _ => (),
            }
            continue;
        }
        if agent == "claude" && row["sessionId"].as_str().is_some_and(|id| id != sid) {
            return None;
        }
        let message = if agent == "codex" {
            &row["payload"]
        } else {
            &row["message"]
        };
        if !matches!(message["role"].as_str(), Some("user" | "assistant")) {
            continue;
        }
        if (agent == "codex" && !done)
            || !reader::final_answer(agent, &row)
            || matches!(
                message["stop_reason"].as_str(),
                Some("error" | "tool_use" | "max_tokens")
            )
            || message["content"].as_array().is_some_and(|parts| {
                parts.iter().any(|p| {
                    matches!(
                        p["type"].as_str(),
                        Some("tool_use" | "toolCall" | "tool_result")
                    )
                })
            })
        {
            return None;
        }
        let (user, text) = reader::bound_message(agent, sid, &row)?;
        return (!user).then_some((text, position));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn read(agent: &str, lines: &[Value]) -> Option<String> {
        let text = lines.iter().map(|v| format!("{v}\n")).collect::<String>();
        completed(agent, "s", text.as_bytes(), 0).map(|(text, _)| text)
    }

    #[test]
    fn identical_answers_in_different_turns_have_distinct_positions() {
        let answer = json!({"type":"event_msg","payload":{"type":"task_complete","last_agent_message":"OK"}});
        let first = format!("{answer}\n");
        let metadata = format!("{first}{{\"type\":\"metadata\"}}\n");
        let next = format!("{metadata}{answer}\n");
        let record = |s: &str| completed("codex", "s", s.as_bytes(), 0).unwrap();
        assert_eq!(record(&first), record(&metadata));
        assert_eq!(record(&first).0, record(&next).0);
        assert_ne!(record(&first).1, record(&next).1);
        assert_eq!(
            record(&next),
            completed("codex", "s", &next.as_bytes()[5..], 5).unwrap()
        );
    }

    #[test]
    fn codex_never_reuses_the_last_visible_answer_from_an_unfinished_or_aborted_turn() {
        let message = json!({"type":"response_item","payload":{
            "type":"message","phase":"final_answer","role":"assistant","content":"a"}});
        let finish =
            json!({"type":"event_msg","payload":{"type":"task_complete","last_agent_message":"a"}});
        assert_eq!(
            read("codex", &[message.clone(), finish.clone()]).as_deref(),
            Some("a")
        );
        for event in ["turn_aborted", "task_started", "error", "user_message"] {
            let other = json!({"type":"event_msg","payload":{"type":event}});
            assert_eq!(read("codex", &[finish.clone(), other]), None);
        }
        assert_eq!(read("codex", &[finish.clone(), message]), None);
        assert_eq!(
            completed("codex", "s", finish.to_string().as_bytes(), 0),
            None
        );
    }

    #[test]
    fn only_visible_top_level_agent_text_can_be_a_receipt() {
        for (agent, kind) in [
            ("claude", "assistant"),
            ("pi", "message"),
            ("droid", "message"),
        ] {
            let row = json!({"type":kind,"sessionId":"s","message":{"role":"assistant",
                "content":[{"type":"text","text":"a"}]}});
            assert_eq!(
                read(agent, std::slice::from_ref(&row)).as_deref(),
                Some("a")
            );
            for other in [
                json!({"type":kind,"message":{"role":"user","content":"a"}}),
                json!({"type":kind,"message":{"role":"assistant","content":"a","phase":"commentary"}}),
                json!({"type":kind,"message":{"role":"assistant","content":"a","stopReason":"aborted"}}),
                json!({"type":kind,"message":{"role":"assistant","content":[{"type":"tool_use","text":"a"}]}}),
                json!({"type":kind,"message":{"role":"assistant","content":"a"},"isSidechain":true}),
            ] {
                assert!(read(agent, &[other]).is_none());
            }
        }
        assert!(read(
            "claude",
            &[json!({"type":"assistant","sessionId":"other",
            "message":{"role":"assistant","content":"a"}})]
        )
        .is_none());
    }

    #[test]
    fn grok_requires_a_completed_acp_turn_for_the_bound_conversation() {
        let row = |id: &str, kind: &str| {
            json!({"method":"session/update","params":{
            "sessionId":id,"update":{"sessionUpdate":kind,"stop_reason":"end_turn","content":{"type":"text","text":"a"}}}})
        };
        let msg = row("s", "agent_message_chunk");
        let end = row("s", "turn_completed");
        assert_eq!(
            read("grok", &[msg.clone(), end.clone()]).as_deref(),
            Some("a")
        );
        assert!(read("grok", &[msg.clone(), row("other", "turn_completed")]).is_none());
        let user = row("s", "user_message_chunk");
        assert!(read("grok", &[msg.clone(), end.clone(), user.clone()]).is_none());
        assert!(read("grok", &[msg.clone(), end.clone(), end.clone()]).is_none());
        assert!(read("grok", &[msg, end.clone(), user, end]).is_none());
    }
}
