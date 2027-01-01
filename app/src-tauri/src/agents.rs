//! How each coding agent is started, resumed and observed. The agents run
//! unmodified; lifecycle hooks are added per process and never written into the
//! user's own config.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{codex, env, history};

mod context;
mod discovery;
pub(crate) mod turns;
pub use context::{attach, context_version, reads_files};
pub use discovery::unavailable;
pub(crate) use discovery::{manual_pickup, MANUAL_PICKUP};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Agent {
    pub id: String,
    #[serde(default)]
    pub key: String,
    /// Custom argv from agents.json or a discovered terminal command.
    #[serde(default)]
    pub command: Vec<String>,
    #[serde(default)]
    pub resume: Vec<String>,
    #[serde(default)]
    pub available: bool,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub detected: Option<&'static str>,
    // Only audited discovery presets can opt into a prompt flag or manual pickup.
    // agents.json cannot grant itself background orchestration privileges.
    #[serde(rename = "stationPrompt", skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub station_prompt: Option<&'static str>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub issue: Option<&'static str>,
}

pub const BUILTIN: [(&str, &str); 5] = [
    ("claude", "c"), ("codex", "x"), ("droid", "d"), ("pi", "p"), ("grok", "g"),
];

pub fn list(home: &Path) -> (Vec<Agent>, Option<String>) {
    let (mut out, warning) = configured(home);
    discovery::append(&mut out);
    (out, warning)
}

fn configured(home: &Path) -> (Vec<Agent>, Option<String>) {
    let mut out: Vec<Agent> = BUILTIN
        .iter()
        .map(|(id, key)| Agent {
            id: (*id).into(),
            key: (*key).into(),
            command: vec![],
            resume: vec![],
            available: env::which(id).is_some(),
            detected: None,
            station_prompt: None,
            issue: None,
        })
        .collect();
    let raw = match fs::read_to_string(home.join("agents.json")) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (out, None),
        Err(e) => return (out, Some(crate::tr_format!("Can’t read agents.json · {e}", "无法读取 agents.json：{e}"))),
    };
    let Ok(custom) = serde_json::from_str::<Vec<Value>>(&raw) else {
        return (out, Some(crate::language::text("Invalid agents.json. Built-in agents kept.", "agents.json 格式错误，已保留内置 agent").into()));
    };
    let mut problem = None;
    for (i, entry) in custom.into_iter().enumerate() {
        let Ok(mut agent) = serde_json::from_value::<Agent>(entry) else {
            problem = Some(crate::tr_format!("Invalid entry {} in agents.json. Skipped.", "agents.json 第 {} 项格式错误，已跳过", i + 1));
            continue;
        };
        let key = &agent.key;
        if agent.id.is_empty()
            || agent.id.chars().any(|c| c.is_whitespace() || c.is_control())
            || agent.command.first().is_none_or(|p| p.trim().is_empty())
            || (!key.is_empty() && (key.chars().count() != 1 || key == "q" || key.trim().is_empty()))
            || out
                .iter()
                .any(|a| a.id == agent.id || (!key.is_empty() && a.key == *key))
            || (!agent.resume.is_empty()
                && (agent.resume[0].trim().is_empty() || !agent.resume.iter().any(|v| v.contains("{id}"))))
        {
            problem = Some(crate::tr_format!(
                "Skipped {} in agents.json. Check its name, shortcut and {{id}} argument.", "已跳过 agents.json 中的 {}，请检查名称、快捷键和 {{id}} 参数",
                agent.id
            ));
            continue;
        }
        agent.available = env::which(&agent.command[0]).is_some();
        out.push(agent);
    }
    (out, problem)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Variant {
    #[default]
    Standard,
    ClaudePermissions,
    ClaudeFailures,
    Codex(codex::LaunchOptions),
}

// Older Claude releases reject the entire settings file if even one event
// name is unknown. Versions are from the upstream claude-code changelog.
fn claude_variant(version: &str) -> Variant {
    let parse = |s: &str| {
        let mut parts = s.strip_prefix('v').unwrap_or(s).split('.');
        let v = (
            parts.next()?.parse::<u32>().ok()?,
            parts.next()?.parse::<u32>().ok()?,
            parts.next()?.parse::<u32>().ok()?,
        );
        parts.next().is_none().then_some(v)
    };
    match version.split_whitespace().next().and_then(parse) {
        Some(v) if v >= (2, 1, 78) => Variant::ClaudeFailures,
        Some(v) if v >= (2, 0, 45) => Variant::ClaudePermissions,
        _ => Variant::Standard,
    }
}

pub fn variant(agent: &str) -> Variant {
    match agent {
        "claude" => {
            static CLAUDE: std::sync::OnceLock<Variant> = std::sync::OnceLock::new();
            *CLAUDE.get_or_init(|| {
                let Some(program) = env::which("claude") else {
                    return Variant::Standard;
                };
                let mut cmd = std::process::Command::new(program);
                cmd.arg("--version").env_clear().envs(env::login_env());
                env::output(&mut cmd, 3)
                    .map(|bytes| claude_variant(&String::from_utf8_lossy(&bytes)))
                    .unwrap_or_default()
            })
        }
        "codex" => env::which("codex").map(|p| Variant::Codex(codex::launch_options(&p))).unwrap_or_default(),
        _ => Variant::Standard,
    }
}

pub struct Hooks {
    claude_failures: PathBuf,
    claude_permissions: PathBuf,
    claude_basic: PathBuf,
    pub droid: PathBuf,
    pub pi: PathBuf,
    pub consensus: PathBuf,
}

const HOOK_SCRIPT: &str = include_str!("../hooks/vc-hook.sh");
const PI_EXTENSION: &str = include_str!("../hooks/pi-status.mjs");

fn shell_path(path: &Path) -> String {
    format!("'{}'", path.display().to_string().replace('\'', r"'\''"))
}

fn hook_settings(script: &Path, events: &[(&str, bool)]) -> Value {
    let quoted = shell_path(script);
    let mut hooks = serde_json::Map::new();
    for (event, matcher) in events {
        let mut entry = json!({ "hooks": [{ "type": "command", "command": format!("{quoted} {event}") }] });
        if *event == "PermissionRequest" {
            entry["hooks"][0]["timeout"] = json!(120);
        }
        if *matcher {
            entry["matcher"] = json!("*");
        }
        hooks.insert((*event).into(), json!([entry]));
    }
    json!({ "hooks": hooks })
}

// The previous app instance may still have agents running in tmux. Never
// truncate their settings or scripts in place while installing an update.
fn install(path: &Path, data: &[u8], mode: u32) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    fs::write(&tmp, data)?;
    fs::set_permissions(&tmp, fs::Permissions::from_mode(mode))?;
    fs::rename(tmp, path)
}

pub fn write_hooks(home: &Path) -> std::io::Result<Hooks> {
    let dir = home.join("hooks");
    fs::create_dir_all(&dir)?;
    let script = dir.join("vc-hook.sh");
    install(&script, HOOK_SCRIPT.as_bytes(), 0o700)?;

    const COMMON: [(&str, bool); 7] = [
        ("SessionStart", false),
        ("UserPromptSubmit", false),
        ("PreToolUse", true),
        ("PostToolUse", true),
        ("Notification", false),
        ("Stop", false),
        ("SessionEnd", false),
    ];
    let hooks = Hooks {
        // Already-running CLIs from the previous app can still read this
        // permissions-only file. Never add an unrecognized key to their path.
        claude_permissions: dir.join("claude-settings.json"),
        claude_failures: dir.join("claude-failures.json"),
        claude_basic: dir.join("claude-basic.json"),
        droid: dir.join("droid-settings.json"),
        pi: dir.join("pi-status.mjs"),
        consensus: dir.join("vc-consensus.sh"),
    };
    let exe = shell_path(&std::env::current_exe()?);
    let worker = format!("#!/bin/sh\nif [ \"$#\" -eq 0 ] && [ ! -t 0 ]; then cat >/dev/null; fi\nexec {exe} --vc-consensus \"$@\"\n");
    install(&hooks.consensus, worker.as_bytes(), 0o700)?;
    let settings = |path: &Path, events: &[(&str, bool)]| {
        install(
            path,
            &serde_json::to_vec_pretty(&hook_settings(&script, events))?,
            0o600,
        )
    };
    settings(&hooks.droid, &COMMON)?;
    settings(&hooks.claude_basic, &COMMON)?;
    let mut events = COMMON.to_vec();
    events.push(("PermissionRequest", true));
    settings(&hooks.claude_permissions, &events)?;
    events.push(("StopFailure", false));
    settings(&hooks.claude_failures, &events)?;
    install(&hooks.pi, PI_EXTENSION.as_bytes(), 0o600)?;
    let turn = dir.join("vc-turn.sh");
    install(&turn, format!("#!/bin/sh\nexec {exe} --vc-turn \"$1\"\n").as_bytes(), 0o700)?;
    context::write_copilot_plugin(&dir.join("copilot"), &turn)?;
    Ok(hooks)
}

/// Resolve identity before the caller touches any existing pane. Only a
/// genuinely new card may generate a session ID or launch without one.
pub fn launch(
    agent: &Agent,
    sid: Option<&str>,
    cwd: &Path,
    hooks: &Hooks,
    variant: Variant,
) -> Result<(Vec<String>, Option<String>), String> {
    launch_with_context(agent, sid, cwd, hooks, variant, true)
}

pub fn launch_with_context(
    agent: &Agent,
    sid: Option<&str>,
    cwd: &Path,
    hooks: &Hooks,
    variant: Variant,
    consensus: bool,
) -> Result<(Vec<String>, Option<String>), String> {
    let file = match (sid, history::root(&agent.id)) {
        (Some(id), Some(root)) => Some(history::locate(&root, &agent.id, id, cwd)?),
        _ => None,
    };
    let p = |v: &Path| v.display().to_string();
    let fresh = || uuid::Uuid::new_v4().to_string();
    let s = |v: &str| v.to_string();
    Ok(match agent.id.as_str() {
        "claude" => {
            let settings = match variant {
                Variant::ClaudeFailures => &hooks.claude_failures,
                Variant::ClaudePermissions => &hooks.claude_permissions,
                _ => &hooks.claude_basic,
            };
            let flag = if sid.is_some() { "--resume" } else { "--session-id" };
            let id = sid.map(s).unwrap_or_else(fresh);
            (
                vec![s("claude"), s(flag), id.clone(), s("--settings"), p(settings)],
                Some(id),
            )
        }
        "grok" => {
            // Never use --continue: two cards can share the same project.
            if let Some(id) = sid {
                if !file.as_deref().is_some_and(|path| crate::grok::resumable(path, id)) {
                    return Err(crate::language::text("The original Grok session file is missing or incomplete. The card was kept. Press i to retry or o to start another session.", "Grok 原会话文件缺失或写入未完成，已保留卡片。按 i 重试或 o 另开").into());
                }
            }
            let id = sid.map(s).unwrap_or_else(fresh);
            let flag = if sid.is_some() { "--resume" } else { "--session-id" };
            (vec![s("grok"), s(flag), id.clone()], Some(id))
        }
        "droid" => {
            let mut argv = vec![s("droid"), s("--settings"), p(&hooks.droid)];
            if let Some(id) = sid {
                argv.extend([s("--resume"), s(id)]);
            }
            (argv, sid.map(s))
        }
        "pi" => {
            // --session-id creates an empty chat when no file exists. Only use
            // it for new cards; an exact path also avoids partial ID matching.
            let id = sid.map(s).unwrap_or_else(fresh);
            let (flag, target) = match file {
                Some(path) => ("--session", p(&path)),
                None => ("--session-id", id.clone()),
            };
            (vec![s("pi"), s(flag), target, s("--extension"), p(&hooks.pi)], Some(id))
        }
        "codex" => {
            let mut argv = vec![s("codex")];
            if let Variant::Codex(options) = variant {
                options.apply(&mut argv, sid.is_some());
            }
            // Keep VC_SESSION scoped to this pane. The shared daemon can
            // otherwise run hooks with another client’s environment.
            // Codex still requires the user to trust this command in /hooks.
            let command = json!(shell_path(&hooks.consensus));
            let hook = crate::tr_format!(r#"hooks.UserPromptSubmit=[{{hooks=[{{type="command",command={command},statusMessage="Vimber · Shared session context",timeout=5,additionalContextLimit=12000}}]}}]"#, r#"hooks.UserPromptSubmit=[{{hooks=[{{type="command",command={command},statusMessage="Vimber · 会话共识",timeout=5,additionalContextLimit=12000}}]}}]"#);
            if consensus { argv.extend([s("-c"), hook]); }
            if let Some(id) = sid {
                argv.extend([s("resume"), s(id)]);
            }
            (argv, sid.map(s))
        }
        _ => {
            if sid.is_some() && agent.resume.is_empty() {
                return Err(crate::tr_format!("No resume command for {}. The original card is kept. Press o to start another session.", "{} 未配置恢复命令。原卡片已保留，按 o 另开", agent.id));
            }
            if let Some(issue) = agent.issue {
                return Err(issue.into());
            }
            // A literal directory in PATH may itself contain "{id}".
            if agent.detected.is_some() {
                return Ok((agent.command.clone(), None));
            }
            let args = if sid.is_some() { &agent.resume } else { &agent.command };
            if args.iter().any(|v| v.contains("{id}")) {
                let id = sid.map(s).unwrap_or_else(fresh);
                (args.iter().map(|a| a.replace("{id}", &id)).collect(), Some(id))
            } else {
                // A generated ID the CLI never receives cannot identify its history.
                (args.clone(), None)
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn sandbox() -> PathBuf {
        let root = std::env::temp_dir().join(format!("vc's test {}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        root
    }

    fn builtin(id: &str) -> Agent {
        Agent {
            id: id.into(),
            key: String::new(),
            command: vec![],
            resume: vec![],
            available: true,
            detected: None,
            station_prompt: None,
            issue: None,
        }
    }

    #[test]
    fn unsupported_claude_hooks_are_omitted_even_when_version_detection_fails() {
        let home = sandbox();
        let hooks = write_hooks(&home).unwrap();
        for (version, approval, failure) in [
            ("", false, false),
            ("unknown", false, false),
            ("2.0.44", false, false),
            ("2.0.45", true, false),
            ("2.0.76 (Claude Code)", true, false),
            ("2.1.77", true, false),
            ("2.1.78", true, true),
            ("v2.1.311 (Claude Code)\n", true, true),
        ] {
            let (args, _) = launch(&builtin("claude"), None, &home, &hooks, claude_variant(version)).unwrap();
            let v: Value = serde_json::from_slice(&fs::read(&args[4]).unwrap()).unwrap();
            assert!(v["hooks"]["SessionStart"].is_array());
            assert_eq!(v["hooks"]["PermissionRequest"].is_array(), approval);
            assert_eq!(v["hooks"]["StopFailure"].is_array(), failure);
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn fresh_launch_uses_the_agent_specific_identity_mechanism() {
        let home = sandbox();
        let hooks = write_hooks(&home).unwrap();
        for id in ["claude", "pi"] {
            let (args, sid) = launch(&builtin(id), None, &home, &hooks, Variant::Standard).unwrap();
            assert_eq!(args[1], "--session-id");
            assert_eq!(args[2], sid.unwrap());
            assert!(history::valid_id(&args[2]));
            assert_eq!(args.len(), 5);
            assert!(Path::new(&args[4]).is_file());
        }
        let (args, sid) = launch(&builtin("grok"), None, &home, &hooks, Variant::Standard).unwrap();
        let id = sid.unwrap();
        assert!(history::valid_id(&id));
        assert_eq!(args, ["grok", "--session-id", &id]);
        let (args, sid) = launch(&builtin("droid"), None, &home, &hooks, Variant::Standard).unwrap();
        assert_eq!(args[1], "--settings");
        assert!(sid.is_none());
        let standalone = Variant::Codex(codex::LaunchOptions { standalone: true, inline: true });
        for v in [Variant::Standard, standalone] {
            let (args, sid) = launch(&builtin("codex"), None, &home, &hooks, v).unwrap();
            assert_eq!(args.contains(&"--no-daemon".to_string()), v == standalone);
            assert!(!args.iter().any(|a| a == "--no-alt-screen"));
            assert!(sid.is_none());
        }
        let settings = |p: &Path| serde_json::from_slice::<Value>(&fs::read(p).unwrap()).unwrap();
        assert!(settings(&hooks.claude_failures)["hooks"]["StopFailure"].is_array());
        let previous = settings(&home.join("hooks/claude-settings.json"));
        assert!(previous["hooks"]["PermissionRequest"].is_array());
        assert!(previous["hooks"]["StopFailure"].is_null());
        assert!(settings(&hooks.droid)["hooks"]["StopFailure"].is_null());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn bad_custom_configuration_keeps_builtins_and_cannot_silently_resume() {
        let home = sandbox();
        let hooks = write_hooks(&home).unwrap();
        let path = home.join("agents.json");
        fs::write(&path, "invalid").unwrap();
        let (base, warning) = configured(&home);
        assert_eq!(base.len(), BUILTIN.len());
        assert!(warning.is_some());
        fs::write(
            &path,
            json!([
                {"id":"codex","command":["/bin/sh"]},
                {"id":"duplicate","key":"d","command":["/bin/sh"]},
                {"id":"bad-field","command":42},
                {"id":"broken","command":["/bin/sh"],"resume":["/bin/sh","-l"]},
                {"id":"no-resume","command":["/bin/sh"]},
                {"id":"custom","command":["/bin/sh","{id}"],"resume":["/bin/sh","--restore={id}"]}
            ])
            .to_string(),
        )
        .unwrap();
        let (agents, warning) = configured(&home);
        assert!(warning.is_some());
        assert_eq!(agents.len(), BUILTIN.len() + 2);
        let agents = &agents[BUILTIN.len()..];
        let sid = uuid::Uuid::new_v4().to_string();
        assert!(launch(&agents[0], None, &home, &hooks, Variant::Standard)
            .unwrap()
            .1
            .is_none());
        assert!(launch(&agents[0], Some(&sid), &home, &hooks, Variant::Standard).is_err());
        let (args, resumed) = launch(&agents[1], Some(&sid), &home, &hooks, Variant::Standard).unwrap();
        assert_eq!(args[1], format!("--restore={sid}"));
        assert_eq!(resumed, Some(sid));
        fs::remove_dir_all(home).unwrap();
    }
}
