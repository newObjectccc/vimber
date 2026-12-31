//! Local editing tools. Draft files have opaque names and never live inside
//! the repository currently being edited. Neovim uses a separate tmux session.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use std::process::{Command, Stdio};

use tauri::State;

use crate::{env, store, App};

const MAX_TEXT: usize = 2 * 1024 * 1024;

fn draft_path(home: &Path, target: &str) -> Result<PathBuf, String> {
    let id = target
        .strip_prefix("vc-draft-")
        .and_then(|s| uuid::Uuid::parse_str(s).ok())
        .ok_or(crate::language::text("Invalid draft ID", "无效的草稿编号"))?;
    Ok(home.join("drafts").join(format!("{id}.md")))
}

#[tauri::command(async)]
pub fn begin_draft(app: State<'_, App>, cwd: String, text: String, theme: Option<String>) -> Result<String, String> {
    let core = app.core()?;
    let cwd = store::resolve_dir(&cwd)?;
    let nvim = env::which("nvim").ok_or(crate::language::text("nvim not found. Draft kept in the editor.", "没有找到 nvim，草稿已留在编辑器"))?;
    if text.len() > MAX_TEXT {
        return Err(crate::language::text("Draft exceeds 2 MiB", "草稿超过 2 MiB").into());
    }
    let target = format!("vc-draft-{}", uuid::Uuid::new_v4());
    let path = draft_path(&core.home, &target)?;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(core.home.join("drafts"))
        .map_err(|e| e.to_string())?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .map_err(|e| e.to_string())?;
    file.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    drop(file);
    let mut argv = vec![
        nvim.display().to_string(),
        "-n".into(),
        "-i".into(),
        "NONE".into(),
        "-c".into(),
        "setlocal noundofile nobackup nowritebackup".into(),
    ];
    crate::themes::nvim_args(&mut argv, theme.as_deref());
    argv.extend(["--".into(), path.display().to_string()]);
    if let Err(err) = core.tmux.spawn(&target, &cwd, &[], &argv, false) {
        let _ = fs::remove_file(path);
        return Err(err);
    }
    Ok(target)
}

#[tauri::command(async)]
pub fn read_draft(app: State<'_, App>, target: String) -> Result<Option<String>, String> {
    let core = app.core()?;
    let path = draft_path(&core.home, &target)?;
    if core.tmux.state(&target)? == crate::tmux::PaneState::Live {
        return Ok(None);
    }
    let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_TEXT as u64 {
        return Err(crate::language::text("Draft file invalid or over 2 MiB", "草稿文件无效或超过 2 MiB").into());
    }
    fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn forget_draft(app: State<'_, App>, target: String) -> Result<(), String> {
    let core = app.core()?;
    let path = draft_path(&core.home, &target)?;
    if core.tmux.state(&target)? != crate::tmux::PaneState::Missing {
        return Err(crate::language::text("Finish editing and quit Neovim first", "Neovim 仍在编辑，请先退出").into());
    }
    match fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[tauri::command(async)]
pub fn project_paths(root: String, input: String) -> Result<Vec<String>, String> {
    let root = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let (base, query) = input.rsplit_once('/').map_or(("", input.as_str()), |(p, n)| (p, n));
    if input.starts_with('/') || base.split('/').any(|p| p == "..") {
        return Err(crate::language::text("Use a relative path inside this project", "请使用项目内的相对路径").into());
    }
    let dir = root.join(base).canonicalize().map_err(|e| e.to_string())?;
    if !dir.starts_with(&root) {
        return Err(crate::language::text("Folder outside project", "目录在项目之外").into());
    }
    let query = query.to_lowercase();
    let mut items = vec![];
    for entry in dir.read_dir().map_err(|e| e.to_string())?.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') && !query.starts_with('.') {
            continue;
        }
        let lower = name.to_lowercase();
        if !lower.contains(&query) {
            continue;
        }
        let directory = entry.path().is_dir();
        let head = if base.is_empty() {
            String::new()
        } else {
            format!("{base}/")
        };
        let tail = if directory { "/" } else { "" };
        items.push((
            !lower.starts_with(&query),
            !directory,
            lower,
            format!("{head}{name}{tail}"),
        ));
    }
    items.sort();
    Ok(items.into_iter().take(100).map(|(_, _, _, path)| path).collect())
}

#[cfg(target_os = "linux")]
#[tauri::command(async)]
pub fn clipboard_read(prefer_image: Option<bool>) -> Result<Option<String>, String> {
    let text = crate::linux::clipboard_value(None, prefer_image.unwrap_or(false))?;
    if text.as_ref().is_some_and(|s| s.len() > MAX_TEXT) {
        return Err(crate::language::text("Text unreadable or over 2 MiB", "无法读取文本或超过 2 MiB").into());
    }
    Ok(text)
}

#[cfg(target_os = "linux")]
#[tauri::command(async)]
pub fn clipboard_write(text: String) -> Result<(), String> {
    crate::linux::clipboard(Some(text)).map(|_| ())
}

#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn clipboard_read() -> Result<String, String> {
    let out = Command::new("/usr/bin/pbpaste")
        .env("LC_ALL", "en_US.UTF-8")
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() || out.stdout.len() > MAX_TEXT {
        return Err(crate::language::text("Text unreadable or over 2 MiB", "无法读取文本或超过 2 MiB").into());
    }
    String::from_utf8(out.stdout).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn clipboard_write(text: String) -> Result<(), String> {
    let mut child = Command::new("/usr/bin/pbcopy")
        .env("LC_ALL", "en_US.UTF-8")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let written = child.stdin.take().ok_or(crate::language::text("Clipboard unavailable", "剪贴板不可用"))?.write_all(text.as_bytes());
    let status = child.wait().map_err(|e| e.to_string())?;
    written.map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(crate::language::text("Couldn’t write to clipboard", "写入剪贴板失败").into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_id_and_paths_are_bounded() {
        assert!(draft_path(Path::new("/tmp"), "vc-draft-../../x").is_err());
        let base = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(base.join("lib")).unwrap();
        fs::write(base.join("lib/稿件.md"), "").unwrap();
        let p = base.display().to_string();
        assert_eq!(project_paths(p.clone(), "li".into()).unwrap(), ["lib/"]);
        assert_eq!(project_paths(p.clone(), "lib/稿".into()).unwrap(), ["lib/稿件.md"]);
        assert!(project_paths(p, "../".into()).is_err());
        fs::remove_dir_all(base).unwrap();
    }
}
