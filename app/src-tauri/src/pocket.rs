//! The phone addresses a card, never a filesystem path, pane or keystroke.
//! Device scopes and card lookups are resolved on the Mac by mobile/host.js.
//! Validate the persistent launch binding and the actual log a second time.
use crate::{history, poll::Item, reader, run::Run, App, Core};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use tauri::State;

pub mod apks;
mod codex_updates;
pub mod folders;
pub mod pages;
pub mod permission;
pub mod uploads;

pub(crate) fn digest(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(not(feature = "e2e"))]
fn service(core: &Core) -> String {
    let hash = digest(core.home.as_os_str().as_encoded_bytes());
    format!("dev.peterpeng.vimcanvas.mobile.{hash}")
}

#[cfg(feature = "e2e")]
static TEST_STORE: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

#[tauri::command(async)]
pub fn pocket_load(app: State<'_, App>) -> Result<Option<String>, String> {
    let _core = app.core()?;
    #[cfg(feature = "e2e")]
    return Ok(TEST_STORE.lock().unwrap().clone());
    #[cfg(not(feature = "e2e"))]
    match crate::credentials::read(&service(_core), "paired-devices") {
        Ok(v) => Ok(Some(String::from_utf8(v).map_err(|_| crate::language::text("Unreadable pairing record", "配对记录不可读"))?)),
        Err(crate::credentials::Error::Missing) => Ok(None),
        #[cfg(target_os = "linux")]
        Err(_) => Err(crate::credentials::locked().into()),
        #[cfg(target_os = "macos")]
        Err(_) => Err(crate::language::text("Can’t read pairing details. Unlock Mac Keychain and retry.", "无法读取配对信息，请解锁 Mac 钥匙串后重试").into()),
    }
}

#[tauri::command(async)]
pub fn pocket_save(app: State<'_, App>, value: String) -> Result<(), String> {
    if value.len() > 65536 {
        return Err(crate::language::text("Pairing record too large. Remove unused devices first.", "配对记录过大，请先移除不用的设备").into());
    }
    let _core = app.core()?;
    #[cfg(feature = "e2e")]
    {
        *TEST_STORE.lock().unwrap() = Some(value);
        Ok(())
    }
    #[cfg(not(feature = "e2e"))]
    crate::credentials::write(
        &service(_core),
        "paired-devices",
        value.as_bytes(),
    )
    .map_err(|_| {
        #[cfg(target_os = "linux")]
        return crate::credentials::locked().into();
        #[cfg(target_os = "macos")]
        crate::language::text("Couldn’t write to Keychain. Unlock Mac Keychain first.", "钥匙串写入失败，请先解锁 Mac 钥匙串").into()
    })
}

pub(super) fn binding(core: &Core, item: &Item) -> Result<Run, String> {
    let run = Run::load(&core.status_dir(), &item.id)?.ok_or(crate::language::text("Reconnect to the original session on your Mac first", "请先在 Mac 上接回原会话"))?;
    if !run.agrees(item)
        || item.sid.is_none()
        || item.sid != run.sid
        || item.started_at != run.started_at
    {
        return Err(crate::language::text("Session changed. Reopen it.", "会话已变化，请重新打开").into());
    }
    Ok(run)
}

pub(super) fn source(core: &Core, item: &Item) -> Result<(File, String), String> {
    let run = binding(core, item)?;
    let id = item.sid.as_deref().ok_or(crate::language::text("Session hasn’t started yet", "会话尚未启动"))?;
    let root = history::root(&item.agent).ok_or(crate::language::text("Unsupported agent", "不支持此 Agent"))?;
    let path = history::locate(&root, &item.agent, id, Path::new(&item.cwd))
        .map_err(|_| crate::language::text("No unique matching conversation. Check on your Mac.", "找不到唯一匹配的对话记录，请在 Mac 上核对"))?;
    let file = File::open(&path).map_err(|_| crate::language::text("Can’t read conversation history", "无法读取对话记录"))?;
    let meta = file.metadata().map_err(|_| crate::language::text("Can’t read conversation history", "无法读取对话记录"))?;
    let tag = format!(
        "{}|{}|{}|{}|{}|{}",
        run.key,
        meta.dev(),
        meta.ino(),
        meta.len(),
        meta.mtime(),
        meta.mtime_nsec()
    );
    Ok((file, digest(tag.as_bytes())))
}

#[derive(Serialize)]
pub struct Messages {
    revision: String,
    // Index in the visible history, never a stream delta or a progress update.
    #[serde(rename = "lastReply")]
    last_reply: Option<usize>,
    // Unlike revision this survives assistant deltas, but not another user
    // message (even an identical prompt), a new log or a changed session.
    turn: Option<String>,
    messages: Vec<serde_json::Value>,
    partial: bool,
    #[serde(skip)]
    packages: apks::Catalog,
    #[serde(skip)]
    pictures: pages::pictures::Catalog,
}

fn messages(
    file: File,
    agent: &str,
    sid: &str,
    revision: String,
    home: &Path,
    apk_root: Option<&Path>,
) -> Result<Messages, String> {
    let meta = file.metadata().map_err(|_| crate::language::text("Can’t read conversation history", "无法读取对话记录"))?;
    let (data, mut partial) = reader::read_tail(file).ok_or(crate::language::text("Conversation temporarily unavailable", "对话暂时不可用"))?;
    let mut remaining = 180 * 1024;
    let mut messages = vec![];
    let mut last_reply = None;
    let mut packages = apks::Catalog::default();
    let mut updates = codex_updates::Updates::default();
    let mut page_budget = 32;
    let mut picture_budget = 32;
    let mut video_budget = 32;
    let mut pictures = pages::pictures::Catalog::default();
    let first = if partial {
        data.iter()
            .position(|&b| b == b'\n')
            .map_or(data.len(), |i| i + 1)
    } else {
        0
    };
    let mut turn = None;
    let mut end = meta.len().max(data.len() as u64);
    for line in data[first..].rsplit(|&b| b == b'\n') {
        let pos = end.saturating_sub(line.len() as u64);
        end = pos.saturating_sub(1);
        let Ok(v) = serde_json::from_slice(line) else {
            continue;
        };
        let mut standalone = vec![];
        let (user, mut body, is_update) = match reader::bound_message(agent, sid, &v) {
            Some((user, body)) => (user, body, false),
            None => {
                standalone = pictures.standalone(agent, sid, &v, pos);
                if !standalone.is_empty() {
                    (true, String::new(), false)
                } else if agent == "codex" {
                    let Some(body) = updates.take(&v) else { continue };
                    (false, body, true)
                } else {
                    continue;
                }
            }
        };
        let is_answer = (user && agent == "codex").then(|| crate::delivery::questions::display_reply(&body)).flatten();
        if let Some(answer) = is_answer {
            body = answer;
        } else if user && turn.is_none() {
            let stamp = format!("{agent}|{sid}|{}|{}|{pos}|{}", meta.dev(), meta.ino(), digest(line));
            turn = Some(digest(stamp.as_bytes()));
        }
        if messages.len() >= 80 || remaining == 0 {
            partial = true;
            if turn.is_some() { break; }
            continue;
        }
        let size = body.len();
        // A single very long answer should not hide all prior turns.
        if size > 32000 {
            let tail = body.ceil_char_boundary(size - 24000);
            body.replace_range(
                body.floor_char_boundary(6000)..tail,
                crate::language::text("\n… Middle section collapsed. See the full text on your Mac. …\n", "\n… 中间内容已折叠，请在 Mac 查看全文 …\n"),
            );
            partial = true;
        }
        let time = if agent == "grok" {
            crate::grok::timestamp_ms(&v).map(serde_json::Value::from)
        } else {
            v.get("timestamp")
                .and_then(|v| v.as_str())
                .filter(|t| t.len() <= 48)
                .map(serde_json::Value::from)
        };
        let attachments = user.then(|| uploads::display(home, &body, &mut pictures)).flatten();
        let mut message = serde_json::json!({ "user": user, "text": body, "time": time });
        if !standalone.is_empty() {
            message["attachments"] = standalone.into();
        } else if let Some((text, files)) = attachments {
            message["text"] = text.into();
            message["attachments"] = files.into();
        } else if user {
            let files = pictures.embedded(agent, &v, pos);
            if agent == "codex" {
                let (clean, missing) = pages::pictures::codex_prompt(&body, files.len());
                if missing {
                    message["imageUnavailable"] = true.into();
                }
                if clean.len() != body.len() {
                    message["text"] = clean.into();
                }
            }
            if !files.is_empty() {
                message["attachments"] = files.into();
            }
        }
        let final_reply = !user && !is_update && reader::final_answer(agent, &v);
        if final_reply {
            if let Some(root) = apk_root {
                let offers = packages.offers(root, &body);
                if !offers.is_empty() {
                    message["apks"] = offers.into();
                }
            }
            // Only label links already present in the visible text. No disk
            // lookup or indication of file existence until an authorized tap.
            let (images, videos) = pages::media::offers(&body, &mut picture_budget, &mut video_budget);
            if !videos.is_empty() {
                message["videos"] = videos.into();
            }
            if !images.is_empty() {
                message["pictures"] = images.into();
            }
            let pages = pages::offers(&body, &mut page_budget);
            if !pages.is_empty() {
                message["pages"] = pages.into();
            }
        }
        let len = serde_json::to_vec(&message)
            .map_err(|_| crate::language::text("Unsupported conversation format", "对话格式不支持"))?
            .len();
        if len > remaining {
            partial = true;
            if turn.is_some() { break; }
            remaining = 0;
            continue;
        }
        remaining -= len;
        if final_reply && last_reply.is_none() {
            last_reply = Some(messages.len());
        }
        messages.push(message);
    }
    messages.reverse();
    Ok(Messages {
        revision,
        last_reply: last_reply.map(|index| messages.len() - 1 - index),
        turn,
        messages,
        partial,
        packages,
        pictures,
    })
}

/// Re-resolve the exact turn inside the lifecycle lock before acting. The
/// visible text stays on the Mac and can only identify a restored prompt.
pub(super) fn current_turn(core: &Core, item: &Item, turn: &str) -> Result<(String, Option<String>), String> {
    let (file, revision) = source(core, item)?;
    let data = messages(file, &item.agent, item.sid.as_deref().unwrap_or(""), revision, &core.home, None)?;
    if data.turn.as_deref() != Some(turn) {
        return Err(crate::language::text("The turn changed. Review the latest messages.", "本轮已变化，请查看最新消息").into());
    }
    let prompt = data.messages.iter().rev().find(|m| m["user"] == true)
        .filter(|m| m["attachments"].is_null()).and_then(|m| m["text"].as_str()).map(str::to_owned);
    Ok((data.revision, prompt))
}

#[tauri::command(async)]
pub fn pocket_stop(app: State<'_, App>, item: Item) -> Result<(), String> {
    use crate::tmux::PaneState;
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    if !history::valid_card(&item.id) || item.sid.is_none() {
        return Err(crate::language::text("Can’t verify card identity", "无法核实卡片身份").into());
    }
    let name = format!("vc-{}", item.id);
    for tool in ["nvim", "yazi"] {
        if core.tmux.state(&format!("{name}-{tool}"))? == PaneState::Live {
            return Err(crate::tr_format!("Close {tool} on this card on your Mac first", "请先在 Mac 退出这张卡片的 {tool}"));
        }
    }
    match core.tmux.state(&name)? {
        PaneState::Missing => return Ok(()),
        PaneState::Live => {
            let run = binding(core, &item)?;
            let target = format!("={name}");
            let env = core
                .tmux
                .run(&["show-environment", "-t", &target, "VC_SESSION"])?;
            let attached = core.tmux.run(&[
                "display-message",
                "-p",
                "-t",
                &format!("{target}:"),
                "#{session_attached}",
            ])?;
            if env.trim() != format!("VC_SESSION={}", run.key) || attached.trim() != "0" {
                return Err(crate::language::text("Session in use on your Mac or session changed", "Mac 正在使用此会话，或会话已变化").into());
            }
        }
        PaneState::Dead => {}
    }
    core.tmux.kill(&name)
}

// Pi's extension publishes only visible text, never tool or thinking blocks.
// A short lease stops writes even if the Mac app quits during a turn.
fn pi_frame(dir: &Path, run: &Run) -> Option<String> {
    use std::fs::{self, OpenOptions};
    use std::io::Read;
    use std::os::unix::fs::OpenOptionsExt;
    let watch = dir.join(format!("{}.watch", run.key));
    let recent = |path: &Path, ms| {
        fs::symlink_metadata(path).ok().is_some_and(|m| {
            m.is_file()
                && m.modified()
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age.as_millis() < ms)
        })
    };
    if !recent(&watch, 1500) {
        let _ = fs::remove_file(&watch);
        OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(watch)
            .ok()?;
    }
    let frame = dir.join(format!("{}.frame", run.key));
    if !recent(&frame, 5000) {
        return None;
    }
    let data: serde_json::Value =
        serde_json::from_reader(File::open(frame).ok()?.take(96 * 1024)).ok()?;
    let text = data["text"].as_str()?;
    if data["sid"].as_str()? != run.sid.as_deref()? || text.is_empty() {
        return None;
    }
    Some(text.to_owned())
}

#[tauri::command(async)]
pub fn pocket_frame(app: State<'_, App>, item: Item) -> Result<serde_json::Value, String> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    let run = binding(core, &item)?;
    let session = format!("=vc-{}", item.id);
    let pane = format!("{session}:");
    // This snapshot stays inside the Mac. Check the process binding in the
    // very same tmux request as the bounded capture, before parsing any row.
    let captured = core.tmux.run(&[
        "show-environment",
        "-t",
        &session,
        "VC_SESSION",
        ";",
        "capture-pane",
        "-e",
        "-p",
        "-S",
        "-64",
        "-t",
        &pane,
    ])?;
    let prefix = format!("VC_SESSION={}\n", run.key);
    let screen = captured.strip_prefix(&prefix).ok_or(crate::language::text("Session changed", "会话已变化"))?;
    if item.agent == "pi" {
        if let Some(text) = pi_frame(&core.status_dir(), &run) {
            return Ok(serde_json::json!({ "text": text }));
        }
    }
    if screen.len() > 192 * 1024 {
        return Ok(serde_json::Value::Null);
    }
    Ok(screen.into())
}

#[tauri::command(async)]
pub fn pocket_history(
    app: State<'_, App>,
    item: Item,
    known: Option<String>,
    download: Option<bool>,
) -> Result<Option<Messages>, String> {
    let core = app.core()?;
    let (file, version) = source(core, &item)?;
    if known.as_ref() == Some(&version) {
        return Ok(None);
    }
    let sid = item.sid.as_deref().ok_or(crate::language::text("Session hasn’t started yet", "会话尚未启动"))?;
    let root = (download == Some(true)).then(|| Path::new(&item.cwd));
    let result = messages(file, &item.agent, sid, version, &core.home, root)?;
    binding(core, &item)?;
    Ok(Some(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn pocket_marks_only_the_last_visible_final_reply_not_a_followup_or_progress() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let read = |data: &str| {
            fs::write(&path, data).unwrap();
            messages(File::open(&path).unwrap(), "pi", "one", "rev".into(), path.parent().unwrap(), None).unwrap()
        };
        let user = r#"{"type":"message","message":{"role":"user","content":"Next"}}"#;
        let reply = r#"{"type":"message","message":{"role":"assistant","content":"Ready"}}"#;
        let progress = r#"{"type":"message","message":{"role":"assistant","phase":"commentary","content":"Working"}}"#;
        assert_eq!(read(&format!("{user}\n{progress}\n")).last_reply, None);
        let history = read(&format!("{user}\n{reply}\n{user}\n{reply}\n{user}\n{progress}\n"));
        assert_eq!(history.last_reply, Some(3));
        assert_eq!(history.messages[3]["text"], "Ready");
        assert_eq!(serde_json::to_value(history).unwrap()["lastReply"], 3);
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn grok_mobile_time_uses_milliseconds_and_the_bound_session() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let row = |sid: &str| {
            serde_json::json!({
                "timestamp_us": 1798338276748513_u64, "method":"session/update",
                "params":{"sessionId":sid, "update":{"sessionUpdate":"agent_message_chunk",
                    "content":{"type":"text","text":"visible"}}}
            })
        };
        fs::write(&path, format!("{}\n{}\n", row("current"), row("other"))).unwrap();
        let out = messages(
            File::open(&path).unwrap(),
            "grok",
            "current",
            "v".into(),
            path.parent().unwrap(),
            None,
        )
        .unwrap();
        fs::remove_file(path).unwrap();
        assert_eq!(
            out.messages,
            vec![serde_json::json!({
                "time":1798338276748_u64, "user":false, "text":"visible"
            })]
        );
    }

    #[test]
    fn a_turn_survives_assistant_deltas_but_not_the_same_prompt_submitted_again() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let turn = || messages(File::open(&path).unwrap(), "pi", "one", "rev".into(), path.parent().unwrap(), None).unwrap().turn;
        let user = r#"{"type":"message","message":{"role":"user","content":"Hello"}}"#;
        let delta = r#"{"type":"message","message":{"role":"assistant","content":"A"}}"#;
        fs::write(&path, format!("{delta}\n")).unwrap();
        assert_eq!(turn(), None);
        fs::write(&path, format!("{user}\n")).unwrap();
        let first = turn();
        assert!(first.is_some());
        let full = format!("{user}\n{}", format!("{delta}\n").repeat(90));
        fs::write(&path, &full).unwrap();
        assert_eq!(turn(), first);
        fs::write(&path, format!("{full}{user}\n")).unwrap();
        assert_ne!(turn(), first);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn only_visible_messages_are_sent_and_payload_is_bounded() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut text = String::new();
        for i in 0..100 {
            text.push_str(&format!(
                r#"{{"type":"message","message":{{"role":"user","content":"row {i}"}}}}"#
            ));
            text.push('\n');
        }
        text.push_str(r#"{"type":"message","message":{"role":"assistant","content":[{"type":"thinking","text":"private"},{"type":"text","text":"hello"}]}}"#);
        text.push('\n');
        text.push_str(r#"{"type":"message","message":{"role":"toolResult","content":"private"}}"#);
        fs::write(&path, text).unwrap();
        let out = messages(
            File::open(&path).unwrap(),
            "pi",
            "",
            "v".into(),
            path.parent().unwrap(),
            None,
        )
        .unwrap();
        fs::remove_file(path).unwrap();
        assert!(out.partial);
        assert_eq!(out.messages.len(), 80);
        assert_eq!(out.messages.last().unwrap()["text"], "hello");
        assert!(!serde_json::to_string(&out).unwrap().contains("private"));
    }
}
