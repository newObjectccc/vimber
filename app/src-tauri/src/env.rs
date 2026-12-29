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

pub(crate) fn executable(p: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata()
        .is_ok_and(|m| m.is_file() && (m.permissions().mode() & 0o111) != 0)
}

// Keep the startup environment stable. Only an explicit refresh runs the
// login shell again, and only its PATH is used for subsequent launches.
static REFRESHED_PATH: std::sync::RwLock<Option<String>> = std::sync::RwLock::new(None);

pub fn command_path() -> String {
    REFRESHED_PATH.read().unwrap().clone()
        .unwrap_or_else(|| login_env().get("PATH").cloned().unwrap_or_default())
}

pub fn refresh_path() -> Result<(), String> {
    let path = shell_env().remove("PATH").filter(|s| !s.is_empty())
        .ok_or(crate::language::text("Login shell returned no PATH. Kept the original search path.", "登录 Shell 未返回 PATH，已保留原搜索路径"))?;
    *REFRESHED_PATH.write().unwrap() = Some(path);
    Ok(())
}

pub fn which(name: &str) -> Option<PathBuf> {
    if name.contains('/') {
        let p = PathBuf::from(name);
        return executable(&p).then_some(p);
    }
    command_path()
        .split(':')
        .filter(|dir| dir.starts_with('/'))
        .map(|dir| PathBuf::from(dir).join(name))
        .find(|p| executable(p))
        .or_else(|| {
            // The Grok installer may update an interactive shell profile that
            // isn't loaded when Finder launches the app. Prefer PATH above.
            if name != "grok" { return None; }
            let home = home_dir().join(".grok");
            login_env().get("GROK_HOME").map(PathBuf::from)
                .filter(|p| p.is_absolute()).into_iter().chain([home])
                .map(|dir| dir.join("bin/grok")).find(|p| executable(p))
        })
}

/// Login scripts and CLI wrappers can pause for input. Bound the wait so
/// one broken setup cannot freeze initialization or hold the monitor lock.
pub fn output(cmd: &mut Command, timeout_secs: u64) -> Option<Vec<u8>> {
    use std::io::Read;
    use std::time::{Duration, Instant};

    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if stdout.take(4 * 1024 * 1024).read_to_end(&mut bytes).is_ok() {
            let _ = tx.send(bytes);
        }
    });
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => {
                return rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).ok()
            }
            Ok(Some(_)) => return None,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn shell_env() -> HashMap<String, String> {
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
        .args(["-ilc", "printf '__VC_ENV__\\0'; /usr/bin/env -0"]);

    let mut map = HashMap::new();
    if let Some(bytes) = output(&mut cmd, 8) {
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
    map
}

fn capture() -> HashMap<String, String> {
    let mut map = shell_env();
    if !map.contains_key("PATH") {
        map = std::env::vars().collect();
        let path = map.get("PATH").cloned().unwrap_or_default();
        map.insert("PATH".into(), format!("{path}:/opt/homebrew/bin:/usr/local/bin"));
    }
    for key in ["TMUX", "TMUX_PANE", "SHLVL", "_", "OLDPWD", "PWD"] {
        map.remove(key);
    }
    map.entry("LANG".into()).or_insert_with(|| "en_US.UTF-8".into());
    map.insert("TERM".into(), "xterm-256color".into());
    map.insert("COLORTERM".into(), "truecolor".into());
    map
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn executable_check_and_probe_are_bounded() {
        use std::os::unix::fs::PermissionsExt;
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::write(&path, b"#!/bin/sh\nprintf 'ok'\n").unwrap();
        assert!(which(path.to_str().unwrap()).is_none());
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(which(path.to_str().unwrap()).is_some());
        // Executing a newly written file can stall on first launch on macOS.
        // Use the system shell to exercise the same pipe and deadline separately.
        let bytes = output(Command::new("/bin/sh").arg(&path), 2);
        std::fs::remove_file(path).unwrap();
        assert_eq!(bytes, Some(b"ok".to_vec()));
        assert!(output(Command::new("/bin/sleep").arg("30"), 0).is_none());
    }
}
