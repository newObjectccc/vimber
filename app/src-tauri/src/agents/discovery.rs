//! Passive local discovery. A new terminal integration needs an audited
//! executable name and argv, never an inventory of (or probes into) the PATH.
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use super::{env, Agent};

// CLI name (also the card ID), suggested key, display name, extra bin directory.
// Keep keys stable across installs. Explicit agents.json bindings win.
const PRESETS: &[(&str, &str, &str, &str)] = &[
    ("kimi", "k", "Kimi Code", ".kimi-code/bin"),
    ("zcode", "z", "ZCode", ".zcode/bin"),
    ("dsh", "s", "DeepSeek Harness", ".dsh/bin"),
    ("mimo", "m", "MiMo Code", ".mimocode/bin"),
    ("devin", "v", "Devin", ""),
    ("opencode", "o", "OpenCode", ".opencode/bin"),
    ("copilot", "h", "GitHub Copilot", ""),
    // The generic `agent` is also installed by other CLIs, including Grok.
    ("cursor-agent", "u", "Cursor Agent", ""),
    ("crush", "r", "Crush", ""),
    ("gemini", "e", "Gemini CLI", ""),
    ("qwen", "w", "Qwen Code", ""),
    ("aider", "a", "Aider", ""),
];

// A terminal that can run tools but has no trusted non-exiting prompt option
// is opened normally. The user supplies its initial instruction exactly once.
pub(crate) const MANUAL_PICKUP: &str = "manual";
pub(crate) fn manual_pickup(id: &str) -> bool {
    matches!(id, "kimi" | "zcode" | "dsh" | "crush")
}

const DEVIN: &str = "Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin";
fn msg_needs_tui() -> &'static str {
    crate::language::text("Found dsh. Install the terminal profile and check that dsh tui runs.", "已找到 dsh。请先安装终端配置，确认 dsh tui 可运行。")
}

pub fn unavailable(id: &str) -> String {
    if id == "dsh" {
        crate::language::text("DeepSeek Harness wasn’t detected. Check your dsh installation or set the command in agents.json.", "没有识别到 DeepSeek Harness。请检查 dsh 的来源，或在 agents.json 中指定命令").into()
    } else if PRESETS.iter().any(|p| p.0 == id) {
        crate::tr_format!("No executable found for {id}. Check its installation path, press o and refresh with Ctrl+R.", "未找到可执行的 {id}，请检查安装路径，按 o 后用 Ctrl+R 刷新")
    } else {
        crate::tr_format!("Unknown agent · {id}", "未知的 agent：{id}")
    }
}

// `dsh` also names an unrelated distributed shell. Recognize the official
// package, symlinks and launcher shims without executing an unknown command.
fn deepseek(path: &Path) -> bool {
    let identified = |s: &str| {
        s.contains("@deepseek-ai/dsh")
            || s.contains("deepseek-harness")
            || s.contains("deepseek_harness")
            || s.contains("DeepSeek Harness")
    };
    if fs::canonicalize(path).is_ok_and(|p| identified(&p.to_string_lossy())) {
        return true;
    }
    let mut buf = [0; 4096];
    fs::File::open(path)
        .and_then(|mut file| file.read(&mut buf))
        .is_ok_and(|n| identified(&String::from_utf8_lossy(&buf[..n])))
}

pub(super) fn append(agents: &mut Vec<Agent>) {
    let home = env::home_dir();
    let dsh_home = match env::login_env().get("DSH_HOME").map(|s| s.trim()) {
        None | Some("") => home.join(".dsh"),
        Some(dir) => dir
            .strip_prefix("~/")
            .map_or_else(|| PathBuf::from(dir), |p| home.join(p)),
    };
    scan(
        agents,
        &env::command_path(),
        &home,
        &dsh_home,
        cfg!(target_os = "macos").then_some(Path::new("/Applications")),
    );
}

fn scan(agents: &mut Vec<Agent>, path: &str, home: &Path, dsh_home: &Path, apps: Option<&Path>) {
    let mut dirs = std::env::split_paths(path)
        .filter(|p| p.is_absolute())
        .collect::<Vec<_>>();
    dirs.extend([home.join(".local/bin"), home.join(".bun/bin")]);
    for &(id, key, label, extra) in PRESETS {
        if agents.iter().any(|a| {
            a.id.eq_ignore_ascii_case(id)
                || a.command
                    .first()
                    .and_then(|p| Path::new(p).file_name())
                    .is_some_and(|name| name == id)
        }) {
            continue;
        }
        let candidates = dirs
            .iter()
            .map(|dir| dir.join(id))
            .chain((!extra.is_empty()).then(|| home.join(extra).join(id)))
            .chain(apps.filter(|_| id == "devin").into_iter().flat_map(|apps| [
                home.join("Applications").join(DEVIN), apps.join(DEVIN)
            ]));
        let Some(exe) = candidates
            .filter(|p| env::executable(p))
            .find(|p| id != "dsh" || deepseek(p))
        else {
            continue;
        };
        let Some(exe) = exe.to_str() else { continue };
        let mut command = vec![exe.to_string()];
        let mut issue = None;
        if id == "dsh" {
            command.push("tui".into());
            // A bare dsh may launch a web profile. Only start the user's TUI.
            if dsh_home.is_absolute() && !dsh_home.join("profiles/tui").is_dir() {
                issue = Some(msg_needs_tui());
            }
        }
        let key = if agents.iter().any(|a| a.key == key) { "" } else { key };
        agents.push(Agent {
            id: id.into(),
            key: key.into(),
            detected: Some(label),
            station_prompt: match id {
                "opencode" | "mimo" => Some("--prompt"),
                "copilot" => Some("--interactive"),
                "gemini" | "qwen" => Some("--prompt-interactive"),
                "devin" | "cursor-agent" => Some("--"),
                id if manual_pickup(id) => Some(MANUAL_PICKUP),
                // Aider has no verified autonomous wait/report loop.
                _ => None,
            },
            available: issue.is_none(),
            issue,
            command,
            resume: vec![],
        });
    }
}

#[cfg(test)]
mod tests {
    use super::super::{configured, launch, write_hooks, Variant};
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("cli '{{id}}' {}", uuid::Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
        fn exe(&self, relative: &str, line: &str) -> PathBuf {
            let p = self.0.join(relative);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, format!("#!/bin/sh\n# {line}\ntouch \"$(dirname \"$0\")/probed\"\n")).unwrap();
            fs::set_permissions(&p, fs::Permissions::from_mode(0o700)).unwrap();
            p
        }
        fn scan(&self) -> Vec<Agent> {
            let mut agents = vec![];
            let path = format!(
                ":.:relative:{}:{}",
                self.0.join("bin").display(),
                self.0.join("next dir").display()
            );
            scan(
                &mut agents,
                &path,
                &self.0,
                &self.0.join("custom-dsh"),
                Some(&self.0.join("System Apps")),
            );
            agents
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn interactive_presets_are_explicit_and_cannot_be_spoofed_by_custom_argv() {
        let t = Temp::new();
        for &(id, _, _, _) in PRESETS {
            t.exe(&format!("bin/{id}"), if id == "dsh" { "@deepseek-ai/dsh" } else { "" });
        }
        fs::create_dir_all(t.0.join("custom-dsh/profiles/tui")).unwrap();
        let supported: Vec<_> = t.scan().into_iter()
            .filter_map(|a| a.station_prompt.map(|flag| (a.id, flag))).collect();
        assert_eq!(supported, [
            ("kimi".to_owned(), "manual"), ("zcode".into(), "manual"), ("dsh".into(), "manual"),
            ("mimo".into(), "--prompt"), ("devin".into(), "--"),
            ("opencode".into(), "--prompt"), ("copilot".into(), "--interactive"),
            ("cursor-agent".into(), "--"), ("crush".into(), "manual"), ("gemini".into(), "--prompt-interactive"),
            ("qwen".into(), "--prompt-interactive"),
        ]);
        let custom: Agent = serde_json::from_value(serde_json::json!({
            "id":"opencode","command":["my-binary"],"detected":"OpenCode","stationPrompt":"--prompt"
        })).unwrap();
        assert!(custom.station_prompt.is_none() && custom.detected.is_none());
        assert!(!t.0.join("bin/probed").exists());
    }

    #[test]
    fn scan_is_passive_uses_path_order_and_checks_fallbacks_again_each_time() {
        let t = Temp::new();
        let alt = t.exe(".kimi-code/bin/kimi", "");
        let real = t.exe("next dir/actual", "");
        let link = t.0.join("next dir/kimi");
        symlink(real, &link).unwrap();
        let first = t.exe("bin/kimi", "");
        t.exe("bin/agent", "");
        t.exe("bin/unknown", "");
        t.exe(".mimocode/bin/mimo", "");
        t.exe(".local/bin/zcode", "");
        t.exe(&format!("System Apps/{DEVIN}"), "");
        fs::create_dir(t.0.join("bin/opencode")).unwrap();
        fs::write(t.0.join("bin/crush"), "non-executable").unwrap();
        symlink("missing", t.0.join("bin/gemini")).unwrap();
        let a = t.scan();
        assert_eq!(
            a.iter().map(|a| &*a.id).collect::<Vec<_>>(),
            ["kimi", "zcode", "mimo", "devin"]
        );
        assert!(a
            .iter()
            .all(|a| a.available && a.detected.is_some() && a.resume.is_empty()));
        assert_eq!(a[0].command, [first.to_str().unwrap()]);
        let hooks = write_hooks(&t.0).unwrap();
        assert_eq!(
            launch(&a[0], None, &t.0, &hooks, Variant::Standard).unwrap(),
            (a[0].command.clone(), None)
        );
        assert!(launch(&a[0], Some("old"), &t.0, &hooks, Variant::Standard).is_err());
        assert!(!t.0.join("bin/probed").exists());
        fs::remove_file(first).unwrap();
        assert_eq!(t.scan()[0].command, [link.to_str().unwrap()]);
        fs::remove_file(link).unwrap();
        assert_eq!(t.scan()[0].command, [alt.to_str().unwrap()]);
        fs::remove_file(alt).unwrap();
        assert!(t.scan().iter().all(|a| a.id != "kimi"));
        let explicit = t.exe("bin/devin", "");
        assert_eq!(t.scan().last().unwrap().command, [explicit.to_str().unwrap()]);
    }

    #[test]
    fn dsh_needs_a_deepseek_launcher_and_a_terminal_profile() {
        let t = Temp::new();
        t.exe("bin/dsh", "distributed shell");
        assert!(t.scan().is_empty());
        let p = t.exe("node_modules/@deepseek-ai/dsh/lib/bin.js", "");
        let link = t.0.join("bin/dsh");
        fs::remove_file(&link).unwrap();
        symlink(p, &link).unwrap();
        let a = t.scan();
        assert!(!a[0].available);
        assert!(a[0].issue.unwrap().contains("dsh tui"));
        let hooks = write_hooks(&t.0).unwrap();
        assert!(launch(&a[0], None, &t.0, &hooks, Variant::Standard).is_err());
        fs::create_dir_all(t.0.join("custom-dsh/profiles/tui")).unwrap();
        assert!(t.scan()[0].available);
        assert_eq!(t.scan()[0].command, [link.to_str().unwrap(), "tui"]);
        fs::remove_file(link).unwrap();
        t.exe("bin/dsh", "from deepseek_harness import main");
        assert!(t.scan()[0].available);
        assert!(!t.0.join("bin/probed").exists());
    }

    #[test]
    fn configured_agents_keep_their_ids_aliases_and_shortcuts() {
        let t = Temp::new();
        for &(id, ..) in PRESETS {
            t.exe(&format!("bin/{id}"), "DeepSeek Harness");
        }
        let file = t.0.join("agents.json");
        fs::write(
            &file,
            r#"[{"id":"kimi","key":"z","command":["/bin/echo","--mine"],"detected":"fake","issue":"fake"},
            {"id":"my-mimo","key":"m","command":["mimo"]}]"#,
        )
        .unwrap();
        let discover = || {
            let (mut a, warning) = configured(&t.0);
            scan(&mut a, t.0.join("bin").to_str().unwrap(), &t.0, &t.0, None);
            (a, warning)
        };
        let (a, warning) = discover();
        assert!(warning.is_none());
        let own = a.iter().find(|a| a.id == "kimi").unwrap();
        assert!(own.detected.is_none() && own.issue.is_none() && own.key == "z");
        assert!(!a.iter().any(|a| a.id == "mimo"));
        assert_eq!(a.iter().find(|a| a.id == "zcode").unwrap().key, "");
        for x in &a {
            assert_eq!(a.iter().filter(|y| y.id == x.id).count(), 1);
            assert!(x.key.is_empty() || a.iter().filter(|y| y.key == x.key).count() == 1);
        }
        fs::write(file, "malformed").unwrap();
        let (a, warning) = discover();
        assert!(warning.is_some());
        assert!(a.iter().any(|a| a.id == "kimi" && a.detected.is_some()));
    }
}
