//! Follow just the interactive rollout held by this pane. Never infer ownership
//! from a directory, mtime, prompt, or the files of a tool spawned by the agent.
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::{env, history, session_log::{Log, State}};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct LaunchOptions {
    pub standalone: bool,
    pub inline: bool,
}

impl LaunchOptions {
    fn from_help(help: &str) -> Self {
        let supports = |flag| help.lines().any(|s| s.split_whitespace().next() == Some(flag));
        Self { standalone: supports("--no-daemon"), inline: supports("--no-alt-screen") }
    }

    pub fn apply(self, argv: &mut Vec<String>, resume: bool) {
        if self.standalone { argv.push("--no-daemon".into()); }
        // After a reboot there is no tmux buffer to reconnect to. Let tmux
        // retain the transcript replayed by Codex, including off-screen rows.
        if resume && self.inline { argv.push("--no-alt-screen".into()); }
    }
}

/// --no-daemon was added after the original CLI. Older CLIs are already
/// standalone. A cold launcher can fail its first probe. Never cache a
/// timeout as an old CLI: daemon-backed panes have no per-process rollout.
pub fn launch_options(program: &Path) -> LaunchOptions {
    static SUPPORTED: std::sync::Mutex<Option<(PathBuf, LaunchOptions)>> = std::sync::Mutex::new(None);
    let mut cache = SUPPORTED.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, supported)) = cache.as_ref().filter(|(p, _)| p == program) {
        return *supported;
    }
    for timeout in [2, 3] {
        let mut cmd = Command::new(program);
        cmd.arg("--help").env_clear().envs(env::login_env());
        let Some(bytes) = env::output(&mut cmd, timeout) else { continue };
        let help = String::from_utf8_lossy(&bytes);
        if help.trim().is_empty() { continue; }
        let supported = LaunchOptions::from_help(&help);
        *cache = Some((program.to_owned(), supported));
        return supported;
    }
    LaunchOptions::default()
}

pub(crate) fn executable_name(cmd: &str) -> bool {
    matches!(cmd, "codex" | "codex-aarch64-apple-darwin" | "codex-x86_64-apple-darwin"
        | "codex-aarch64-unknown-linux-gnu" | "codex-x86_64-unknown-linux-gnu"
        | "codex-aarch64-unknown-linux-musl" | "codex-x86_64-unknown-linux-musl")
}

// Some installations use the official npm launcher. Only consider its
// direct Codex child; a shell command or a nested agent cannot own this card.
pub(crate) fn wrappers(ps: &str, panes: &[u32]) -> HashMap<u32, u32> {
    let mut launchers = std::collections::HashSet::new();
    let mut children = Vec::new();
    for line in ps.lines() {
        let mut tokens = line.split_whitespace();
        let Some(pid) = tokens.next().and_then(|t| t.parse::<u32>().ok()) else {
            continue;
        };
        let Some(parent) = tokens.next().and_then(|t| t.parse::<u32>().ok()) else {
            continue;
        };
        if !panes.contains(&pid) && !panes.contains(&parent) {
            continue;
        }
        let Some(cmd) = line.split_whitespace().last().and_then(|p| p.rsplit('/').next()) else {
            continue;
        };
        if panes.contains(&pid) && matches!(cmd, "node" | "nodejs" | "bun") {
            launchers.insert(pid);
        } else if executable_name(cmd) {
            children.push((pid, parent));
        }
    }
    children.into_iter().filter(|(_, p)| launchers.contains(p)).collect()
}

/// Multiple eligible open files are ambiguous, even in one process.
pub fn owned(root: &Path, cwd: &Path, files: &[PathBuf], known: Option<&str>) -> Option<(String, PathBuf)> {
    let root = fs::canonicalize(root).ok()?;
    let mut match_ = None;
    for file in files {
        let Ok(path) = fs::canonicalize(file) else { continue };
        if !path.starts_with(&root) {
            continue;
        }
        let Some(stem) = path
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_prefix("rollout-"))
            .and_then(|s| s.strip_suffix(".jsonl"))
        else {
            continue;
        };
        let Some(sid) = stem.get(stem.len().saturating_sub(36)..) else {
            continue;
        };
        if !history::valid_id(sid) || !history::verify_source(&path, "codex", sid, cwd, known == Some(sid)) {
            continue;
        }
        if let Some((_, ref prev)) = match_ {
            if *prev != path {
                return None;
            }
        }
        match_ = Some((sid.to_owned(), path));
    }
    match_
}

fn timestamp(v: &Value) -> Option<u64> {
    let dt = OffsetDateTime::parse(v["timestamp"].as_str()?, &Rfc3339).ok()?;
    u64::try_from(dt.unix_timestamp_nanos() / 1_000_000).ok()
}

fn prompt(v: &Value) -> Option<&str> {
    let p = &v["payload"];
    if v["type"] == "event_msg" && p["type"] == "user_message" {
        return p["message"].as_str();
    }
    if v["type"] != "response_item" || p["type"] != "message" || p["role"] != "user" {
        return None;
    }
    p["content"]
        .as_array()?
        .iter()
        .filter_map(|c| c["text"].as_str())
        .map(str::trim)
        .find(|s| {
            !s.is_empty()
                && ![
                    "# AGENTS.md instructions",
                    "<environment_context",
                    "<permissions instructions",
                    "<INSTRUCTIONS>",
                    "<user_instructions",
                    "<turn_aborted",
                    "<system-reminder>",
                ]
                .iter()
                .any(|p| s.starts_with(p))
        })
}

impl State {
    fn record(&mut self, bytes: &[u8], modified: u64) {
        if self.prompt.is_some() && !bytes.windows(11).take(220).any(|w| w == b"\"event_msg\"") {
            return;
        }
        let Ok(v) = serde_json::from_slice::<Value>(bytes) else {
            return;
        };
        if self.prompt.is_none() {
            self.prompt = prompt(&v).map(|s| s.chars().take(256).collect());
        }
        if v["type"] != "event_msg" {
            return;
        }
        let p = &v["payload"];
        let Some(kind) = p["type"].as_str() else { return };
        let turn = p["turn_id"].as_str();
        if kind != "task_started" && self.turn.as_deref().zip(turn).is_some_and(|(a, b)| a != b) {
            return;
        }
        match kind {
            "task_started" => {
                self.turn = turn.map(str::to_string);
                self.error = None;
            }
            "error" if p["will_retry"] != true => self.error = Some(error_code(p)),
            "task_complete" => {
                if !p["error"].is_null() {
                    self.error = Some(error_code(&p["error"]));
                }
            }
            "turn_aborted" => self.error = None,
            _ => return,
        }
        self.event = Some(if self.error.is_some() { "StopFailure" } else { kind }.into());
        self.event_at = timestamp(&v).unwrap_or(modified);
    }
}

fn error_code(err: &Value) -> &'static str {
    let code = err["codex_error_info"]["http_connection_failed"]["http_status_code"].as_u64();
    match (code, err["codex_error_info"].as_str()) {
        (Some(401 | 403), _) | (_, Some("unauthorized")) => "authentication_failed",
        (Some(429), _) | (_, Some("usage_limit_exceeded" | "rate_limit")) => "rate_limit",
        _ => "request_failed",
    }
}

impl Log {
    pub fn read_codex(&mut self, path: &Path) -> Option<&State> {
        self.read(path, State::record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;
    use std::fs::File;

    #[test]
    fn only_a_supported_resume_requests_scrollback() {
        let flags = |help: &str, resume| {
            let mut args = Vec::new();
            LaunchOptions::from_help(help).apply(&mut args, resume);
            args
        };
        let help = "  --no-daemon    Local process\n  --no-alt-screen\n";
        assert_eq!(flags(help, true), ["--no-daemon", "--no-alt-screen"]);
        assert_eq!(flags(help, false), ["--no-daemon"]);
        assert_eq!(flags("--no-alt-screen  Inline", true), ["--no-alt-screen"]);
        assert_eq!(flags("--no-daemon   See --no-alt-screen", true), ["--no-daemon"]);
        assert!(flags("--no-alt-screen-extra", true).is_empty());
    }

    #[test]
    fn npm_launcher_can_own_its_direct_child_but_not_a_nested_cli() {
        let ps = "100 1 /usr/local/bin/node\n101 100 /path with space/codex\n102 101 codex\n103 100 sh\n104 103 codex\n105 1 node\n106 105 codex\n";
        assert_eq!(wrappers(ps, &[100, 101, 103]), HashMap::from([(101, 100)]));
        assert!(wrappers(ps, &[101]).is_empty());
    }

    #[test]
    fn same_directory_is_never_an_identity() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).unwrap();
        let file = |source: Value| {
            let sid = uuid::Uuid::new_v4().to_string();
            let path = dir.join(format!("rollout-date-{sid}.jsonl"));
            let meta = json!({"type":"session_meta","payload":{"id":sid,"source":source,"cwd":dir}});
            fs::write(&path, format!("{meta}\n")).unwrap();
            (sid, path)
        };
        let (exec_id, exec) = file(json!("exec"));
        let logs = std::slice::from_ref(&exec);
        assert!(owned(&dir, &dir, logs, None).is_none());
        assert!(owned(&dir, &dir, logs, Some("unrelated")).is_none());
        assert_eq!(owned(&dir, &dir, logs, Some(&exec_id)).unwrap().0, exec_id);
        assert_eq!(history::locate(&dir, "codex", &exec_id, &dir).unwrap(), exec);
        let (_, a) = file(json!("cli"));
        let (b_id, b) = file(json!("cli"));
        let (_, child) = file(json!({"subagent":{"thread_spawn":{}}}));
        assert!(owned(&dir, &dir, &[], None).is_none());
        assert!(owned(&dir, &dir, &[a.clone(), b.clone()], None).is_none());
        assert_eq!(owned(&dir, &dir, &[child, b.clone(), b.clone()], None).unwrap().0, b_id);
        assert!(owned(&dir, dir.parent().unwrap(), std::slice::from_ref(&b), None).is_none());
        fs::copy(&a, &b).unwrap();
        assert!(owned(&dir, &dir, &[b], None).is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn retries_are_not_failures_and_new_turns_clear_previous_errors() {
        let mut state = State::default();
        let record = |state: &mut State, payload: Value| {
            state.record(
                json!({"type":"event_msg","payload":payload}).to_string().as_bytes(),
                100,
            );
        };
        record(&mut state, json!({"type":"task_started","turn_id":"one"}));
        record(&mut state, json!({"type":"error","will_retry":true}));
        assert_eq!(state.event.as_deref(), Some("task_started"));
        assert!(state.error.is_none());
        record(
            &mut state,
            json!({"type":"error","codex_error_info":"usage_limit_exceeded"}),
        );
        record(&mut state, json!({"type":"task_complete"}));
        assert_eq!(state.event.as_deref(), Some("StopFailure"));
        assert_eq!(state.error, Some("rate_limit"));
        record(&mut state, json!({"type":"task_started","turn_id":"two"}));
        record(&mut state, json!({"type":"error","turn_id":"one"}));
        record(&mut state, json!({"type":"task_complete","turn_id":"two","error":null}));
        assert_eq!(state.event.as_deref(), Some("task_complete"));
        assert!(state.error.is_none());
    }

    #[test]
    fn incremental_events_survive_long_output_partial_writes_and_rotation() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut f = File::create(&path).unwrap();
        let mut log = Log::default();
        let event = |t: &str, id: &str| json!({"type":"event_msg","timestamp":"2026-12-26T11:12:25.546Z","payload":{"type":t,"turn_id":id}});
        writeln!(f, "{}", json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"text":"<environment_context>.."},{"text":"# 重试"}]}})).unwrap();
        writeln!(f, "{}", event("task_started", "a")).unwrap();
        writeln!(f, "{}", event("task_complete", "a")).unwrap();
        writeln!(f, "{}", event("task_started", "b")).unwrap();
        writeln!(f, "{}", event("task_complete", "a")).unwrap();
        writeln!(f,"{}",json!({"type":"response_item","payload":{"type":"function_call_output","output":"task_complete".repeat(100_000)}})).unwrap();
        let s = log.read_codex(&path).unwrap();
        assert_eq!(s.event.as_deref(), Some("task_started"));
        assert_eq!(s.prompt.as_deref(), Some("# 重试"));
        assert_eq!(s.event_at, 1798283545546);
        let mut failure = event("task_complete", "b");
        failure["payload"]["error"] = json!({"codex_error_info":{"http_connection_failed":{"http_status_code":401}}});
        write!(f, "{failure}").unwrap();
        assert_eq!(log.read_codex(&path).unwrap().event.as_deref(), Some("task_started"));
        writeln!(f).unwrap();
        assert_eq!(log.read_codex(&path).unwrap().error, Some("authentication_failed"));
        writeln!(f, "{}", event("task_started", "c")).unwrap();
        writeln!(f, "{}", event("turn_aborted", "c")).unwrap();
        assert_eq!(log.read_codex(&path).unwrap().event.as_deref(), Some("turn_aborted"));
        fs::write(&path, format!("{}\n", event("task_complete", "d"))).unwrap();
        let state = log.read_codex(&path).unwrap();
        assert_eq!(state.event.as_deref(), Some("task_complete"));
        assert!(state.prompt.is_none());
        fs::remove_file(path).unwrap();
    }
}
