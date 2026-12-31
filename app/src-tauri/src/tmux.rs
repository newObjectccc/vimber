use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

use crate::env;

/// How long an editor's processes get to exit by themselves.
const GRACE: Duration = Duration::from_secs(3);

const CONFIG: &str = r#"# Private tmux server for Vimber. The user's own tmux and ~/.tmux.conf are untouched.
set -g status off
set -g prefix None
set -g mouse on
set -g default-terminal "tmux-256color"
# sync: without it the cursor flickers whenever a program redraws, e.g. an LSP spinner.
# The fixed index keeps reloading this file from appending duplicates.
set -s "terminal-features[10]" "xterm-256color:RGB:extkeys:sync:sixel"
# A previous Vimber's private server can outlive its login environment.
# Use the current client's proxy settings for each new session, including
# removal of an old proxy. Only variable names belong in this file and argv.
set -g "update-environment[100]" http_proxy
set -g "update-environment[101]" https_proxy
set -g "update-environment[102]" all_proxy
set -g "update-environment[103]" no_proxy
set -g "update-environment[104]" HTTP_PROXY
set -g "update-environment[105]" HTTPS_PROXY
set -g "update-environment[106]" ALL_PROXY
set -g "update-environment[107]" NO_PROXY
set -g extended-keys on
# tmux 3.2–3.4 use their default extended-key format.
set -gq extended-keys-format csi-u
set -g escape-time 10
set -g history-limit 20000
set -g focus-events on
set -gq allow-passthrough on
set -g remain-on-exit on
set -g window-size latest
set -g set-clipboard on
setw -g mode-keys vi
bind -T copy-mode-vi v send -X begin-selection
bind -T copy-mode-vi y send -X copy-pipe-and-cancel pbcopy
bind -T copy-mode-vi MouseDragEnd1Pane send -X copy-pipe-and-cancel pbcopy
bind -T copy-mode-vi Escape send -X cancel
"#;

fn config() -> String {
    #[cfg(target_os = "linux")]
    {
        // tmux starts the pipe inside the session. Resolve the display there
        // so reconnecting a Wayland or X11 desktop keeps copy mode useful.
        CONFIG.replace("pbcopy", r#"'if [ -n "$WAYLAND_DISPLAY" ] && command -v wl-copy >/dev/null; then wl-copy; else xclip -selection clipboard -in >/dev/null; fi'"#)
    }
    #[cfg(target_os = "macos")]
    { CONFIG.to_owned() }
}

#[derive(Debug, PartialEq, Eq)]
pub enum PaneState {
    Missing,
    Live,
    Dead,
}

pub struct Tmux {
    pub socket: String,
    pub conf: PathBuf,
}

// Only look for an embedded executable inside the running app. Never run a
// file from a neighboring checkout, the data directory or a plugin package.
#[cfg(any(target_os = "macos", test))]
fn bundled_tmux(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    if !macos.ends_with("Contents/MacOS") {
        return None;
    }
    let helper = macos.parent()?.join("Helpers/tmux");
    if helper.symlink_metadata().ok()?.is_file() && env::executable(&helper) {
        Some(helper)
    } else {
        None
    }
}

impl Tmux {
    pub fn new(home: &Path) -> Self {
        let conf = home.join("tmux.conf");
        let _ = fs::write(&conf, config());
        let socket = std::env::var("VIM_CANVAS_SOCKET").unwrap_or_else(|_| "vimcanvas".into());
        let tmux = Tmux { socket, conf };
        // A server left over from an earlier launch only read the file it started
        // with. This fails, harmlessly, when no server is running.
        let _ = tmux.run(&["source-file", &tmux.conf.display().to_string()]);
        tmux
    }

    pub fn bin() -> Result<PathBuf, String> {
        #[cfg(target_os = "linux")]
        return env::which("tmux").ok_or_else(|| crate::language::text(
            "Install tmux 3.2 or newer with your Linux package manager, then reopen Vimber.",
            "请先用 Linux 软件包管理器安装 tmux 3.2 或更新版本，再重新打开 Vimber。",
        ).into());
        // Keep using the user's client for existing private tmux servers.
        #[cfg(target_os = "macos")]
        env::which("tmux")
            .or_else(|| bundled_tmux(&std::env::current_exe().ok()?))
            .ok_or_else(|| crate::language::text("Install Vimber Full or run brew install tmux", "请使用 Vimber 完整版，或执行 brew install tmux").into())
    }

    // Probe on startup and explicit rescans, never for each polling command.
    pub fn check() -> Result<(), String> {
        let _path = Self::bin()?;
        #[cfg(target_os = "linux")]
        if !env::output(Command::new(&_path).arg("-V"), 2)
            .is_some_and(|out| compatible(&String::from_utf8_lossy(&out)))
        {
            return Err(crate::language::text(
                "Vimber requires tmux 3.2 or newer. Update tmux, then rescan.",
                "Vimber 需要 tmux 3.2 或更新版本。请更新 tmux 后重新检测。",
            ).into());
        }
        Ok(())
    }

    pub fn base_args(&self) -> Vec<String> {
        vec![
            "-u".into(),
            "-L".into(),
            self.socket.clone(),
            "-f".into(),
            self.conf.display().to_string(),
        ]
    }

    pub fn command(&self) -> Result<Command, String> {
        let mut cmd = Command::new(Self::bin()?);
        cmd.args(self.base_args()).env_clear().envs(env::login_env());
        Ok(cmd)
    }

    pub fn run(&self, args: &[&str]) -> Result<String, String> {
        let out = self.command()?.args(args).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    }

    // A stopped server is normal after reboot. Other tmux errors must not
    // turn every live card into "saved" or report a successful shutdown.
    pub fn if_running(&self, args: &[&str]) -> Result<String, String> {
        match self.run(args) {
            Err(e)
                if e.starts_with("no server running")
                    || e.starts_with("can't find session:")
                    || (e.starts_with("error connecting to ") && e.ends_with("(No such file or directory)")) =>
            {
                Ok(String::new())
            }
            result => result,
        }
    }

    /// `=` makes tmux match the name exactly, so `vc-a` never matches `vc-a-nvim`.
    pub fn state(&self, name: &str) -> Result<PaneState, String> {
        let output = self.if_running(&["list-panes", "-t", &format!("={name}:"), "-F", "#{pane_dead}"])?;
        match output.trim() {
            "" => Ok(PaneState::Missing),
            "0" => Ok(PaneState::Live),
            "1" => Ok(PaneState::Dead),
            _ => Err(crate::tr_format!("Can’t verify whether tmux session {name} is running", "无法确认 tmux 会话 {name} 的运行状态")),
        }
    }

    pub fn kill(&self, name: &str) -> Result<(), String> {
        let started = self.editor_processes(Some(name))?;
        self.if_running(&["kill-session", "-t", &format!("={name}")])?;
        reap(started);
        Ok(())
    }

    pub fn kill_server(&self) -> Result<(), String> {
        let started = self.editor_processes(None)?;
        self.if_running(&["kill-server"])?;
        reap(started);
        Ok(())
    }

    /// Everything running under live nvim sessions (`-nvim`). Hanging up the pane
    /// does not reach the workers that language servers fork: Tailwind's keep
    /// running at up to 1.5 GB each, and once nvim is gone nothing links them to it.
    /// Agent sessions are left alone, since servers they started may be wanted.
    fn editor_processes(&self, only: Option<&str>) -> Result<Vec<Process>, String> {
        let panes = self.if_running(&["list-panes", "-a", "-F", "#{pane_dead} #{pane_pid} #{session_name}"])?;
        let roots: Vec<i32> = panes
            .lines()
            .filter_map(|line| {
                let mut fields = line.splitn(3, ' ');
                let (dead, pid, session) = (fields.next()?, fields.next()?, fields.next()?);
                // A dead pane's pid may belong to an unrelated process by now.
                let wanted = dead == "0" && session.ends_with("-nvim") && only.is_none_or(|name| name == session);
                if wanted { pid.parse().ok() } else { None }
            })
            .collect();
        Ok(if roots.is_empty() { Vec::new() } else { descendants(&roots) })
    }

    pub fn spawn(
        &self,
        name: &str,
        cwd: &str,
        vars: &[(&str, String)],
        argv: &[String],
        keep_after_exit: bool,
    ) -> Result<(), String> {
        let mut cmd = self.command()?;
        cmd.args(["new-session", "-d", "-s", name, "-c", cwd, "-x", "160", "-y", "45"]);
        // tmux takes the first pane's PATH from its client, even overriding
        // a new-session -e PATH. CLI shims need the same PATH as discovery.
        cmd.env("PATH", env::command_path());
        for (k, v) in vars {
            cmd.arg("-e").arg(format!("{k}={v}"));
        }
        // A single tmux shell-command is parsed as shell text. Even a path
        // containing spaces must be passed as an executable, not a script.
        cmd.arg("--");
        if argv.len() == 1 {
            cmd.arg("/usr/bin/env");
        }
        cmd.args(argv);
        if !keep_after_exit {
            // Same tmux invocation, so the option is in place before the program can exit.
            cmd.args([
                ";",
                "set-option",
                "-w",
                "-t",
                &format!("={name}:"),
                "remain-on-exit",
                "off",
            ]);
        }
        let out = cmd.output().map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    }
}

#[cfg(any(target_os = "linux", test))]
fn compatible(output: &str) -> bool {
    let Some(version) = output.trim().strip_prefix("tmux ") else { return false };
    let Some((major, minor)) = version.trim_start_matches("next-").split_once('.') else { return false };
    let minor = minor.split(|c: char| !c.is_ascii_digit()).next().unwrap_or("");
    matches!((major.parse::<u32>(), minor.parse::<u32>()), (Ok(a), Ok(b)) if (a, b) >= (3, 2))
}

/// The start time tells a process apart from a later one that reuses its pid.
#[derive(Clone)]
struct Process {
    pid: i32,
    parent: i32,
    started: String,
}

fn processes() -> Vec<Process> {
    let Ok(out) = Command::new("/bin/ps").args(["-A", "-o", "pid=,ppid=,stat=,lstart="]).env("LC_ALL", "C").output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let pid = fields.next()?.parse().ok()?;
            let parent = fields.next()?.parse().ok()?;
            // A minimal Linux init may not reap a terminated orphan right
            // away. It has already exited and cannot receive any signals.
            if fields.next()?.starts_with('Z') { return None; }
            Some(Process {
                pid,
                parent,
                started: fields.collect::<Vec<_>>().join(" "),
            })
        })
        .collect()
}

/// The roots and everything they started.
fn descendants(roots: &[i32]) -> Vec<Process> {
    let all = processes();
    let mut found: Vec<Process> = all.iter().filter(|p| roots.contains(&p.pid)).cloned().collect();
    let mut next = 0;
    while next < found.len() {
        let parent = found[next].pid;
        found.extend(all.iter().filter(|p| p.parent == parent).cloned());
        next += 1;
    }
    found
}

fn still_running(wanted: &[Process]) -> Vec<i32> {
    let mut alive = processes();
    alive.retain(|p| wanted.iter().any(|w| w.pid == p.pid && w.started == p.started));
    alive.into_iter().map(|p| p.pid).collect()
}

/// Waits in the background, then kills whatever has not exited.
fn reap(started: Vec<Process>) {
    if started.is_empty() {
        return;
    }
    thread::spawn(move || {
        let deadline = Instant::now() + GRACE;
        while Instant::now() < deadline {
            if still_running(&started).is_empty() {
                return;
            }
            thread::sleep(Duration::from_millis(200));
        }
        for pid in still_running(&started) {
            // SAFETY: kill(2) only takes integers and reports failure by return value.
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tmux_version_recognizes_distribution_releases() {
        for v in ["tmux 3.2", "tmux 3.3a\n", "tmux next-3.8", "tmux 4.0"] {
            assert!(compatible(v));
        }
        for v in ["", "tmux 2.9", "tmux 3.1c", "tmux 3.x", "other 3.5"] {
            assert!(!compatible(v));
        }
    }

    #[test]
    fn embedded_client_is_only_a_regular_executable_in_the_app() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let contents = dir.join("My Vimber.app/Contents");
        let exe = contents.join("MacOS/Vimber");
        let binary = contents.join("Helpers/tmux");
        fs::create_dir_all(binary.parent().unwrap()).unwrap();
        assert_eq!(bundled_tmux(&exe), None);
        symlink("/bin/sh", &binary).unwrap();
        assert_eq!(bundled_tmux(&exe), None);
        fs::remove_file(&binary).unwrap();
        fs::write(&binary, "").unwrap();
        assert_eq!(bundled_tmux(&exe), None);
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(bundled_tmux(&contents.join("bin/Vimber")), None);
        assert_eq!(bundled_tmux(&exe), Some(binary));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reused_server_passes_the_current_proxy_and_unsets_stale_values() {
        let id = uuid::Uuid::new_v4();
        let home = std::env::temp_dir().join(format!("vc-proxy-{id}"));
        fs::create_dir_all(&home).unwrap();
        let tmux = Tmux {
            socket: format!("vc-proxy-{id}"),
            conf: home.join("tmux.conf"),
        };
        let keys = [
            "http_proxy",
            "https_proxy",
            "all_proxy",
            "no_proxy",
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "NO_PROXY",
        ];
        // Start a server from the previous app with a stale uppercase proxy.
        fs::write(&tmux.conf, "").unwrap();
        let launch = |name: &str, settings: &[(&str, &str)]| {
            let mut client = tmux.command().unwrap();
            for key in keys {
                client.env_remove(key);
            }
            for (key, value) in settings {
                client.env(key, value);
            }
            client
                .args(["new-session", "-d", "-s", name, "--", "/bin/sleep", "30"])
                .status()
                .unwrap()
                .success()
        };
        assert!(launch("old", &[("HTTPS_PROXY", "old")]));
        fs::write(&tmux.conf, config()).unwrap();
        for _ in 0..2 {
            tmux.run(&["source-file", tmux.conf.to_str().unwrap()]).unwrap();
        }
        // Even a failed assertion should let the test server exit after sleep.
        tmux.run(&["set-option", "-g", "remain-on-exit", "off"]).unwrap();
        let options = tmux.run(&["show-options", "-g", "update-environment"]).unwrap();
        assert!(options.contains("SSH_AUTH_SOCK"));
        for key in keys {
            assert_eq!(options.split_whitespace().filter(|v| *v == key).count(), 1);
        }
        let settings = keys.map(|key| {
            (
                key,
                if key.starts_with("no_") || key.starts_with("NO_") {
                    "localhost,127.0.0.1"
                } else {
                    "http://127.0.0.1:4567"
                },
            )
        });
        assert!(launch("current", &settings));
        assert!(launch("off", &[]));
        let session = |name: &str, key: &str| {
            tmux.run(&["show-environment", "-t", name, key])
                .unwrap()
                .trim()
                .to_owned()
        };
        for (key, value) in settings {
            assert_eq!(session("current", key), format!("{key}={value}"));
            assert_eq!(session("off", key), format!("-{key}"));
        }
        assert_eq!(
            tmux.run(&["show-environment", "-g", "HTTPS_PROXY"]).unwrap().trim(),
            "HTTPS_PROXY=old"
        );
        tmux.kill_server().unwrap();
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn closing_nvim_sessions_takes_the_workers_that_ignore_the_hangup() {
        let id = std::process::id();
        let home = std::env::temp_dir().join(format!("vc-tmux-test-{id}"));
        fs::create_dir_all(&home).unwrap();
        let tmux = Tmux { socket: format!("vc-test-{id}"), conf: home.join("tmux.conf") };
        fs::write(&tmux.conf, config()).unwrap();

        // Stands in for an editor whose language server forked a worker.
        let worker = |name: &str| {
            let script = "/bin/sh -c 'trap \"\" HUP; exec sleep 60' & wait";
            let argv = ["/bin/sh", "-c", script].map(String::from);
            tmux.spawn(name, "/", &[], &argv, false).unwrap();
            thread::sleep(Duration::from_millis(500));
            let pane = tmux.run(&["list-panes", "-t", &format!("={name}:"), "-F", "#{pane_pid}"]).unwrap();
            let pane: i32 = pane.trim().parse().unwrap();
            let mut tree = descendants(&[pane]);
            tree.retain(|p| p.pid != pane);
            assert_eq!(tree.len(), 1, "{name}");
            tree
        };
        let (card, agent, other) = (worker("vc-a-nvim"), worker("vc-a"), worker("vc-b-nvim"));
        let settle = || thread::sleep(GRACE + Duration::from_secs(1));

        tmux.kill("vc-a-nvim").unwrap();
        tmux.kill("vc-a").unwrap();
        settle();
        assert!(still_running(&card).is_empty(), "nvim worker survived");
        assert_eq!(still_running(&agent).len(), 1, "agent processes are not ours to kill");
        assert_eq!(still_running(&other).len(), 1, "another card was touched");

        tmux.kill_server().unwrap();
        settle();
        assert!(still_running(&other).is_empty(), "nvim worker survived shutdown");

        // Nothing left to stop is not an error.
        tmux.kill("vc-a-nvim").unwrap();
        tmux.kill_server().unwrap();
        for pid in still_running(&agent) {
            // SAFETY: as above.
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
        fs::remove_dir_all(home).unwrap();
    }
}
