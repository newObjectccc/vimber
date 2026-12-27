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

pub mod permission;

fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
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
    match security_framework::passwords::get_generic_password(&service(_core), "paired-devices") {
        Ok(v) => Ok(Some(String::from_utf8(v).map_err(|_| "配对记录不可读")?)),
        Err(e) if e.code() == -25300 => Ok(None),
        Err(_) => Err("无法读取配对信息，请解锁 Mac 钥匙串后重试".into()),
    }
}

#[tauri::command(async)]
pub fn pocket_save(app: State<'_, App>, value: String) -> Result<(), String> {
    if value.len() > 65536 {
        return Err("配对记录过大，请先移除不用的设备".into());
    }
    let _core = app.core()?;
    #[cfg(feature = "e2e")]
    {
        *TEST_STORE.lock().unwrap() = Some(value);
        Ok(())
    }
    #[cfg(not(feature = "e2e"))]
    security_framework::passwords::set_generic_password(
        &service(_core),
        "paired-devices",
        value.as_bytes(),
    )
    .map_err(|_| "钥匙串写入失败，请先解锁 Mac 钥匙串".into())
}

pub(super) fn binding(core: &Core, item: &Item) -> Result<Run, String> {
    let run = Run::load(&core.status_dir(), &item.id)?.ok_or("请先在 Mac 上接回原会话")?;
    if !run.agrees(item)
        || item.sid.is_none()
        || item.sid != run.sid
        || item.started_at != run.started_at
    {
        return Err("会话已变化，请重新打开".into());
    }
    Ok(run)
}

pub(super) fn source(core: &Core, item: &Item) -> Result<(File, String), String> {
    let run = binding(core, item)?;
    let id = item.sid.as_deref().ok_or("会话尚未启动")?;
    let root = history::root(&item.agent).ok_or("不支持此 Agent")?;
    let path = history::locate(&root, &item.agent, id, Path::new(&item.cwd))
        .map_err(|_| "找不到唯一匹配的对话记录，请在 Mac 上核对")?;
    let file = File::open(&path).map_err(|_| "无法读取对话记录")?;
    let meta = file.metadata().map_err(|_| "无法读取对话记录")?;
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
    messages: Vec<serde_json::Value>,
    partial: bool,
}

fn messages(file: File, agent: &str, sid: &str, revision: String) -> Result<Messages, String> {
    let (data, mut partial) = reader::read_tail(file).ok_or("对话暂时不可用")?;
    let mut remaining = 180 * 1024;
    let mut messages = vec![];
    let first = if partial {
        data.iter()
            .position(|&b| b == b'\n')
            .map_or(data.len(), |i| i + 1)
    } else {
        0
    };
    for line in data[first..].rsplit(|&b| b == b'\n') {
        let Ok(v) = serde_json::from_slice(line) else {
            continue;
        };
        let Some((user, mut body)) = reader::bound_message(agent, sid, &v) else {
            continue;
        };
        let size = body.len();
        // A single very long answer should not hide all prior turns.
        if size > 32000 {
            let tail = body.ceil_char_boundary(size - 24000);
            body.replace_range(
                body.floor_char_boundary(6000)..tail,
                "\n… 中间内容已折叠，请在 Mac 查看全文 …\n",
            );
            partial = true;
        }
        let time = if agent == "grok" {
            crate::grok::timestamp_ms(&v).map(serde_json::Value::from)
        } else {
            v.get("timestamp").and_then(|v| v.as_str()).filter(|t| t.len() <= 48).map(serde_json::Value::from)
        };
        let message = serde_json::json!({ "user": user, "text": body, "time": time });
        let len = serde_json::to_vec(&message)
            .map_err(|_| "对话格式不支持")?
            .len();
        if messages.len() >= 80 || len > remaining {
            partial = true;
            break;
        }
        remaining -= len;
        messages.push(message);
    }
    messages.reverse();
    Ok(Messages {
        revision,
        messages,
        partial,
    })
}

#[tauri::command(async)]
pub fn pocket_history(
    app: State<'_, App>,
    item: Item,
    known: Option<String>,
) -> Result<Option<Messages>, String> {
    let core = app.core()?;
    let (file, version) = source(core, &item)?;
    if known.as_ref() == Some(&version) {
        return Ok(None);
    }
    let result = messages(file, &item.agent, item.sid.as_deref().unwrap_or_default(), version)?;
    binding(core, &item)?;
    Ok(Some(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn grok_mobile_time_uses_milliseconds_and_the_bound_session() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let row = |sid: &str| serde_json::json!({
            "timestamp_us": 1798338276748513_u64, "method":"session/update",
            "params":{"sessionId":sid, "update":{"sessionUpdate":"agent_message_chunk",
                "content":{"type":"text","text":"visible"}}}
        });
        fs::write(&path, format!("{}\n{}\n", row("current"), row("other"))).unwrap();
        let out = messages(File::open(&path).unwrap(), "grok", "current", "v".into()).unwrap();
        fs::remove_file(path).unwrap();
        assert_eq!(out.messages, vec![serde_json::json!({
            "time":1798338276748_u64, "user":false, "text":"visible"
        })]);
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
        let out = messages(File::open(&path).unwrap(), "pi", "", "v".into()).unwrap();
        fs::remove_file(path).unwrap();
        assert!(out.partial);
        assert_eq!(out.messages.len(), 80);
        assert_eq!(out.messages.last().unwrap()["text"], "hello");
        assert!(!serde_json::to_string(&out).unwrap().contains("private"));
    }
}
