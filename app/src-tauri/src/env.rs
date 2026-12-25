use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;

/// Apps started from Finder get a bare environment, so agents, proxies and the
/// user's PATH are read from a login shell the same way a new terminal would.
pub fn login_env() -> &'static HashMap<String, String> {
    static ENV: OnceLock<HashMap<String, String>> = OnceLock::new();
    ENV.get_or_init(capture)
}

pub fn home_dir() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

pub fn which(name: &str) -> Option<PathBuf> {
    if name.contains('/') {
        let p = PathBuf::from(name);
        return p.is_file().then_some(p);
    }
    login_env()
        .get("PATH")?
        .split(':')
        .map(|dir| PathBuf::from(dir).join(name))
        .find(|p| p.is_file())
}

fn capture() -> HashMap<String, String> {
    const MARK: &[u8] = b"__VC_ENV__\0";
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut cmd = Command::new(&shell);
    cmd.env_clear();
    for key in ["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "SSH_AUTH_SOCK"] {
        if let Ok(value) = std::env::var(key) {
            cmd.env(key, value);
        }
    }
    cmd.env("TERM", "xterm-256color")
        .args(["-ilc", "printf '__VC_ENV__\\0'; /usr/bin/env -0"])
        .stdin(Stdio::null())
        .stderr(Stdio::null());

    let mut map = HashMap::new();
    if let Ok(out) = cmd.output() {
        let bytes = out.stdout;
        if let Some(at) = bytes.windows(MARK.len()).position(|w| w == MARK) {
            for entry in bytes[at + MARK.len()..].split(|&b| b == 0) {
                if let Some(eq) = entry.iter().position(|&b| b == b'=') {
                    map.insert(
                        String::from_utf8_lossy(&entry[..eq]).into_owned(),
                        String::from_utf8_lossy(&entry[eq + 1..]).into_owned(),
                    );
                }
            }
        }
    }
    if !map.contains_key("PATH") {
        map = std::env::vars().collect();
        let path = map.get("PATH").cloned().unwrap_or_default();
        map.insert("PATH".into(), format!("{path}:/opt/homebrew/bin:/usr/local/bin"));
    }
    for key in ["TMUX", "TMUX_PANE", "SHLVL", "_", "OLDPWD", "PWD"] {
        map.remove(key);
    }
    map.entry("LANG".into()).or_insert_with(|| "zh_CN.UTF-8".into());
    map.insert("TERM".into(), "xterm-256color".into());
    map.insert("COLORTERM".into(), "truecolor".into());
    map
}
