use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::env;

const CONFIG: &str = r#"# Private tmux server for vim-canvas. The user's own tmux and ~/.tmux.conf are untouched.
set -g status off
set -g prefix None
set -g mouse on
set -g default-terminal "tmux-256color"
# sync: without it the cursor flickers whenever a program redraws, e.g. an LSP spinner.
# The fixed index keeps reloading this file from appending duplicates.
set -s "terminal-features[10]" "xterm-256color:RGB:extkeys:sync:sixel"
set -g extended-keys on
set -g extended-keys-format csi-u
set -g escape-time 10
set -g history-limit 20000
set -g focus-events on
set -g allow-passthrough on
set -g remain-on-exit on
set -g window-size latest
set -g set-clipboard on
setw -g mode-keys vi
bind -T copy-mode-vi v send -X begin-selection
bind -T copy-mode-vi y send -X copy-pipe-and-cancel pbcopy
bind -T copy-mode-vi MouseDragEnd1Pane send -X copy-pipe-and-cancel pbcopy
bind -T copy-mode-vi Escape send -X cancel
"#;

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

impl Tmux {
    pub fn new(home: &Path) -> Self {
        let conf = home.join("tmux.conf");
        let _ = fs::write(&conf, CONFIG);
        let socket = std::env::var("VIM_CANVAS_SOCKET").unwrap_or_else(|_| "vimcanvas".into());
        let tmux = Tmux { socket, conf };
        // A server left over from an earlier launch only read the file it started
        // with. This fails, harmlessly, when no server is running.
        let _ = tmux.run(&["source-file", &tmux.conf.display().to_string()]);
        tmux
    }

    pub fn bin() -> Result<PathBuf, String> {
        env::which("tmux").ok_or_else(|| "找不到 tmux（brew install tmux）".into())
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
            _ => Err(format!("无法确认 tmux 会话 {name} 的运行状态")),
        }
    }

    pub fn kill(&self, name: &str) -> Result<(), String> {
        self.if_running(&["kill-session", "-t", &format!("={name}")])
            .map(|_| ())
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
