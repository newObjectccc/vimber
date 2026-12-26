//! The appearance config file: kept in the data directory, read with its includes.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::env;

pub fn path(home: &Path) -> PathBuf {
    home.join("config")
}

/// Writes the starting file unless one already exists.
pub fn create(path: &Path, text: &str) -> Result<(), String> {
    use std::io::Write;
    match fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut file) => file.write_all(text.as_bytes()).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(format!("无法写入 {}：{e}", path.display())),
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

/// Every setting line, with `include` expanded in place. A missing main file is
/// just no settings.
pub fn read(path: &Path) -> Vec<Line> {
    let mut out = Vec::new();
    if let Ok(text) = fs::read_to_string(path) {
        expand(path, &text, 0, &mut out);
    }
    out
}

fn expand(path: &Path, text: &str, depth: usize, out: &mut Vec<Line>) {
    let file = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    for (i, text) in text.lines().enumerate() {
        let mut line = Line { file: file.clone(), line: i + 1, text: text.to_string(), included: depth > 0, error: None };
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
                line.error = Some("include 嵌套太深".into());
                out.push(line);
            }
            Err(e) => {
                line.error = Some(format!("读不到 {}：{e}", target.display()));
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
        let lines = read(&main);
        let seen: Vec<_> = lines.iter().map(|l| (l.text.as_str(), l.included, l.error.is_some())).collect();
        assert_eq!(seen, [("font_size 14", false, false), ("color1 #ff0000", true, false), ("include nope.conf", false, true)]);
        fs::remove_dir_all(dir).unwrap();
    }
}
