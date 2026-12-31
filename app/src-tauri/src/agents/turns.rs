//! Turn evidence for terminal integrations. A marker belongs to one launch,
//! never authorizes input and never grants the ability to resume a session.
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{history, poll::Snapshot, run::Run};

#[derive(Serialize, Deserialize)]
struct Marker {
    event: String,
    // Only for pairing prompt and stop hooks. Never use these as a card's sid.
    session: Option<String>,
    prompt: Option<String>,
}

fn read(path: &Path) -> Option<(Marker, u64)> {
    let file = File::open(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > 1024 {
        return None;
    }
    let at = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some((
        serde_json::from_reader(file.take(1024)).ok()?,
        at.as_millis() as u64,
    ))
}

pub(crate) fn observe(dir: &Path, run: &Run, snap: &mut Snapshot) {
    if !matches!(run.agent.as_str(), "qwen" | "copilot" | "opencode" | "mimo") {
        return;
    }
    let Some((marker, at)) = read(&dir.join(format!("{}.turn", run.key))) else {
        return;
    };
    if at >= run.started_at
        && matches!(
            marker.event.as_str(),
            "Working" | "Stop" | "StopFailure" | "Interrupted" | "UiPrompt" | "PermissionRequest"
        )
    {
        snap.event = Some(marker.event);
        snap.event_at = at;
    }
}

fn record(dir: &Path, run: &Run, action: &str, body: &Value) -> Option<()> {
    if body["agent_id"].is_string() || body["calling_session_id"].is_string() {
        return None;
    }
    let (sid, prompt) = match run.agent.as_str() {
        "qwen" if body["hook_event_name"] == action => {
            (body["session_id"].as_str()?, body["prompt_id"].as_str())
        }
        "copilot" => (body["sessionId"].as_str()?, None),
        _ => return None,
    };
    // Qwen uses a session UUID, a run of '#' characters and a turn number.
    if !history::valid_id(sid)
        || prompt.is_some_and(|id| {
            id.is_empty()
                || id.len() > 128
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'#' | b'-' | b'_'))
        })
    {
        return None;
    }
    let path = dir.join(format!("{}.turn", run.key));
    let event = if action == "UserPromptSubmit" {
        "Working"
    } else {
        let (start, _) = read(&path)?;
        if start.event != "Working"
            || start.session.as_deref() != Some(sid)
            || start.prompt.as_deref() != prompt
        {
            return None;
        }
        match action {
            "StopFailure" => "StopFailure",
            "Stop" if run.agent == "copilot" && body["stopReason"] != "end_turn" => "Interrupted",
            "Stop"
                if run.agent == "qwen"
                    && body["last_assistant_message"]
                        .as_str()
                        .is_none_or(|s| s.trim().is_empty()) =>
            {
                "Interrupted"
            }
            "Stop" => "Stop",
            _ => return None,
        }
    };
    let marker = Marker {
        event: event.into(),
        session: Some(sid.into()),
        prompt: prompt.map(str::to_owned),
    };
    super::install(&path, &serde_json::to_vec(&marker).ok()?, 0o600).ok()
}

// Consume hook input without saving prompts, transcripts or model output.
// Losing a marker must not change whether a linked document gets delivered.
pub(crate) fn emit(action: &str) {
    let mut stream = io::stdin().lock();
    let body = serde_json::from_reader(stream.by_ref().take(2 * 1024 * 1024));
    let _ = io::copy(&mut stream, &mut io::sink());
    drop(stream);
    if let (Ok(body), Ok(id), Ok(key), Some(dir)) = (
        body,
        std::env::var("VC_CARD_ID"),
        std::env::var("VC_SESSION"),
        std::env::var_os("VC_STATUS_DIR"),
    ) {
        let dir = Path::new(&dir);
        if dir.is_absolute() && dir.ends_with("status") {
            if let Ok(Some(run)) = Run::load(dir, &id) {
                if run.key == key {
                    record(dir, &run, action, &body);
                }
            }
        }
    }
    if action == "UserPromptSubmit" {
        crate::consensus::emit(None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use uuid::Uuid;

    fn launch(agent: &str) -> Run {
        Run {
            key: Uuid::new_v4().to_string(),
            sid: None,
            agent: agent.into(),
            cwd: "/tmp".into(),
            started_at: 1,
            code_base: None,
        }
    }

    #[test]
    fn a_stop_must_match_the_running_session_and_prompt_and_cannot_bind_an_id() {
        let run = launch("qwen");
        let dir = std::env::temp_dir().join(&run.key);
        fs::create_dir(&dir).unwrap();
        let sid = Uuid::new_v4().to_string();
        let mut body = json!({"session_id":sid, "hook_event_name":"UserPromptSubmit", "prompt_id":"1", "prompt":"private user text"});
        let status = |r: &Run| {
            let mut snap = Snapshot::default();
            observe(&dir, r, &mut snap);
            assert!(snap.sid.is_none() && snap.prompt.is_none() && snap.hook.is_none());
            snap.event
        };
        let mut invalid = body.clone();
        invalid["prompt_id"] = json!("private text");
        assert!(record(&dir, &run, "UserPromptSubmit", &invalid).is_none());
        record(&dir, &run, "UserPromptSubmit", &body).unwrap();
        assert_eq!(status(&run).as_deref(), Some("Working"));
        body["hook_event_name"] = json!("Stop");
        body["last_assistant_message"] = json!("private model text");
        for (key, value) in [
            ("agent_id", json!("child")),
            ("prompt_id", json!("2")),
            ("session_id", json!(Uuid::new_v4().to_string())),
        ] {
            let mut other = body.clone();
            other[key] = value;
            assert!(record(&dir, &run, "Stop", &other).is_none());
        }
        assert_eq!(status(&run).as_deref(), Some("Working"));
        record(&dir, &run, "Stop", &body).unwrap();
        assert_eq!(status(&run).as_deref(), Some("Stop"));
        assert!(record(&dir, &run, "Stop", &body).is_none());
        assert!(status(&launch("qwen")).is_none());
        let data = fs::read_to_string(dir.join(format!("{}.turn", run.key))).unwrap();
        assert!(!data.contains("private"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn errors_interruptions_and_old_or_unrecognized_markers_are_not_success() {
        let mut run = launch("copilot");
        let dir = std::env::temp_dir().join(&run.key);
        fs::create_dir(&dir).unwrap();
        let path = dir.join(format!("{}.turn", run.key));
        let mut body = json!({"sessionId":Uuid::new_v4().to_string()});
        for (reason, event) in [("cancelled", "Interrupted"), ("end_turn", "Stop")] {
            body["stopReason"] = json!(reason);
            record(&dir, &run, "UserPromptSubmit", &body).unwrap();
            record(&dir, &run, "Stop", &body).unwrap();
            assert_eq!(read(&path).unwrap().0.event, event);
        }
        run.started_at = u64::MAX;
        let mut snap = Snapshot::default();
        observe(&dir, &run, &mut snap);
        assert!(snap.event.is_none());
        run.started_at = 1;
        for bad in ["not json", r#"{"event":"unrecognized"}"#] {
            fs::write(&path, bad).unwrap();
            observe(&dir, &run, &mut snap);
            assert!(snap.event.is_none());
        }
        run.agent = "qwen".into();
        body =
            json!({"session_id":Uuid::new_v4().to_string(), "hook_event_name":"UserPromptSubmit"});
        record(&dir, &run, "UserPromptSubmit", &body).unwrap();
        body["hook_event_name"] = json!("StopFailure");
        record(&dir, &run, "StopFailure", &body).unwrap();
        assert_eq!(read(&path).unwrap().0.event, "StopFailure");
        body["hook_event_name"] = json!("UserPromptSubmit");
        body["prompt_id"] = json!(format!("{}########2", body["session_id"].as_str().unwrap()));
        record(&dir, &run, "UserPromptSubmit", &body).unwrap();
        body["hook_event_name"] = json!("Stop");
        body["last_assistant_message"] = json!("  ");
        record(&dir, &run, "Stop", &body).unwrap();
        assert_eq!(read(&path).unwrap().0.event, "Interrupted");
        fs::remove_dir_all(dir).unwrap();
    }
}
