//! One response on the *same* local Claude PermissionRequest connection.
//! Never use screen text or keyboard input to infer or answer a permission.
use crate::{delivery::{questions::{Answer, Form}, DeliveryError}, poll::Item, App, Core};
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    os::unix::{
        fs::DirBuilderExt,
        net::{UnixListener, UnixStream},
    },
    path::PathBuf,
    time::{Duration, Instant},
};
use tauri::State;

const LIFETIME: Duration = Duration::from_secs(35);

pub struct Broker {
    path: PathBuf,
    link: PathBuf,
    listener: UnixListener,
    requests: Vec<Pending>,
}

struct Pending {
    connection: UnixStream,
    event: Value,
    key: String,
    began: Instant,
    view: Request,
}

#[derive(Serialize, Clone)]
pub struct Request {
    id: String,
    token: String,
    command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    form: Option<Form>,
    remaining: u64,
}

impl Broker {
    fn open(core: &Core) -> std::io::Result<Self> {
        let short = uuid::Uuid::new_v4().simple().to_string();
        let folder = std::env::temp_dir().join(format!("vc-{}", &short[..16]));
        fs::DirBuilder::new().mode(0o700).create(&folder)?;
        let path = folder.join("prompt");
        let listener = UnixListener::bind(&path)?;
        listener.set_nonblocking(true)?;
        let link = core.status_dir().join(".pocket-socket");
        let broker = Self {
            path,
            link,
            listener,
            requests: vec![],
        };
        let tmp = core.status_dir().join(format!(".pocket-{short}"));
        std::os::unix::fs::symlink(&broker.path, &tmp)?;
        fs::rename(tmp, &broker.link)?;
        Ok(broker)
    }
}

impl Drop for Broker {
    fn drop(&mut self) {
        if fs::read_link(&self.link).as_ref().ok() == Some(&self.path) {
            let _ = fs::remove_file(&self.link);
        }
        let _ = fs::remove_file(&self.path);
        if let Some(parent) = self.path.parent() {
            let _ = fs::remove_dir(parent);
        }
    }
}

fn command(event: &Value) -> Option<String> {
    if event["hook_event_name"] != "PermissionRequest"
        || event["tool_name"] != "Bash"
        || !event["agent_id"].is_null()
        || !event["calling_session_id"].is_null()
    {
        return None;
    }
    let input = event["tool_input"].as_object()?;
    if input
        .keys()
        .any(|key| !matches!(key.as_str(), "command" | "description" | "timeout"))
    {
        return None;
    }
    let text = input.get("command")?.as_str()?;
    if text.trim().is_empty() || text.len() > 4096 || text.chars().any(|c| (c.is_control() && c != '\n')
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) {
        return None;
    }
    Some(text.to_owned())
}

impl Pending {
    fn read(mut connection: UnixStream) -> Option<Self> {
        connection
            .set_read_timeout(Some(Duration::from_millis(250)))
            .ok()?;
        connection
            .set_write_timeout(Some(Duration::from_millis(250)))
            .ok()?;
        let mut line = String::new();
        BufReader::new((&mut connection).take(65536))
            .read_line(&mut line)
            .ok()?;
        let mut fields = line.strip_suffix('\n')?.splitn(3, '\t');
        let id = fields.next()?.to_owned();
        let key = fields.next()?.to_owned();
        let event: Value = serde_json::from_str(fields.next()?).ok()?;
        let token = uuid::Uuid::new_v4().to_string();
        let form = Form::claude(&event, token.clone());
        let view = Request {
            id,
            command: if form.is_some() { String::new() } else { command(&event)? },
            form,
            remaining: 0,
            token,
        };
        Some(Self {
            connection,
            event,
            view,
            key,
            began: Instant::now(),
        })
    }

    fn lifetime(&self) -> Duration {
        if self.view.form.is_some() { Duration::from_secs(100) } else { LIFETIME }
    }

    fn current(&self, core: &Core, item: &Item) -> bool {
        if self.began.elapsed() >= self.lifetime()
            || item.agent != "claude"
            || item.id != self.view.id
            || self.event["cwd"].as_str() != Some(&item.cwd)
            || self.event["session_id"].as_str() != item.sid.as_deref()
            || !super::binding(core, item).is_ok_and(|run| run.key == self.key)
        {
            return false;
        }
        let Ok(event) = fs::read_to_string(core.status_dir().join(&self.key)) else {
            return false;
        };
        let recorded = event
            .strip_prefix("PermissionRequest\n")
            .and_then(|s| serde_json::from_str::<Value>(s).ok());
        if recorded.as_ref() != Some(&self.event) {
            return false;
        }
        let target = format!("=vc-{}:", item.id);
        core.tmux
            .run(&[
                "display-message",
                "-p",
                "-t",
                &target,
                "#{session_attached}|#{pane_dead}|#{session_windows}|#{window_panes}",
            ])
            .is_ok_and(|v| v.trim() == "0|0|1|1")
            && core
                .tmux
                .run(&[
                    "show-environment",
                    "-t",
                    &format!("=vc-{}", item.id),
                    "VC_SESSION",
                ])
                .is_ok_and(|v| v.trim() == format!("VC_SESSION={}", self.key))
    }
}

#[tauri::command(async)]
pub fn pocket_requests(app: State<'_, App>, items: Vec<Item>, asking: Option<Vec<Item>>) -> Result<Vec<Request>, String> {
    let core = app.core()?;
    let mut slot = app.approvals.lock().map_err(|e| e.to_string())?;
    let asking = asking.unwrap_or_default();
    if items.is_empty() && asking.is_empty() {
        *slot = None; // immediately return control to Claude on disconnect
        return Ok(vec![]);
    }
    if slot.is_none() {
        *slot = Some(Broker::open(core).map_err(|_| crate::language::text("Can’t enable mobile approval", "无法启用移动审批"))?);
    }
    let broker = slot.as_mut().unwrap();
    for _ in 0..8 {
        let Ok((stream, _)) = broker.listener.accept() else {
            break;
        };
        if let Some(request) = Pending::read(stream) {
            broker.requests.push(request);
        }
    }
    broker
        .requests
        .retain(|req| {
            let allowed = if req.view.form.is_some() { &asking } else { &items };
            allowed.iter().any(|item| req.current(core, item))
        });
    Ok(broker
        .requests
        .iter()
        .map(|req| {
            let mut view = req.view.clone();
            view.remaining = req.lifetime().saturating_sub(req.began.elapsed()).as_secs();
            view
        })
        .collect())
}

#[tauri::command(async)]
pub fn pocket_decide(
    app: State<'_, App>,
    item: Item,
    token: String,
    allow: bool,
) -> Result<(), String> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    let stale = crate::language::text("Request already handled or expired. Check on your Mac.", "请求已处理或已过期，请在 Mac 上核对");
    let mut slot = app.approvals.lock().map_err(|e| e.to_string())?;
    let broker = slot.as_mut().ok_or(stale)?;
    let pos = broker
        .requests
        .iter()
        .position(|p| p.view.form.is_none() && p.view.token == token && p.view.id == item.id)
        .ok_or(stale)?;
    let mut pending = broker.requests.swap_remove(pos);
    if !pending.current(core, &item) {
        return Err(stale.into());
    }
    let response: &[u8] = if allow { b"allow\n" } else { b"deny\n" };
    pending
        .connection
        .write_all(response)
        .map_err(|_| stale.into())
}

// Called under the same lifecycle lock as pocket_decide. A question token
// cannot authorize a command, even when a device has both capabilities.
pub(crate) fn answer(app: &App, core: &Core, item: &Item, token: &str, answers: &[Answer]) -> Result<(), DeliveryError> {
    let stale = crate::language::text("Question expired or handled. Check your Mac.", "问题已过期或已处理，请在 Mac 上核对。");
    let mut slot = app.approvals.lock().map_err(|e| e.to_string())?;
    let broker = slot.as_mut().ok_or(stale)?;
    let pos = broker.requests.iter().position(|p| p.view.token == token && p.view.id == item.id && p.view.form.is_some()).ok_or(stale)?;
    let pending = &broker.requests[pos];
    let result = pending.view.form.as_ref().ok_or(stale)?.claude_reply(&pending.event, answers)?;
    let mut pending = broker.requests.swap_remove(pos);
    if !pending.current(core, item) { return Err(stale.into()); }
    pending.connection.write_all(result.as_bytes()).map_err(|_| DeliveryError { message: stale.into(), uncertain: true })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn only_unambiguous_one_time_requests() {
        let event = json!({"hook_event_name":"PermissionRequest", "tool_name":"Bash", "tool_input":{"command":"npm test"}});
        assert_eq!(command(&event).as_deref(), Some("npm test"));
        for delta in [
            json!({"tool_name":"AskUserQuestion"}),
            json!({"agent_id":"child"}),
            json!({"hook_event_name":"PreToolUse"}),
            json!({"tool_input":{"command":"echo ok","dangerouslyDisableSandbox":true}}),
            json!({"tool_input":{"command":"echo \u{202e}hidden"}}),
        ] {
            let mut altered = event.clone();
            altered
                .as_object_mut()
                .unwrap()
                .extend(delta.as_object().unwrap().clone());
            assert!(command(&altered).is_none());
        }
    }
}
