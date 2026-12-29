//! Only list ordinary child folders below the canonical directory selected
//! on the Mac. Neither filenames nor absolute paths go back to the device.
use std::fs;
use std::path::{Component, Path};

fn msg_unavailable() -> &'static str {
    crate::language::text("Can’t open the folder. Check the folder and access permissions on your Mac.", "无法打开文件夹，请检查 Mac 上的目录或访问权限")
}

fn visible(name: &str) -> bool {
    !name.starts_with('.')
        && name.trim() == name
        && !name.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

fn checked(root: &Path, path: &Path) -> bool {
    root.is_absolute()
        && root.parent().is_some()
        && path.strip_prefix(root).is_ok_and(|tail| {
            tail.components().all(|part| {
                matches!(part, Component::Normal(s) if s.to_str().is_some_and(visible))
            })
        })
        && fs::canonicalize(path).is_ok_and(|real| real.as_os_str() == path.as_os_str())
        && path.is_dir()
}

#[tauri::command(async)]
pub fn pocket_folders(root: String, path: String) -> Result<Vec<String>, String> {
    let root = Path::new(&root);
    let path = Path::new(&path);
    if !checked(root, path) {
        return Err(msg_unavailable().into());
    }
    let names = fs::read_dir(path)
        .map_err(|_| msg_unavailable())?
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| visible(name))
        .collect();
    if !checked(root, path) {
        return Err(msg_unavailable().into());
    }
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn only_regular_visible_folders_within_the_selected_tree() {
        let tmp = std::env::temp_dir().join(format!("vc-folders-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let tmp = fs::canonicalize(tmp).unwrap();
        let root = tmp.join("work");
        let project = root.join("项目 A");
        let sibling = tmp.join("work-other");
        for dir in [&project, &sibling, &root.join(".private"), &root.join("a\nb")] {
            fs::create_dir_all(dir).unwrap();
        }
        fs::write(root.join("notes"), "text").unwrap();
        symlink(&sibling, root.join("alias")).unwrap();
        symlink(&project, root.join("shortcut")).unwrap();
        let list = |p: &Path| pocket_folders(root.display().to_string(), p.display().to_string());
        assert_eq!(list(&root).unwrap(), ["项目 A"]);
        assert!(list(&project).unwrap().is_empty());
        for path in [
            &tmp,
            &sibling,
            &root.join("alias"),
            &root.join("shortcut"),
            &root.join("notes"),
            &root.join("../work-other"),
            &root.join(".private"),
            &root.join("gone"),
        ] {
            assert_eq!(list(path).unwrap_err(), msg_unavailable());
        }
        assert!(!checked(Path::new("/"), &root));
        fs::remove_dir(&project).unwrap();
        symlink(&sibling, &project).unwrap();
        assert!(list(&project).is_err());
        fs::remove_dir_all(tmp).unwrap();
    }
}
