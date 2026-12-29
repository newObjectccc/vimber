//! Local themes are inert kitty color files. Only the built-in catalog has
//! Neovim names, and no text supplied by the WebView becomes an Ex command.
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::sync::OnceLock;

const MAX_BYTES: u64 = 32 * 1024;

#[derive(Serialize)]
pub(crate) struct LocalTheme {
    name: String,
    text: Option<String>,
}

fn read_local(dir: &Path) -> Result<Vec<LocalTheme>, String> {
    let files = match fs::read_dir(dir) {
        Ok(files) => files,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(crate::tr_format!("Can’t read themes folder · {e}", "无法读取主题目录：{e}")),
    };
    let mut catalog = vec![];
    for entry in files.flatten() {
        let path = entry.path();
        let Some(name) = path.file_stem().and_then(|n| n.to_str()) else {
            continue;
        };
        if !entry.file_type().is_ok_and(|kind| kind.is_file())
            || !path.extension().is_some_and(|ext| ext == "conf")
            || name.starts_with('.')
            || name.chars().any(char::is_control)
            || name.trim().is_empty()
            || name.len() > 128
        {
            continue;
        }
        let mut data = String::new();
        let text = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&path)
            .and_then(|file| file.take(MAX_BYTES + 1).read_to_string(&mut data))
            .ok()
            .filter(|size| *size <= MAX_BYTES as usize)
            .map(|_| data);
        catalog.push(LocalTheme { name: name.into(), text });
        if catalog.len() >= 64 {
            break;
        }
    }
    catalog.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(catalog)
}

#[tauri::command(async)]
pub(crate) fn list_themes(app: tauri::State<'_, crate::App>) -> Result<Vec<LocalTheme>, String> {
    read_local(&app.core()?.home.join("themes"))
}

#[derive(Deserialize)]
struct Preset {
    id: String,
    nvim: String,
    mode: String,
}

fn presets() -> &'static [Preset] {
    static PRESETS: OnceLock<Vec<Preset>> = OnceLock::new();
    PRESETS.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/themes/palettes.json")).expect("built-in theme catalog")
    })
}

/// Called only for a newly spawned editor, after its normal startup config.
/// Try :colorscheme first so lazy.nvim can load on demand. Changing background
/// before that would recolor the original scheme even if the plugin is missing.
pub(crate) fn nvim_args(argv: &mut Vec<String>, id: Option<&str>) {
    let Some(id) = id else { return };
    let Some(theme) = presets().iter().find(|p| p.id == id) else { return };
    argv.push("-c".into());
    argv.push(format!(
        "lua if pcall(vim.cmd,'colorscheme {}') and vim.o.background~='{1}' then vim.o.background='{1}' end",
        theme.nvim, theme.mode
    ));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_packaged_color_names_reach_neovim() {
        let mut args = vec![];
        for id in [None, Some("file:local"), Some("gruvbox-dark | quit"), Some("classic")] {
            nvim_args(&mut args, id);
        }
        assert!(args.is_empty());
        for p in presets() {
            assert!(!p.nvim.is_empty() && p.nvim.chars().all(|c| c.is_ascii_lowercase() || c == '-'));
            assert!(matches!(p.mode.as_str(), "dark" | "light"));
            let mut args = vec![];
            nvim_args(&mut args, Some(&p.id));
            assert_eq!(args[0], "-c");
            assert!(args[1].contains(&format!("colorscheme {}'", p.nvim)));
            assert!(args[1].contains(&format!("background='{}'", p.mode)));
        }
    }

    #[test]
    fn local_files_are_bounded_and_never_expand_includes() {
        let dir = std::env::temp_dir().join(format!("vimber-themes-{}", uuid::Uuid::new_v4()));
        assert!(read_local(&dir).unwrap().is_empty());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("a.conf"), "include xyz\nbackground #abc\n").unwrap();
        fs::write(dir.join("b.conf"), vec![0; MAX_BYTES as usize + 1]).unwrap();
        fs::write(dir.join("c.lua"), "other").unwrap();
        std::os::unix::fs::symlink(dir.join("a.conf"), dir.join("link.conf")).unwrap();
        let local = read_local(&dir).unwrap();
        assert_eq!(local.len(), 2);
        assert_eq!(local[0].text.as_deref(), Some("include xyz\nbackground #abc\n"));
        assert!(local[1].text.is_none());
        fs::remove_dir_all(&dir).unwrap();
    }
}
