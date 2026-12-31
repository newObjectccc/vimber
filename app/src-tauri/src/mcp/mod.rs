//! The desktop owns access grants. Only authenticated MCP messages go to
//! the live webview, never command names for the Tauri dispatcher.
mod broker;
mod hosts;
pub(crate) mod documents;
pub mod stdio;

use crate::App;
use broker::{Broker, Grants, Profile};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::time::Duration;
use tauri::{ipc::Channel, State};

pub(crate) use broker::Handle;
const TIMEOUT: Duration = Duration::from_secs(15);
const MAX_REQUEST: usize = 256 * 1024;
const MAX_RESPONSE: usize = 4 * 1024 * 1024;
const MAX_JOURNAL: usize = 2 * 1024 * 1024;
const MAX_RECEIPTS: usize = 200;

fn read_frame(reader: &mut impl BufRead, limit: usize) -> io::Result<Option<Value>> {
    let mut bytes = Vec::new();
    let mut oversized = false;
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            if bytes.is_empty() && !oversized {
                return Ok(None);
            }
            break;
        }
        let newline = buf.iter().position(|&x| x == b'\n');
        let n = newline.unwrap_or(buf.len());
        if bytes.len() + n > limit {
            oversized = true;
        }
        if !oversized {
            bytes.extend_from_slice(&buf[..n]);
        }
        reader.consume(n + usize::from(newline.is_some()));
        if newline.is_some() {
            break;
        }
    }
    if oversized {
        return Err(io::ErrorKind::InvalidData.into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| io::ErrorKind::InvalidData.into())
}

fn write_frame(writer: &mut impl Write, data: &Value) -> io::Result<()> {
    serde_json::to_writer(&mut *writer, data)?;
    writer.write_all(b"\n")?;
    writer.flush()
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Control {
    Create {
        name: String,
        role: String,
        projects: Vec<String>,
        session: Option<String>,
        history: bool,
        #[serde(default)]
        workstation: Option<broker::StationScope>,
    },
    Connect {
        id: String,
        changes: std::collections::BTreeMap<String,bool>,
    },
    Revoke {
        id: String,
    },
    Pause {
        paused: bool,
    },
}

#[tauri::command(async)]
pub(crate) fn mcp_open(app: State<'_, App>, requests: Channel<Value>) -> Result<Value, String> {
    let home = &app.core()?.home;
    let mut handle = app.mcp.lock().map_err(|e| e.to_string())?;
    let mut broker = match handle.take() {
        Some(existing) => existing,
        None => Broker::new(home, requests.clone())?,
    };
    broker.attach(requests)?;
    let result = broker.settings();
    *handle = Some(broker);
    Ok(result)
}

#[tauri::command(async)]
pub(crate) fn mcp_control(app: State<'_, App>, change: Control) -> Result<Value, String> {
    let mut handle = app.mcp.lock().map_err(|e| e.to_string())?;
    let broker = handle.as_mut().ok_or(crate::language::text("MCP isn’t connected to the desktop yet", "MCP 尚未连接桌面"))?;
    let mut grants: Grants = broker.grants()?;
    let mut secret = None;
    let mut revoked = None;
    match change {
        Control::Pause { paused } => grants.paused = paused,
        Control::Connect { id, changes } => {
            let hosts = hosts::Hosts::local(&app.core()?.home)?;
            let outcome = hosts.change(broker, &id, changes)?;
            let mut settings = broker.settings();
            settings["result"] = outcome;
            return Ok(settings);
        }
        Control::Revoke { id } => {
            if let Some(i) = grants.profiles.iter().position(|p| p.id == id) {
                revoked = Some(grants.profiles.remove(i));
            }
        }
        Control::Create {
            name,
            role,
            projects,
            session,
            history,
            workstation,
        } => {
            if grants.profiles.len() >= 32 {
                return Err(crate::language::text("Maximum of 32 clients. Revoke unused grants first.", "最多 32 个客户端，先撤销不用的授权").into());
            }
            if let Some(scope) = &workstation {
                if role == "session"
                    || projects.len() != 1
                    || scope.account.is_empty()
                    || scope.account.chars().count() > 512
                    || ((scope.source.is_none() || !scope.team.is_empty()) && scope.team.trim().is_empty())
                    || scope.team.chars().count() > 100
                    || scope.team.chars().any(char::is_control)
                    || scope.account.chars().any(char::is_control)
                {
                    return Err(crate::language::text("Choose one project and a valid Work Station source", "请选择单个项目和有效的工作台来源").into());
                }
                let core = app.core()?;
                crate::station::adapters::access(
                    core, scope.source.as_deref(), scope.revision.as_deref(), &scope.account,
                )?;
            }
            let (mut profile, key) = Profile::issue(name, role, projects, session, history)?;
            profile.workstation = workstation;
            secret = Some(json!({"id":profile.id,"key":key}));
            grants.profiles.push(profile);
        }
    }
    broker.update(grants)?;
    let mut result = broker.settings();
    result["issued"] = json!(secret);
    if let Some(profile) = revoked.filter(|p| !p.connections.is_empty()) {
        let hosts = hosts::Hosts::local(&app.core()?.home);
        let retained: Vec<_> = profile.connections.keys().filter(|id|
            !hosts.as_ref().is_ok_and(|h| h.cleanup(&profile,id).is_ok())
        ).collect();
        if !retained.is_empty() { result["result"] = json!({"retained":retained}); }
    }
    Ok(result)
}

// Separate bounded journal, with no proposal bodies or client keys. A crash
// while applying an external action must never look like permission to retry it.
fn read_receipts(path: &std::path::Path) -> io::Result<Value> {
    let file = match std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(json!([])),
        Err(e) => return Err(e),
    };
    if !file.metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut bytes = Vec::new();
    file.take((MAX_JOURNAL + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() > MAX_JOURNAL {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let data: Value = serde_json::from_slice(&bytes)?;
    if !data
        .as_array()
        .is_some_and(|list| list.len() <= MAX_RECEIPTS)
    {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(data)
}

#[tauri::command(async)]
pub(crate) fn mcp_receipts(app: State<'_, App>, records: Option<Value>) -> Result<Value, String> {
    let home = &app.core()?.home;
    let file = "mcp-receipts.json";
    let bad = crate::language::text("MCP receipt unavailable. Check mcp-receipts.json and delivery history before retrying.", "MCP 回执不可用，请检查 mcp-receipts.json，核对交付记录后再重试");
    if let Some(data) = records {
        if !data.as_array().is_some_and(|a| a.len() <= MAX_RECEIPTS)
            || serde_json::to_vec(&data).map_err(|_| bad)?.len() > MAX_JOURNAL
        {
            return Err(bad.into());
        }
        crate::store::save_json(home, file, &data)?;
        return Ok(Value::Null);
    }
    read_receipts(&home.join(file)).map_err(|_| bad.into())
}

#[tauri::command]
pub(crate) fn mcp_reply(app: State<'_, App>, id: String, reply: Value) {
    if let Ok(Some(broker)) = app.mcp.lock().as_deref() {
        broker.reply(&id, reply);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn receipts_require_a_bounded_regular_file_and_preserve_invalid_data() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("journal");
        assert_eq!(read_receipts(&path).unwrap(), json!([]));
        crate::store::save_json(&dir, "journal", &json!([{"status":"applying"}])).unwrap();
        assert_eq!(read_receipts(&path).unwrap()[0]["status"], "applying");
        let link = dir.join("other");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert!(read_receipts(&link).is_err());
        for bad in [
            vec![b' '; MAX_JOURNAL + 1],
            b"{}".to_vec(),
            serde_json::to_vec(&vec![1; MAX_RECEIPTS + 1]).unwrap(),
        ] {
            std::fs::write(&path, &bad).unwrap();
            assert!(read_receipts(&path).is_err());
            assert_eq!(std::fs::read(&path).unwrap(), bad);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn framing_is_bounded_and_recovers_from_invalid_lines() {
        let mut bytes = b"oversized\nbad\n{}\r\n".as_slice();
        assert!(read_frame(&mut bytes, 4).is_err());
        assert!(read_frame(&mut bytes, 4).is_err());
        assert_eq!(read_frame(&mut bytes, 4).unwrap(), Some(json!({})));
        assert!(read_frame(&mut bytes, 4).unwrap().is_none());
    }
}
