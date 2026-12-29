//! Settings in the application directory. Only appearance files expand includes.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::env;

pub const LEGACY: &str = "config";
pub const APPEARANCE: &str = "appearance.conf";
pub const KEYS: &str = "keymaps.conf";

pub fn editor(home: &Path, file: &str) -> Result<(PathBuf, String), String> {
    let target = match file {
        APPEARANCE => "vc-config-appearance-nvim",
        KEYS => "vc-config-keys-nvim",
        // A live pre-upgrade editor can still be attached to the old file.
        LEGACY => "vc-config-nvim",
        _ => return Err(crate::language::text("Unknown configuration file", "未知配置文件").into()),
    };
    Ok((home.join(file), target.into()))
}

// Neovim already creates a private local socket. Remember it on this editor's
// own tmux pane. No plugin, global setting, or extra listener is installed.
pub const REMEMBER_EDITOR: &str = "silent! call system(['tmux','set-option','-p','-t',$TMUX_PANE,'@vimber-config-server',v:servername])";

/// Never type a command into a running process: it might have an unsaved
/// insert, an open prompt or an entirely different file in the foreground.
pub fn locate(tmux: &crate::tmux::Tmux, name: &str, line: usize) -> bool {
    use std::os::unix::fs::FileTypeExt;
    use std::process::Command;
    let Some(nvim) = env::which("nvim") else { return false };
    let Ok(socket) = tmux.run(&["show-options", "-p", "-v", "-t", &format!("={name}:"), "@vimber-config-server"]) else {
        return false;
    };
    let socket = Path::new(socket.trim());
    if !socket.is_absolute() || !socket.symlink_metadata().is_ok_and(|info| info.file_type().is_socket()) {
        return false;
    }
    // Only the requested unsigned line number is interpolated into the expression.
    let expr = format!("mode(1)==#'n' && resolve(expand('%:p'))==#resolve($VIMBER_CONFIG_FILE) ? cursor({line},1) : -1");
    env::output(Command::new(nvim).arg("--server").arg(socket).args(["--remote-expr", &expr]), 1)
        .is_some_and(|out| out.trim_ascii() == b"0")
}

/// Writes the starting file unless one already exists.
pub fn create(path: &Path, text: &str) -> Result<(), String> {
    use std::io::Write;
    match fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut file) => file.write_all(text.as_bytes()).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(crate::tr_format!("Can’t write {} · {e}", "无法写入 {}：{e}", path.display())),
    }
}

#[derive(Serialize)]
pub struct Line {
    file: String,
    line: usize,
    text: String,
    included: bool,
    error: Option<String>,
}

/// Read old settings first so an upgrade never modifies a user's original file.
pub fn read_all(home: &Path) -> Vec<Line> {
    let mut out = Vec::new();
    for file in [LEGACY, APPEARANCE, KEYS] {
        let path = home.join(file);
        match fs::read_to_string(&path) {
            Ok(text) => expand(&path, &text, 0, &mut out),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => out.push(Line { file: file.into(), line: 0, text: String::new(),
                included: false, error: Some(crate::tr_format!("Can’t read {file} · {e}", "无法读取 {file}，{e}")) }),
        }
    }
    out
}

/// New plugins and agents appear after first launch. Add their *commented*
/// declarations only on opening the editor, never over an unsaved buffer.
/// On success the offset is the number of lines preceding the new block.
pub fn supplement(path: &Path, extra: &str) -> Result<Option<usize>, String> {
    use std::io::Write;
    if extra.is_empty() { return Ok(None); }
    if extra.lines().any(|s| !s.is_empty() && !s.starts_with('#')) {
        return Err(crate::language::text("Additional notes must be comments", "补充说明只允许注释").into());
    }
    let metadata = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !metadata.file_type().is_file() { return Ok(None); }
    let body = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut file = fs::OpenOptions::new().append(true).open(path).map_err(|e| e.to_string())?;
    let separator = if body.is_empty() || body.ends_with('\n') { "" } else { "\n" };
    file.write_all(format!("{separator}{extra}").as_bytes()).map_err(|e| e.to_string())?;
    Ok(Some(body.lines().count()))
}

fn expand(path: &Path, text: &str, depth: usize, out: &mut Vec<Line>) {
    let file = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    for (i, text) in text.lines().enumerate() {
        let mut line = Line { file: file.clone(), line: i + 1, text: text.to_string(), included: depth > 0, error: None };
        if depth == 0 && file == KEYS {
            out.push(line);
            continue;
        }
        let Some(target) = text.trim().strip_prefix("include ") else {
            out.push(line);
            continue;
        };
        let target = target.split(" #").next().unwrap_or("").trim();
        let target = match target.strip_prefix("~/") {
            Some(rest) => env::home_dir().join(rest),
            // Relative to the including file, as kitty does it.
            None => path.parent().unwrap_or(Path::new("/")).join(target),
        };
        match fs::read_to_string(&target) {
            Ok(included) if depth < 4 => expand(&target, &included, depth + 1, out),
            Ok(_) => {
                line.error = Some(crate::language::text("Too many nested includes", "include 嵌套太深").into());
                out.push(line);
            }
            Err(e) => {
                line.error = Some(crate::tr_format!("Can’t read {} · {e}", "读不到 {}：{e}", target.display()));
                out.push(line);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_includes_and_reports_missing_ones() {
        let dir = std::env::temp_dir().join(format!("vc-config-{}", std::process::id()));
        fs::create_dir_all(dir.join("themes")).unwrap();
        let main = dir.join("config");
        fs::write(dir.join("themes/a.conf"), "color1 #ff0000\n").unwrap();
        create(&main, "font_size 14\ninclude themes/a.conf  # theme\ninclude nope.conf\n").unwrap();
        create(&main, "overwritten").unwrap();
        let lines = read_all(&dir);
        let seen: Vec<_> = lines.iter().map(|l| (l.text.as_str(), l.included, l.error.is_some())).collect();
        assert_eq!(seen, [("font_size 14", false, false), ("color1 #ff0000", true, false), ("include nope.conf", false, true)]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn appended_shortcuts_have_a_stable_offset_and_do_not_follow_symlinks() {
        let dir = std::env::temp_dir().join(format!("vc-settings-offset-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let keys = dir.join(KEYS);
        create(&keys, "").unwrap();
        assert_eq!(supplement(&keys, "# first\n").unwrap(), Some(0));
        assert_eq!(supplement(&keys, "\n# second\n").unwrap(), Some(1));
        let link = dir.join("other");
        std::os::unix::fs::symlink(&keys, &link).unwrap();
        assert_eq!(supplement(&link, "# third").unwrap(), None);
        assert_eq!(fs::read_to_string(&keys).unwrap(), "# first\n\n# second\n");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn separates_files_and_never_loads_an_included_keymap() {
        let dir = std::env::temp_dir().join(format!("vc-settings-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        create(&dir.join(LEGACY), "opacity 0.7").unwrap();
        create(&dir.join(APPEARANCE), "opacity 0.3").unwrap();
        let (keys, target) = editor(&dir, KEYS).unwrap();
        assert_ne!(target, editor(&dir, LEGACY).unwrap().1);
        assert!(editor(&dir, "../file").is_err());
        create(&keys, "include config").unwrap();
        assert!(supplement(&keys, "# note\nmap x y").is_err());
        assert_eq!(supplement(&keys, "# map x y\n").unwrap(), Some(1));
        let lines = read_all(&dir);
        assert_eq!(lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(),
            ["opacity 0.7", "opacity 0.3", "include config", "# map x y"]);
        assert!(lines.iter().all(|l| !l.included));
        fs::remove_dir_all(dir).unwrap();
    }
}
