//! One snapshot of every hosted agent: process state, last screen, hook event.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::tmux::Tmux;
use crate::{agents, codex, consensus, grok, history, run::Run, session_log};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub agent: String,
    pub cwd: String,
    pub sid: Option<String>,
    #[serde(default)]
    pub started_at: u64,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub exists: bool,
    pub dead: bool,
    pub exit_code: Option<i32>,
    pub activity: u64,
    pub screen: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memory: Option<crate::resources::Memory>,
    pub event: Option<String>,
    pub hook: Option<Value>,
    pub event_at: u64,
    pub sid: Option<String>,
    pub prompt: Option<String>,
    pub branch: Option<String>,
    pub warning: Option<String>,
    pub context_ready: bool,
    pub receipt: Option<consensus::Receipt>,
    // Notes a CLI reads by itself. False means it only gets a pointer to a long one.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub shared_files: BTreeMap<String, bool>,
}

#[derive(Serialize)]
pub struct Poll {
    pub now: u64,
    pub items: Vec<Snapshot>,
    pub copying: Vec<String>,
    pub notes: Vec<consensus::Preview>,
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

struct Pane {
    dead: bool,
    exit_code: Option<i32>,
    activity: u64,
    pid: u32,
    copying: bool,
    context_version: u8,
}

fn panes(tmux: &Tmux) -> Result<HashMap<String, Pane>, String> {
    let format = "#{session_name}\t#{pane_dead}\t#{pane_dead_status}\t#{window_activity}\t#{pane_pid}\t#{pane_mode}\t#{VC_CONTEXT_VERSION}";
    Ok(tmux
        .if_running(&["list-panes", "-a", "-F", format])?
        .lines()
        .filter_map(|line| {
            let mut f = line.split('\t');
            let name = f.next()?.to_string();
            let pane = Pane {
                dead: f.next()? == "1",
                exit_code: f.next()?.parse().ok(),
                activity: f.next()?.parse::<u64>().ok()? * 1000,
                pid: f.next()?.parse().ok()?,
                copying: f.next() == Some("copy-mode"),
                context_version: f.next().and_then(|v| v.parse().ok()).unwrap_or(0),
            };
            Some((name, pane))
        })
        .collect())
}

fn capture(tmux: &Tmux, names: &[String]) -> HashMap<String, String> {
    if names.is_empty() {
        return HashMap::new();
    }
    let sep = uuid::Uuid::new_v4().to_string();
    let mut args: Vec<String> = vec![];
    for (i, name) in names.iter().enumerate() {
        if i > 0 {
            args.extend([
                ";".into(),
                "display-message".into(),
                "-p".into(),
                sep.clone(),
                ";".into(),
            ]);
        }
        args.extend([
            "capture-pane".into(),
            "-e".into(),
            "-p".into(),
            "-t".into(),
            format!("={name}:"),
        ]);
    }
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    match tmux.run(&refs) {
        Ok(out) => {
            let sep = format!("{sep}\n");
            names
                .iter()
                .cloned()
                .zip(out.split(sep.as_str()).map(str::to_string))
                .collect()
        }
        // A session vanished mid-chain: fall back to one call each.
        _ => names
            .iter()
            .filter_map(|n| {
                Some((
                    n.clone(),
                    tmux.run(&["capture-pane", "-e", "-p", "-t", &format!("={n}:")]).ok()?,
                ))
            })
            .collect(),
    }
}

fn git_branch(cwd: &str) -> Option<String> {
    let mut dir = Some(Path::new(cwd));
    while let Some(d) = dir {
        let git = d.join(".git");
        if git.exists() {
            let gitdir = if git.is_file() {
                let text = fs::read_to_string(&git).ok()?;
                d.join(text.trim().strip_prefix("gitdir: ")?)
            } else {
                git
            };
            let head = fs::read_to_string(gitdir.join("HEAD")).ok()?;
            let head = head.trim();
            return Some(match head.strip_prefix("ref: refs/heads/") {
                Some(branch) => branch.into(),
                None => head.chars().take(7).collect(),
            });
        }
        dir = d.parent();
    }
    None
}

struct Hook {
    name: String,
    body: Value,
    at: SystemTime,
}

fn read_hook(path: &Path) -> Option<Hook> {
    // Read timestamp and contents from the same inode across atomic renames.
    let file = fs::File::open(path).ok()?;
    let at = file.metadata().ok()?.modified().ok()?;
    let mut s = String::new();
    file.take(2 * 1024 * 1024).read_to_string(&mut s).ok()?;
    let (name, body) = if s.starts_with('{') {
        ("UserPromptSubmit", s.as_str()) // pre-upgrade .prompt files
    } else {
        s.split_once('\n')?
    };
    let body: Value = serde_json::from_str(body).ok()?;
    if body.get("calling_session_id").is_some_and(Value::is_string)
        || body.get("agent_id").is_some_and(Value::is_string)
    {
        return None;
    }
    Some(Hook {
        name: name.into(),
        body,
        at,
    })
}

pub(crate) fn hook_state(dir: &Path, key: &str, snap: &mut Snapshot) -> Option<String> {
    let last = read_hook(&dir.join(key));
    let notice = read_hook(&dir.join(format!("{key}.notice"))).filter(|n| {
        let kind = n.body["notification_type"].as_str();
        let idle = kind == Some("idle_prompt");
        let actionable = matches!(kind, Some("permission_prompt" | "elicitation_dialog"))
            || (kind.is_none() && n.body["message"].is_string());
        (idle || actionable)
            && last.as_ref().is_none_or(|h| {
                n.at > h.at
                    && n.body["session_id"] == h.body["session_id"]
                    && !(idle
                        && matches!(
                            h.name.as_str(),
                            "StopFailure" | "Stop" | "Interrupted" | "PermissionRequest"
                        ))
            })
    });
    let first = read_hook(&dir.join(format!("{key}.prompt")));
    let hook = notice.or(last);
    let id = hook
        .as_ref()
        .or(first.as_ref())
        .and_then(|e| e.body["session_id"].as_str())
        .filter(|s| history::valid_id(s))?
        .to_string();
    snap.prompt = first
        .as_ref()
        .filter(|p| p.body["session_id"] == id)
        .and_then(|h| h.body["prompt"].as_str())
        .map(|s| s.chars().take(256).collect());
    if let Some(h) = hook {
        snap.event = Some(h.name);
        snap.event_at =
            h.at.duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or_default();
        // Never forward the full input, transcript or tool payload to the UI.
        let mut fields = serde_json::Map::new();
        for key in [
            "tool_name",
            "notification_type",
            "message",
            "source",
            "error",
            "reason",
            "outcome",
        ] {
            if let Some(s) = h.body[key].as_str() {
                fields.insert(key.into(), Value::String(s.chars().take(256).collect()));
            }
        }
        snap.hook = Some(Value::Object(fields));
    }
    Some(id)
}

#[derive(Default)]
struct Watch {
    pid: u32,
    inspected_at: u64,
    file: Option<(String, PathBuf)>,
    log: session_log::Log,
}

impl Watch {
    fn observe(&mut self, agent: &str, started: u64, snap: &mut Snapshot) -> Option<String> {
        let (sid, path) = self.file.as_ref()?;
        let state = if agent == "grok" {
            // Grok creates the summary on launch and updates.jsonl with the first prompt.
            if !path.exists() && grok::empty(path, sid) {
                snap.event = Some("SessionStart".into());
                return Some(sid.clone());
            }
            self.log.read_grok(path, sid)?
        } else {
            self.log.read_codex(path)?
        };
        // A killed TUI can leave a final task_started without a completion.
        let stale = state.event.as_deref() == Some("task_started") && state.event_at < started;
        snap.event = if stale {
            Some("turn_aborted".into())
        } else {
            state.event.clone()
        };
        snap.event_at = state.event_at;
        snap.prompt = state.prompt.clone();
        snap.hook = match (state.error, state.network_retry) {
            (Some(error), _) => Some(serde_json::json!({"error":error})),
            (_, Some(attempt)) if !stale => Some(serde_json::json!({"networkRetry":attempt})),
            _ => None,
        };
        Some(sid.clone())
    }
}

struct Observation {
    agent: String,
    run: Option<Run>,
    candidate: Option<String>,
    snap: Snapshot,
}

/// Decide ownership across the entire poll before persisting any new ID. This
/// makes the result independent of card order, even after a delayed state save.
fn bind(records: Vec<Observation>, dir: &Path) -> Vec<Snapshot> {
    #[derive(Default)]
    struct Claims {
        known: usize,
        incoming: usize,
    }
    let mut claims = HashMap::<_, Claims>::new();
    for r in &records {
        if let Some(id) = r.snap.sid.as_ref().or(r.candidate.as_ref()) {
            let count = claims.entry((r.agent.clone(), id.clone())).or_default();
            if r.snap.sid.is_some() {
                count.known += 1;
            } else {
                count.incoming += 1;
            }
        }
    }
    records
        .into_iter()
        .map(
            |Observation {
                 agent,
                 mut run,
                 candidate,
                 mut snap,
             }| {
                let Some(id) = candidate else { return snap };
                let conflict = match &snap.sid {
                    Some(saved) => *saved != id || claims[&(agent, id.clone())].known > 1,
                    None => {
                        let count = &claims[&(agent, id.clone())];
                        count.known > 0 || count.incoming > 1
                    }
                };
                if conflict {
                    snap.warning = Some(crate::language::text("Conflicting session ID. Original link kept.", "会话 ID 冲突，已保留原关联").into());
                    snap.event = None;
                    snap.event_at = 0;
                    snap.hook = None;
                    snap.prompt = None;
                    return snap;
                }
                if let Some(r) = run.as_mut().filter(|r| r.sid.is_none()) {
                    r.sid = Some(id.clone());
                    if r.save(dir, &snap.id).is_err() {
                        snap.warning = Some(crate::language::text("Couldn’t save session link", "会话关联写入失败").into());
                    }
                }
                snap.sid = Some(id);
                snap
            },
        )
        .collect()
}

#[derive(Default)]
pub struct Monitor {
    watches: HashMap<String, Watch>,
}

impl Monitor {
    /// Only the log already identified from this pane's open descriptors.
    pub fn bound_log(&self, target: &str, sid: &str) -> Option<PathBuf> {
        let (observed, path) = self.watches.get(target)?.file.as_ref()?;
        (observed == sid).then(|| path.clone())
    }

    pub fn poll(
        &mut self,
        tmux: &Tmux,
        home: &Path,
        items: Vec<Item>,
        notes: Vec<consensus::Note>,
        memory: HashSet<String>,
    ) -> Result<Poll, String> {
        let status_dir = &home.join("status");
        let panes = panes(tmux)?;
        let now = now_ms();
        let mut pids = vec![];
        let mut codex_pids = vec![];
        self.watches
            .retain(|name, w| panes.get(name).is_some_and(|p| !p.dead && p.pid == w.pid));
        let live: Vec<String> = items
            .iter()
            .filter_map(|item| {
                let name = format!("vc-{}", item.id);
                let p = panes.get(&name)?;
                if matches!(item.agent.as_str(), "codex" | "grok") && !p.dead {
                    let w = self.watches.entry(name.clone()).or_insert_with(|| Watch {
                        pid: p.pid,
                        ..Default::default()
                    });
                    let elapsed = now.saturating_sub(w.inspected_at);
                    // Signed-out Grok has no session file. Retry at most once
                    // a second until it does, then use the normal cadence.
                    if elapsed >= 5000 || (w.file.is_none() && (item.agent == "codex" || elapsed >= 1000)) {
                        pids.push(p.pid);
                        if item.agent == "codex" { codex_pids.push(p.pid); }
                    }
                }
                Some(name)
            })
            .collect();
        let mut screens = capture(tmux, &live);
        let files = session_log::open_files(&pids, &codex_pids);
        let records = items
            .into_iter()
            .map(|item| {
                let name = format!("vc-{}", item.id);
                let mut snap = Snapshot {
                    id: item.id.clone(),
                    sid: item.sid.clone(),
                    branch: git_branch(&item.cwd),
                    ..Default::default()
                };
                if let Some(p) = panes.get(&name) {
                    snap.exists = true;
                    snap.dead = p.dead;
                    snap.context_ready = p.context_version == agents::context_version(&item.agent, true);
                    if !notes.is_empty() && history::valid_card(&item.id) {
                        snap.receipt = consensus::receipt(home, &item.id);
                        if agents::reads_files(&item.agent) {
                            snap.shared_files = consensus::shared_files(home, &item.id);
                        }
                    }
                    snap.exit_code = p.exit_code;
                    snap.activity = p.activity;
                    snap.screen = screens.remove(&name).unwrap_or_default();
                }
                let run = match Run::load(status_dir, &item.id) {
                    Ok(r) if r.as_ref().is_none_or(|record| record.agrees(&item)) => r,
                    _ => {
                        snap.warning = Some(crate::language::text("Can’t verify card against original session", "无法核对卡片与原会话").into());
                        return Observation {
                            agent: item.agent,
                            run: None,
                            candidate: None,
                            snap,
                        };
                    }
                };
                if memory.contains(&item.id) {
                    snap.memory = crate::resources::memory(&item.id, |name| {
                        panes.get(name).filter(|p| !p.dead).map(|p| p.pid)
                    });
                }
                if let Some(r) = &run {
                    snap.sid = r.sid.clone().or(snap.sid);
                }
                let started = run.as_ref().map_or(item.started_at, |r| r.started_at);
                let key = run.as_ref().map_or(item.id.as_str(), |r| &r.key);
                let candidate = if matches!(item.agent.as_str(), "codex" | "grok") {
                    self.watches.get_mut(&name).and_then(|w| {
                        if pids.contains(&w.pid) {
                            w.inspected_at = now;
                            let open = files.get(&w.pid).map_or(&[][..], Vec::as_slice);
                            let root = history::root(&item.agent)?;
                            let cwd = Path::new(&item.cwd);
                            let owned = if item.agent == "grok" {
                                grok::owned(&root, cwd, open, snap.sid.as_deref()?)
                            } else {
                                codex::owned(&root, cwd, open, snap.sid.as_deref())
                            };
                            if owned != w.file {
                                w.file = owned;
                                w.log = session_log::Log::default();
                            }
                        }
                        w.observe(&item.agent, started, &mut snap)
                    })
                } else {
                    hook_state(status_dir, key, &mut snap)
                };
                if let Some(run) = run.as_ref().filter(|_| candidate.is_none() && snap.exists && !snap.dead) {
                    agents::turns::observe(status_dir, run, &mut snap);
                }
                if candidate.is_none() && snap.exists && !snap.dead && now.saturating_sub(started) > 5000 {
                    if snap.sid.is_none() && matches!(item.agent.as_str(), "codex" | "droid") {
                        snap.warning = Some(crate::language::text("No session ID yet. Resume unavailable.", "尚未取得会话 ID，暂不能断点恢复").into());
                    } else if matches!(item.agent.as_str(), "codex" | "grok") {
                        snap.warning = Some(crate::language::text("Can’t verify current record. Showing terminal status only.", "暂时无法核对当前记录，仅显示终端状态").into());
                    }
                }
                Observation {
                    agent: item.agent,
                    run,
                    candidate,
                    snap,
                }
            })
            .collect();
        Ok(Poll {
            now,
            items: bind(records, status_dir),
            notes: notes.iter().map(|note| {
                let live = panes.get(&note.target()).is_some_and(|pane| !pane.dead);
                consensus::preview(home, note, live)
            }).collect(),
            copying: panes
                .into_iter()
                .filter_map(|(name, p)| p.copying.then_some(name))
                .collect(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use uuid::Uuid;

    fn observed(agent: &str, sid: Option<&str>, candidate: &str) -> Observation {
        let snap = Snapshot {
            id: Uuid::new_v4().to_string(),
            sid: sid.map(str::to_string),
            event: Some("Stop".into()),
            prompt: Some("first message".into()),
            ..Default::default()
        };
        Observation {
            agent: agent.into(),
            run: None,
            candidate: Some(candidate.into()),
            snap,
        }
    }

    #[test]
    fn grok_retries_are_private_and_do_not_restart_a_stale_turn() {
        use std::io::Write;
        let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let mut file = fs::File::create(&path).unwrap();
        let mut watch = Watch {
            file: Some(("sid".into(), path.clone())),
            ..Default::default()
        };
        let mut observe = |at, started, update| {
            let row = json!({"method": "_x.ai/session/update", "timestamp_us": at * 1000,
                "params": {"sessionId": "sid", "update": update}});
            writeln!(file, "{row}").unwrap();
            let mut snap = Snapshot::default();
            assert_eq!(watch.observe("grok", started, &mut snap).as_deref(), Some("sid"));
            snap
        };
        let reason = "request error: error sending request for url (https://private.invalid/?key=secret)";
        let retry = json!({"sessionUpdate": "retry_state", "type": "retrying", "attempt": 12,
            "reason": reason, "error_type": "http"});
        let prompt = json!({"sessionUpdate": "user_message_chunk"});
        assert!(observe(1, 0, retry.clone()).hook.is_none());
        observe(2, 0, prompt.clone());
        let snap = observe(3, 0, retry.clone());
        assert_eq!(snap.event.as_deref(), Some("task_started"));
        assert_eq!(snap.event_at, 2);
        assert_eq!(snap.hook, Some(json!({"networkRetry": 12})));
        let stale = observe(4, 3, retry.clone());
        assert_eq!(stale.event.as_deref(), Some("turn_aborted"));
        assert!(stale.hook.is_none());
        observe(5, 3, prompt.clone());
        observe(6, 3, retry.clone());
        assert!(observe(7, 3, json!({"sessionUpdate": "agent_message_chunk"}))
            .hook
            .is_none());
        observe(8, 3, retry);
        let failed = observe(
            9,
            3,
            json!({"sessionUpdate": "retry_state", "type": "failed",
            "message": reason, "error_type": "http"}),
        );
        assert_eq!(failed.event.as_deref(), Some("StopFailure"));
        assert_eq!(failed.hook, Some(json!({"error": "network_error"})));
        let end = observe(
            10,
            3,
            json!({"sessionUpdate": "turn_completed", "stop_reason": "error"}),
        );
        assert_eq!(end.hook, failed.hook);
        assert!(observe(11, 3, prompt).hook.is_none());
        let other = observe(
            12,
            3,
            json!({"sessionUpdate": "retry_state", "type": "failed",
            "message": "HTTP status 503", "error_type": "http"}),
        );
        assert_eq!(other.hook, Some(json!({"error": "request_failed"})));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn refuse_ambiguous_ids_and_do_not_leak_the_other_prompt() {
        let id = Uuid::new_v4().to_string();
        let other = Uuid::new_v4().to_string();
        let proposed = || observed("codex", None, &id);
        let dir = std::env::temp_dir();
        let ambiguous = bind(vec![proposed(), proposed()], &dir);
        assert!(ambiguous
            .iter()
            .all(|s| s.warning.is_some() && s.sid.is_none() && s.prompt.is_none()));
        let resolved = bind(
            vec![
                proposed(),
                observed("codex", Some(&id), &id),
                observed("codex", Some(&other), &id),
                observed("pi", None, &id),
            ],
            &dir,
        );
        assert!(resolved[0].sid.is_none() && resolved[0].prompt.is_none());
        assert!(resolved[1].warning.is_none());
        assert!(resolved[2].event.is_none() && resolved[2].prompt.is_none());
        assert_eq!(resolved[2].sid.as_ref(), Some(&other));
        assert_eq!(resolved[3].sid.as_ref(), Some(&id));
    }

    #[test]
    fn durable_binding_survives_stale_ui_and_ignores_other_launches() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let id = Uuid::new_v4().to_string();
        let mut record = observed("droid", None, &id);
        let card = record.snap.id.clone();
        let run = Run {
            key: format!("{card}-{}", Uuid::new_v4()),
            sid: None,
            agent: "droid".into(),
            cwd: "/test".into(),
            started_at: 123,
            code_base: None,
        };
        run.save(&dir, &card).unwrap();
        record.run = Some(run);
        bind(vec![record], &dir);
        let loaded = Run::load(&dir, &card).unwrap().unwrap();
        assert_eq!(loaded.sid.as_ref(), Some(&id));
        let mut item = Item {
            id: card.clone(),
            agent: "droid".into(),
            cwd: "/test".into(),
            sid: None,
            started_at: 0,
        };
        assert!(loaded.agrees(&item));
        item.sid = Some(Uuid::new_v4().to_string());
        assert!(!loaded.agrees(&item));
        item.sid = None;
        item.cwd = "/elsewhere".into();
        assert!(!loaded.agrees(&item));
        fs::write(dir.join(&card), format!("Stop\n{}", json!({"session_id":id}))).unwrap();
        assert_eq!(hook_state(&dir, &loaded.key, &mut Snapshot::default()), None);
        fs::write(dir.join(format!("{card}.run")), "invalid").unwrap();
        assert!(Run::load(&dir, &card).is_err());
        assert!(Run::load(&dir, "../another").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn hook_projection_keeps_prompt_and_failure_but_drops_tool_bodies_and_subagents() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let id = Uuid::new_v4().to_string();
        let mut snap = Snapshot::default();
        let frame = |name: &str, event: &str, value: Value| {
            fs::write(dir.join(name), format!("{event}\n{value}")).unwrap();
        };
        fs::write(
            dir.join("a.prompt"),
            json!({"session_id":id,"prompt":"old prompt"}).to_string(),
        )
        .unwrap();
        frame(
            "a",
            "StopFailure",
            json!({"session_id":id, "error":"authentication_failed","tool_input":{"text":"private"}}),
        );
        frame(
            "a.notice",
            "Notification",
            json!({"session_id":id,"notification_type":"idle_prompt"}),
        );
        assert_eq!(hook_state(&dir, "a", &mut snap).as_ref(), Some(&id));
        assert_eq!(snap.event.as_deref(), Some("StopFailure"));
        assert_eq!(snap.prompt.as_deref(), Some("old prompt"));
        assert_eq!(snap.hook, Some(json!({"error":"authentication_failed"})));
        frame("b", "Stop", json!({"session_id":id,"calling_session_id":id}));
        frame("c", "Stop", json!({"session_id":id,"agent_id":"subagent"}));
        assert!(read_hook(&dir.join("b")).is_none());
        assert!(read_hook(&dir.join("c")).is_none());
        fs::remove_dir_all(dir).unwrap();
    }
}
