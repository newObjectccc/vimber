//! How each coding agent is started, resumed and observed. The agents run
//! unmodified; lifecycle hooks are added per process and never written into the
//! user's own config.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::env;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Agent {
    pub id: String,
    #[serde(default)]
    pub key: String,
    /// Only for agents defined in agents.json.
    #[serde(default)]
    pub command: Vec<String>,
    #[serde(default)]
    pub resume: Vec<String>,
    #[serde(default)]
    pub available: bool,
}

pub const BUILTIN: [(&str, &str); 4] = [("claude", "c"), ("codex", "x"), ("droid", "d"), ("pi", "p")];

pub fn list(home: &Path) -> Vec<Agent> {
    let mut out: Vec<Agent> = BUILTIN
        .iter()
        .map(|(id, key)| Agent {
            id: (*id).into(),
            key: (*key).into(),
            command: vec![],
            resume: vec![],
            available: env::which(id).is_some(),
        })
        .collect();
    let custom: Vec<Agent> = fs::read_to_string(home.join("agents.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    for mut agent in custom {
        let Some(program) = agent.command.first() else { continue };
        agent.available = env::which(program).is_some();
        out.retain(|a| a.id != agent.id);
        out.push(agent);
    }
    out
}

pub struct Hooks {
    pub claude: PathBuf,
    pub droid: PathBuf,
    pub pi: PathBuf,
    pub consensus: PathBuf,
}

const HOOK_SCRIPT: &str = r#"#!/bin/sh
# Keeps the latest lifecycle event of a hosted agent for the canvas to read,
# plus the first prompt, which names the card.
[ -n "$VC_SESSION" ] && [ -n "$VC_STATUS_DIR" ] || exit 0
f="$VC_STATUS_DIR/$VC_SESSION"
{ printf '%s\n' "$1"; cat; } > "$f.tmp.$$" || exit 0
if [ "$1" = UserPromptSubmit ] && [ ! -e "$f.prompt" ]; then
  sed 1d "$f.tmp.$$" > "$f.prompt"
fi
mv "$f.tmp.$$" "$f"
if [ "$1" = UserPromptSubmit ]; then
  "$VC_STATUS_DIR/../hooks/vc-consensus.sh" </dev/null
fi
exit 0
"#;

const PI_EXTENSION: &str = r#"import { existsSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export default function (pi: any) {
  const dir = process.env.VC_STATUS_DIR;
  const id = process.env.VC_SESSION;
  if (!dir || !id) return;
  const write = (event: string, ctx: any, extra: Record<string, unknown> = {}) => {
    try {
      const file = `${dir}/${id}`;
      const body = JSON.stringify({ session_id: ctx?.sessionManager?.getSessionId?.(), ...extra });
      if (event === "UserPromptSubmit" && !existsSync(`${file}.prompt`)) writeFileSync(`${file}.prompt`, body);
      writeFileSync(`${file}.tmp`, `${event}\n${body}`);
      renameSync(`${file}.tmp`, file);
    } catch {}
  };
  pi.on("session_start", (_e: any, ctx: any) => write("SessionStart", ctx));
  // Add to this run only. Never write a custom message to Pi's transcript.
  pi.on("before_agent_start", (event: any) => {
    if (event.messageType === "custom") return;
    try {
      const output = execFileSync(dir + "/../hooks/vc-consensus.sh", [], {
        input: "", encoding: "utf8", timeout: 3000,
      });
      const text = output && JSON.parse(output).hookSpecificOutput?.additionalContext;
      if (text) return { systemPrompt: event.systemPrompt + "\n\n" + text };
    } catch {}
  });
  pi.on("input", (e: any, ctx: any) => write("UserPromptSubmit", ctx, { prompt: e.text }));
  pi.on("agent_start", (_e: any, ctx: any) => write("Working", ctx));
  pi.on("agent_settled", (e: any, ctx: any) => write(e?.aborted ? "Interrupted" : "Stop", ctx));
}
"#;

fn shell_path(path: &Path) -> String {
    format!("'{}'", path.display().to_string().replace('\'', r"'\''"))
}

fn hook_settings(script: &Path, events: &[(&str, bool)]) -> Value {
    let quoted = shell_path(script);
    let mut hooks = serde_json::Map::new();
    for (event, matcher) in events {
        let mut entry = json!({ "hooks": [{ "type": "command", "command": format!("{quoted} {event}") }] });
        if *matcher {
            entry["matcher"] = json!("*");
        }
        hooks.insert((*event).into(), json!([entry]));
    }
    json!({ "hooks": hooks })
}

pub fn write_hooks(home: &Path) -> std::io::Result<Hooks> {
    let dir = home.join("hooks");
    fs::create_dir_all(&dir)?;
    let script = dir.join("vc-hook.sh");
    fs::write(&script, HOOK_SCRIPT)?;
    fs::set_permissions(&script, fs::Permissions::from_mode(0o755))?;

    const COMMON: [(&str, bool); 7] = [
        ("SessionStart", false),
        ("UserPromptSubmit", false),
        ("PreToolUse", true),
        ("PostToolUse", true),
        ("Notification", false),
        ("Stop", false),
        ("SessionEnd", false),
    ];
    let mut claude_events = COMMON.to_vec();
    claude_events.push(("PermissionRequest", true));

    let hooks = Hooks {
        claude: dir.join("claude-settings.json"),
        droid: dir.join("droid-settings.json"),
        pi: dir.join("pi-status.ts"),
        consensus: dir.join("vc-consensus.sh"),
    };
    let exe = shell_path(&std::env::current_exe()?);
    let worker = format!("#!/bin/sh\nif [ \"$#\" -eq 0 ] && [ ! -t 0 ]; then cat >/dev/null; fi\nexec {exe} --vc-consensus \"$@\"\n");
    fs::write(&hooks.consensus, worker)?;
    fs::set_permissions(&hooks.consensus, fs::Permissions::from_mode(0o700))?;
    fs::write(&hooks.claude, serde_json::to_vec_pretty(&hook_settings(&script, &claude_events))?)?;
    fs::write(&hooks.droid, serde_json::to_vec_pretty(&hook_settings(&script, &COMMON))?)?;
    fs::write(&hooks.pi, PI_EXTENSION)?;
    Ok(hooks)
}

/// Finds `<root>/<dir>/<file>` one level down, the layout claude and droid use.
fn in_subdirs(root: &Path, file: &str) -> bool {
    fs::read_dir(root)
        .map(|dirs| dirs.flatten().any(|d| d.path().join(file).is_file()))
        .unwrap_or(false)
}

/// Returns the command line and the agent's own session id when it is known up front.
pub fn launch(agent: &Agent, sid: Option<&str>, hooks: &Hooks) -> (Vec<String>, Option<String>) {
    let s = |v: &str| v.to_string();
    let p = |v: &Path| v.display().to_string();
    let home = env::home_dir();
    let fresh = || uuid::Uuid::new_v4().to_string();
    match agent.id.as_str() {
        "claude" => {
            let sid = sid.map(s).unwrap_or_else(fresh);
            // Resuming a session that never got a message fails, so check for the transcript.
            let flag = if in_subdirs(&home.join(".claude/projects"), &format!("{sid}.jsonl")) {
                "--resume"
            } else {
                "--session-id"
            };
            (vec![s("claude"), s(flag), sid.clone(), s("--settings"), p(&hooks.claude)], Some(sid))
        }
        "droid" => {
            let known = sid.filter(|id| in_subdirs(&home.join(".factory/sessions"), &format!("{id}.jsonl")));
            let mut argv = vec![s("droid"), s("--settings"), p(&hooks.droid)];
            if let Some(id) = known {
                argv.extend([s("--resume"), s(id)]);
            }
            (argv, known.map(s))
        }
        "pi" => {
            let sid = sid.map(s).unwrap_or_else(fresh);
            (vec![s("pi"), s("--session-id"), sid.clone(), s("--extension"), p(&hooks.pi)], Some(sid))
        }
        "codex" => {
            let known = sid.filter(|id| crate::codex::find(id).is_some());
            // Keep VC_SESSION scoped to this pane. The shared daemon can
            // otherwise run hooks with another client’s environment.
            // Codex still requires the user to trust this command in /hooks.
            let command = json!(shell_path(&hooks.consensus));
            let hook = format!(r#"hooks.UserPromptSubmit=[{{hooks=[{{type="command",command={command},statusMessage="vim-canvas · 会话共识",timeout=5,additionalContextLimit=12000}}]}}]"#);
            let mut argv = vec![s("codex"), s("--no-daemon"), s("-c"), hook];
            if let Some(id) = known {
                argv.extend([s("resume"), s(id)]);
            }
            (argv, known.map(s))
        }
        _ => match sid {
            Some(id) if !agent.resume.is_empty() => {
                (agent.resume.iter().map(|a| a.replace("{id}", id)).collect(), Some(s(id)))
            }
            _ => {
                let id = fresh();
                (agent.command.iter().map(|a| a.replace("{id}", &id)).collect(), Some(id))
            }
        },
    }
}
