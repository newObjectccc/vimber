//! Shared context for CLIs outside the built-in set. A launch gets its own
//! flag or environment variable. The user's CLI config is read, never written.
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Value};

use super::{env, install, shell_path, BUILTIN};

#[derive(Default, Debug, PartialEq)]
pub struct Attached {
    pub args: Vec<String>,
    pub vars: Vec<(&'static str, String)>,
}

/// The value of VC_CONTEXT_VERSION for one launch. Earlier releases also set 1
/// for terminals that had nothing attached, so those CLIs need a newer mark.
pub fn context_version(agent: &str, attached: bool) -> u8 {
    match attached {
        false => 0,
        true if BUILTIN.iter().any(|(id, _)| *id == agent) => 1,
        // Version 2 checked for a filename, even in comments and disabled hooks.
        true if matches!(agent, "kimi" | "gemini" | "zcode") => 3,
        true => 2,
    }
}

/// These CLIs read their instruction files again for every prompt, so they
/// follow the original notes without a hook.
pub fn reads_files(agent: &str) -> bool {
    matches!(agent, "opencode" | "mimo")
}

/// Returns None when this launch cannot receive shared context.
pub fn attach(agent: &str, program: &Path, home: &Path, card: &str) -> Option<Attached> {
    // agents.json may add flags to one of these CLIs, or reuse its name for something else.
    if program.file_name()? != agent {
        return None;
    }
    if minimum(agent).is_some_and(|release| !recent(program, release)) {
        return None;
    }
    prepare(agent, home, card, &env::home_dir(), env::login_env())
}

type Release = (u32, u32, u32);

// Oldest releases verified to deliver every prompt and keep the user's own hooks.
fn minimum(agent: &str) -> Option<Release> {
    match agent {
        "copilot" => Some((1, 0, 111)),
        "qwen" => Some((0, 14, 0)),
        "opencode" => Some((1, 2, 9)),
        _ => None,
    }
}

// Recognize the documented command, never evaluate the user's shell syntax.
// An arbitrary wrapper may work too, but only a receipt can prove delivery.
fn context_command(agent: &str, command: &str) -> bool {
    let guard = format!(r#"[ "$VC_AGENT" != {agent} ] || "#);
    let command = command.trim();
    let command = command.strip_prefix(&guard).unwrap_or(command).trim_start();
    let command = command.strip_prefix("exec ").unwrap_or(command).trim_start();
    matches!(command, r#""$VC_STATUS_DIR/../hooks/vc-consensus.sh""# | r#""${VC_STATUS_DIR}/../hooks/vc-consensus.sh""#)
}

fn configured_hook(agent: &str, path: &Path) -> Option<Attached> {
    let text = fs::read_to_string(path).ok()?;
    let config: Value = if agent == "kimi" {
        toml::from_str(&text).ok()?
    } else {
        serde_json::from_str(&text).ok()?
    };
    let enabled = |entry: &Value| entry.get("enabled").is_none_or(|v| v == true)
        && entry.get("async").is_none_or(|v| v == false);
    let valid = |hook: &Value| enabled(hook) && hook["command"].as_str().is_some_and(|s| context_command(agent, s));
    let hooks = &config["hooks"];
    if agent == "kimi" {
        return hooks.as_array()?.iter().any(|h| h["event"] == "UserPromptSubmit" && valid(h))
            .then(Attached::default);
    }
    let groups = match agent {
        "gemini" if enabled(&config["hooksConfig"]) => &hooks["BeforeAgent"],
        "zcode" if hooks["enabled"] == true => &hooks["events"]["UserPromptSubmit"],
        _ => return None,
    };
    let disabled = config["hooksConfig"]["disabled"].as_array();
    groups.as_array()?.iter().filter(|group| enabled(group))
        .filter_map(|group| group["hooks"].as_array()).flatten()
        .any(|hook| hook["type"] == "command" && valid(hook)
            && !disabled.is_some_and(|ids| ids.contains(&hook["name"]) || ids.contains(&hook["command"])))
        .then(Attached::default)
}

fn prepare(agent: &str, home: &Path, card: &str, user: &Path, vars: &HashMap<String, String>) -> Option<Attached> {
    let var = |name: &str| vars.get(name).map(|s| s.trim()).filter(|s| !s.is_empty());
    let dir = |name: &str, default: PathBuf| var(name).map_or(default, PathBuf::from);
    let hooked = |config: PathBuf| configured_hook(agent, &config);
    match agent {
        "copilot" => Some(Attached {
            args: vec!["--plugin-dir".into(), home.join("hooks/copilot").display().to_string()],
            ..Default::default()
        }),
        "qwen" => {
            let base = dir("QWEN_CODE_SYSTEM_DEFAULTS_PATH", {
                let system = dir("QWEN_CODE_SYSTEM_SETTINGS_PATH", "/Library/Application Support/QwenCode/settings.json".into());
                system.with_file_name("system-defaults.json")
            });
            let path = qwen_defaults(home, &base)?;
            Some(Attached { vars: vec![("QWEN_CODE_SYSTEM_DEFAULTS_PATH", path)], ..Default::default() })
        }
        _ if reads_files(agent) => {
            let name = if agent == "mimo" { "MIMOCODE_CONFIG_CONTENT" } else { "OPENCODE_CONFIG_CONTENT" };
            // The user's own value may hold keys, which must not reach a process argument.
            if var(name).is_some() {
                return None;
            }
            let files = crate::consensus::folder(home, card).join("*.md");
            let plugin = url::Url::from_file_path(home.join("hooks/terminal-status.mjs")).ok()?;
            let config = json!({"instructions":[files], "plugin":[plugin.as_str()]});
            Some(Attached { vars: vec![(name, config.to_string())], ..Default::default() })
        }
        // No option for a single launch. The README shows the hook to add once.
        "kimi" => hooked(dir("KIMI_CODE_HOME", user.join(".kimi-code")).join("config.toml")),
        "gemini" => hooked(dir("GEMINI_CLI_HOME", user.into()).join(".gemini/settings.json")),
        "zcode" => hooked(dir("ZCODE_STORAGE_DIR", user.join(".zcode")).join("cli/config.json")),
        _ => None,
    }
}

// Qwen Code reads one defaults file below the user's settings. Keep what an
// administrator put there and add the hook to it.
fn qwen_defaults(home: &Path, base: &Path) -> Option<String> {
    let mut settings = match fs::read(base) {
        Ok(data) => serde_json::from_slice::<Value>(&data).ok()?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => json!({}),
        Err(_) => return None,
    };
    if settings["disableAllHooks"] == true { return None; }
    let command = shell_path(&home.join("hooks/vc-turn.sh"));
    let hooks = settings
        .as_object_mut()?
        .entry("hooks")
        .or_insert_with(|| json!({}))
        .as_object_mut()?;
    for event in ["UserPromptSubmit", "Stop", "StopFailure"] {
        hooks.entry(event).or_insert_with(|| json!([])).as_array_mut()?.push(json!({
            "hooks":[{"type":"command", "command":format!("{command} {event}"), "timeout":5000}]
        }));
    }
    let path = home.join("hooks/qwen-defaults.json");
    install(&path, &serde_json::to_vec_pretty(&settings).ok()?, 0o600).ok()?;
    Some(path.display().to_string())
}

pub(super) fn write_copilot_plugin(dir: &Path, script: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let write = |name: &str, data: Value| install(&dir.join(name), &serde_json::to_vec_pretty(&data)?, 0o600);
    write("plugin.json", json!({"name":"vimber-context", "version":"1.0.0", "description":"Shared context linked on the Vimber canvas"}))?;
    let hook = |event: &str| json!({"type":"command", "bash":format!("{} {event}", shell_path(script)), "timeoutSec":10});
    write("hooks.json", json!({"version":1, "hooks":{
        "userPromptSubmitted":[hook("UserPromptSubmit")], "agentStop":[hook("Stop")]
    }}))
}

fn version(text: &str) -> Option<Release> {
    let found = regex::Regex::new(r"(\d+)\.(\d+)\.(\d+)").ok()?.captures(text)?;
    let part = |i: usize| found[i].parse().ok();
    Some((part(1)?, part(2)?, part(3)?))
}

// Copilot replaces its own package behind an unchanged launcher. Remember only
// a sufficient release, so an update takes effect without restarting Vimber.
fn recent(program: &Path, minimum: Release) -> bool {
    static KNOWN: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());
    let known = || KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    if known().contains(program) {
        return true;
    }
    let mut cmd = std::process::Command::new(program);
    cmd.arg("--version").env_clear().envs(env::login_env()).env("PATH", env::command_path());
    let enough = env::output(&mut cmd, 5)
        .and_then(|bytes| version(&String::from_utf8_lossy(&bytes)))
        .is_some_and(|v| v >= minimum);
    if enough {
        known().insert(program.into());
    }
    enough
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("vc's {{context}} {}", uuid::Uuid::new_v4()));
            fs::create_dir_all(dir.join("hooks")).unwrap();
            Self(dir)
        }
        fn write(&self, name: &str, text: &str) -> PathBuf {
            let path = self.0.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, text).unwrap();
            path
        }
        fn prepare(&self, agent: &str, vars: &[(&str, &Path)]) -> Option<Attached> {
            let vars = vars.iter().map(|(k, v)| (k.to_string(), v.display().to_string())).collect();
            prepare(agent, &self.0, "card", &self.0, &vars)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn marks_from_earlier_releases_are_not_evidence_for_newly_supported_clis() {
        assert_eq!(["claude", "codex", "droid", "pi"].map(|id| context_version(id, true)), [1; 4]);
        assert_eq!(["qwen", "copilot", "opencode", "mimo"].map(|id| context_version(id, true)), [2; 4]);
        assert_eq!(["kimi", "gemini", "zcode"].map(|id| context_version(id, true)), [3; 3]);
        assert_eq!(["claude", "qwen", "custom"].map(|id| context_version(id, false)), [0; 3]);
    }

    #[test]
    fn copilot_plugin_runs_the_worker_from_a_folder_with_quotes_and_spaces() {
        let t = Temp::new();
        let script = t.write("hooks/vc-turn.sh", "#!/bin/sh\nprintf %s \"$1\"\n");
        fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
        let dir = t.0.join("hooks/copilot");
        for _ in 0..2 {
            write_copilot_plugin(&dir, &script).unwrap();
        }
        let read = |name: &str| serde_json::from_slice::<Value>(&fs::read(dir.join(name)).unwrap()).unwrap();
        assert_eq!(read("plugin.json")["name"], "vimber-context");
        let config = read("hooks.json");
        for (key, expected) in [("userPromptSubmitted", "UserPromptSubmit"), ("agentStop", "Stop")] {
            let cmd = config["hooks"][key][0]["bash"].as_str().unwrap();
            let out = std::process::Command::new("/bin/bash").arg("-c").arg(cmd).output().unwrap();
            assert_eq!(out.stdout, expected.as_bytes());
        }
    }

    #[test]
    fn live_instruction_files_are_named_per_card_and_never_replace_the_users_value() {
        let t = Temp::new();
        for (agent, name) in [("opencode", "OPENCODE_CONFIG_CONTENT"), ("mimo", "MIMOCODE_CONFIG_CONTENT")] {
            let out = t.prepare(agent, &[]).unwrap();
            assert!(out.args.is_empty());
            assert_eq!(out.vars[0].0, name);
            let value: Value = serde_json::from_str(&out.vars[0].1).unwrap();
            assert_eq!(value["instructions"], json!([t.0.join("context/card/*.md")]));
            let plugin = url::Url::parse(value["plugin"][0].as_str().unwrap()).unwrap();
            assert_eq!(plugin.to_file_path().unwrap(), t.0.join("hooks/terminal-status.mjs"));
            assert_eq!(t.prepare(agent, &[(name, Path::new(r#"{"provider":{}}"#))]), None);
        }
    }

    #[test]
    fn qwen_keeps_existing_defaults_and_refuses_a_file_it_cannot_understand() {
        let t = Temp::new();
        let name = "QWEN_CODE_SYSTEM_DEFAULTS_PATH";
        let read = |out: Attached| {
            assert_eq!(out.vars[0].0, name);
            serde_json::from_slice::<Value>(&fs::read(&out.vars[0].1).unwrap()).unwrap()
        };
        let missing = t.0.join("missing/settings.json");
        let fresh = read(t.prepare("qwen", &[("QWEN_CODE_SYSTEM_SETTINGS_PATH", &missing)]).unwrap());
        for event in ["UserPromptSubmit", "Stop", "StopFailure"] {
            let command = fresh["hooks"][event][0]["hooks"][0]["command"].as_str().unwrap();
            assert_eq!(command, format!("{} {event}", shell_path(&t.0.join("hooks/vc-turn.sh"))));
        }

        let own = r#"{"ui":{"theme":"x"},"hooks":{"UserPromptSubmit":[{"hooks":[]}],"Stop":[{"hooks":[]}]}}"#;
        let base = t.write("admin/system-defaults.json", own);
        for vars in [[(name, base.as_path())], [("QWEN_CODE_SYSTEM_SETTINGS_PATH", &t.0.join("admin/settings.json"))]] {
            // Launching twice must not stack a second copy of the hook.
            t.prepare("qwen", &vars).unwrap();
            let merged = read(t.prepare("qwen", &vars).unwrap());
            assert_eq!(merged["ui"]["theme"], "x");
            assert_eq!(merged["hooks"]["Stop"].as_array().unwrap().len(), 2);
            assert_eq!(merged["hooks"]["Stop"][0], json!({"hooks":[]}));
            assert_eq!(merged["hooks"]["UserPromptSubmit"].as_array().unwrap().len(), 2);
        }
        assert_eq!(fs::read_to_string(&base).unwrap(), own);
        for bad in ["// comment\n{}", "[]", r#"{"disableAllHooks":true}"#, r#"{"hooks":[]}"#, r#"{"hooks":{"UserPromptSubmit":{}}}"#] {
            fs::write(&base, bad).unwrap();
            assert_eq!(t.prepare("qwen", &[(name, &base)]), None, "{bad}");
        }
    }

    #[test]
    fn clis_without_a_launch_option_need_the_documented_hook_in_the_users_config() {
        let t = Temp::new();
        let moved = t.0.join("moved");
        for (agent, var, config) in [
            ("kimi", "KIMI_CODE_HOME", ".kimi-code/config.toml"),
            ("gemini", "GEMINI_CLI_HOME", ".gemini/settings.json"),
            ("zcode", "ZCODE_STORAGE_DIR", ".zcode/cli/config.json"),
        ] {
            assert_eq!(t.prepare(agent, &[]), None);
            let path = t.write(config, "some other hook");
            assert_eq!(t.prepare(agent, &[]), None);
            let readme = include_str!("../../../README.md").split("#### Add the hook once").nth(1).unwrap();
            let config = readme.split(config).nth(1).unwrap().split("```").nth(1).unwrap().split_once('\n').unwrap().1;
            fs::write(&path, config).unwrap();
            assert_eq!(t.prepare(agent, &[]), Some(Attached::default()));
            assert_eq!(t.prepare(agent, &[(var, &moved)]), None);
            for bad in [
                config.replace("vc-consensus.sh", "vc-consensus.sh.old"),
                config.replace("exec ", "echo "),
                config.replace(&format!("!= {agent}"), "!= other"),
                config.replace(if agent == "gemini" { "BeforeAgent" } else { "UserPromptSubmit" }, "Stop"),
            ] {
                fs::write(&path, bad).unwrap();
                assert_eq!(t.prepare(agent, &[]), None, "{agent}");
            }
        }
        for agent in ["grok", "aider", "dsh", "devin", "cursor-agent", "crush", "custom"] {
            assert_eq!(t.prepare(agent, &[]), None);
        }
    }

    #[test]
    fn an_inactive_hook_or_a_mention_of_the_script_is_not_an_attachment() {
        let t = Temp::new();
        let command = r#"exec "$VC_STATUS_DIR/../hooks/vc-consensus.sh""#;
        let kimi = ".kimi-code/config.toml";
        let entry = format!("[[hooks]]\nevent = 'UserPromptSubmit'\ncommand = '{command}'\n");
        for text in [format!("# {command}"), format!("description = '{command}'"), format!("{entry}enabled = false"), format!("{entry}[invalid")] {
            t.write(kimi, &text);
            assert_eq!(t.prepare("kimi", &[]), None);
        }
        t.write(kimi, &format!("[[hooks]]\nevent = 'Stop'\ncommand = 'true'\n{entry}"));
        assert!(t.prepare("kimi", &[]).is_some());
        let group = json!([{"hooks":[{"type":"command", "name":"test", "command":command}]}]);
        for (agent, file) in [("gemini", ".gemini/settings.json"), ("zcode", ".zcode/cli/config.json")] {
            let (config, pointer) = if agent == "gemini" {
                (json!({"hooks":{"BeforeAgent":group}}), "/hooks/BeforeAgent/0/hooks/0")
            } else {
                (json!({"hooks":{"enabled":true, "events":{"UserPromptSubmit":group}}}), "/hooks/events/UserPromptSubmit/0/hooks/0")
            };
            let check = |cfg: &Value, expected| {
                t.write(file, &cfg.to_string());
                assert_eq!(t.prepare(agent, &[]).is_some(), expected, "{cfg}");
            };
            check(&config, true);
            for (key, value) in [("enabled", json!(false)), ("type", json!("other")), ("async", json!(true)), ("command", json!("true"))] {
                let mut bad = config.clone();
                let hook = bad.pointer_mut(pointer).unwrap();
                hook["description"] = json!(command);
                hook[key] = value;
                check(&bad, false);
            }
            let mut disabled = config;
            if agent == "gemini" {
                disabled["hooksConfig"] = json!({"disabled":["other", "test"]});
                check(&disabled, false);
                disabled["hooksConfig"] = json!({"enabled":false});
            } else {
                disabled["hooks"]["enabled"] = json!(false);
            }
            check(&disabled, false);
        }
    }

    #[test]
    fn an_old_release_is_checked_again_and_a_reused_name_is_never_run() {
        let t = Temp::new();
        let cli = |text: &str| {
            let path = t.write("bin/copilot", &format!("#!/bin/sh\necho run >> \"{}\"\necho '{text}'\n", t.0.join("runs").display()));
            fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
            path
        };
        let runs = || fs::read_to_string(t.0.join("runs")).unwrap_or_default().lines().count();
        let program = cli("GitHub Copilot CLI 1.0.110.");
        assert_eq!(attach("copilot", &program, &t.0, "card"), None);
        assert_eq!(attach("copilot", &program, &t.0, "card"), None);
        assert_eq!(runs(), 2);
        cli("GitHub Copilot CLI 1.0.111.\nRun copilot update to check for updates.");
        for _ in 0..2 {
            let out = attach("copilot", &program, &t.0, "card").unwrap();
            assert_eq!(out.args, ["--plugin-dir".to_string(), t.0.join("hooks/copilot").display().to_string()]);
            assert!(out.vars.is_empty());
        }
        assert_eq!(runs(), 3);
        assert_eq!(attach("qwen", &program, &t.0, "card"), None);
        assert_eq!(runs(), 3);
        assert_eq!(version("unknown"), None);
    }

    #[test]
    fn required_releases_match_both_readmes() {
        for guide in [include_str!("../../../README.md"), include_str!("../../../README.zh-CN.md")] {
            for (agent, name) in [("copilot", "GitHub Copilot"), ("qwen", "Qwen Code"), ("opencode", "OpenCode")] {
                let row = guide.lines().find(|line| line.starts_with(&format!("| {name} |"))).unwrap();
                assert!(minimum(agent).is_some() && minimum(agent) == version(row), "{row}");
            }
        }
        assert_eq!(["claude", "mimo", "kimi", "custom"].map(minimum), [None; 4]);
    }
}
