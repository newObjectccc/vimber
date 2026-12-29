//! Codex's tmux sidebar can show a file tab and dimensions but no pixels.
//! Treat that terminal text only as a filter, never as a path to open.
use crate::{history, reader, run::Run, App};
use imagesize::ImageType;
use regex::Regex;
use serde::Deserialize;
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use tauri::{ipc::Response, State};

const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_CANDIDATES: usize = 8;
const UNAVAILABLE: &str = "unavailable";

#[cfg(test)]
mod tests;

#[derive(Deserialize)]
pub struct Tab {
    label: String,
    format: String,
    width: usize,
    height: usize,
}

impl Tab {
    fn valid(&self) -> bool {
        (1..=16384).contains(&self.width)
            && (1..=16384).contains(&self.height)
            && self.width * self.height <= 24_000_000
            && self.label.len() <= 128
            && !self.label.contains(['/', '\\', ':'])
            && !self.label.chars().any(char::is_control)
            && self.label.matches('…').count() <= 1
            && !self.label.starts_with(['.', '…'])
            && self.label.rsplit_once('.').is_some_and(|(_, ext)| {
                matches!(
                    (ext.to_ascii_uppercase().as_str(), self.format.as_str()),
                    ("PNG", "PNG")
                        | ("JPG" | "JPEG", "JPEG" | "JPG")
                        | ("WEBP", "WEBP")
                        | ("GIF", "GIF")
                )
            })
    }

    fn matches(&self, path: &Path) -> bool {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            return false;
        };
        match self.label.split_once('…') {
            Some((prefix, suffix)) => {
                name.len() > prefix.len() + suffix.len()
                    && name.starts_with(prefix)
                    && name.ends_with(suffix)
            }
            None => name == self.label,
        }
    }

    fn accepts(&self, bytes: &[u8]) -> bool {
        let Ok(kind) = imagesize::image_type(bytes) else {
            return false;
        };
        if !matches!(
            (&kind, self.format.as_str()),
            (ImageType::Png, "PNG")
                | (ImageType::Jpeg, "JPEG" | "JPG")
                | (ImageType::Webp, "WEBP")
                | (ImageType::Gif, "GIF")
        ) {
            return false;
        }
        let Ok(size) = imagesize::blob_size(bytes) else {
            return false;
        };
        // The WebView also checks the decoded, EXIF-oriented dimensions.
        (size.width, size.height) == (self.width, self.height)
            || (kind == ImageType::Jpeg && (size.height, size.width) == (self.width, self.height))
    }
}

fn project_target(cwd: &Path, link: &str) -> Option<PathBuf> {
    let value = percent_encoding::percent_decode_str(link)
        .decode_utf8()
        .ok()?;
    if value.len() > 4096
        || value.contains(['\\', ':', '?', '#'])
        || value.chars().any(char::is_control)
    {
        return None;
    }
    let path = Path::new(value.as_ref());
    let relative = if path.is_absolute() {
        path.strip_prefix(cwd).ok()?
    } else {
        path.strip_prefix(".").unwrap_or(path)
    };
    relative
        .components()
        .all(|part| matches!(part, Component::Normal(s) if !s.as_encoded_bytes().starts_with(b".")))
        .then(|| cwd.join(relative))
}

// Only follow Markdown targets in visible answers from this thread. Never
// search the workspace or open network URLs, hidden files or parent paths.
fn project_images(log: File, cwd: &Path, tab: &Tab, found: &mut HashSet<PathBuf>) -> Option<()> {
    static LINK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\[[^\]\r\n]*\]\(\s*<?((?:[^<>\r\n()]|\([^()\r\n]*\))*?)>?\s*\)").unwrap()
    });
    let (bytes, partial) = reader::read_tail(log)?;
    // The log may start mid-record or end mid-character during a write.
    // Skip incomplete rows and large tool payloads independently.
    for line in bytes
        .split(|&byte| byte == b'\n')
        .skip(usize::from(partial))
        .filter(|s| s.len() <= 1024 * 1024)
        .filter_map(|s| std::str::from_utf8(s).ok())
        .filter(|s| s.contains("]("))
    {
        let Ok(v) = serde_json::from_str(line) else {
            continue;
        };
        if !reader::final_answer("codex", &v) {
            continue;
        }
        let Some((false, text)) = reader::message("codex", &v) else {
            continue;
        };
        for link in LINK.captures_iter(&text) {
            if let Some(path) = project_target(cwd, &link[1]).filter(|p| tab.matches(p)) {
                found.insert(path);
                if found.len() > MAX_CANDIDATES {
                    return None;
                }
            }
        }
    }
    Some(())
}

fn open_local(path: &Path) -> Option<File> {
    // Check the entire path on open. A swapped symlink or FIFO must never
    // turn the preview into an arbitrary read or a blocked IPC worker.
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    let meta = file.metadata().ok()?;
    (meta.is_file() && meta.nlink() == 1).then_some(file)
}

fn read_image(path: &Path) -> Option<Vec<u8>> {
    let file = open_local(path)?;
    let meta = file.metadata().ok()?;
    if meta.len() > MAX_BYTES {
        return None;
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 == meta.len()).then_some(bytes)
}

fn resolve(tab: &Tab, generated: &Path, cwd: &Path, log: File) -> Option<Vec<u8>> {
    if !tab.valid() || !cwd.is_absolute() || cwd.parent().is_none() {
        return None;
    }
    let mut paths = HashSet::new();
    if let Ok(entries) = fs::read_dir(generated) {
        for (n, entry) in entries.enumerate() {
            if n >= 1024 {
                return None;
            }
            let path = entry.ok()?.path();
            if tab.matches(&path) {
                paths.insert(path);
                if paths.len() > MAX_CANDIDATES {
                    return None;
                }
            }
        }
    }
    project_images(log, cwd, tab, &mut paths)?;
    let mut image = None;
    for path in paths {
        let bytes = read_image(&path)?;
        if tab.accepts(&bytes) {
            // Two different images can produce the same abbreviated tab.
            if image.is_some() {
                return None;
            }
            image = Some(bytes);
        }
    }
    image
}

#[tauri::command(async)]
pub fn codex_image_preview(
    app: State<'_, App>,
    client: u32,
    tab: Tab,
) -> Result<Response, &'static str> {
    let core = app.core().map_err(|_| UNAVAILABLE)?;
    let target = app.clients.target(client).ok_or(UNAVAILABLE)?;
    let card = target.strip_prefix("vc-").ok_or(UNAVAILABLE)?;
    let run = Run::load(&core.status_dir(), card)
        .ok()
        .flatten()
        .filter(|r| r.agent == "codex")
        .ok_or(UNAVAILABLE)?;
    // A first reply can paint before the session monitor has bound the ID.
    let sid = run.sid.as_deref().ok_or("pending")?;
    let log = core
        .monitor
        .lock()
        .map_err(|_| UNAVAILABLE)?
        .bound_log(&target, sid)
        .ok_or("pending")?;
    let generated = history::root("codex")
        .ok_or(UNAVAILABLE)?
        .with_file_name("generated_images")
        .join(sid);
    let bytes = resolve(
        &tab,
        &generated,
        Path::new(&run.cwd),
        open_local(&log).ok_or(UNAVAILABLE)?,
    )
    .ok_or(UNAVAILABLE)?;
    if app.clients.target(client).is_none() {
        return Err(UNAVAILABLE);
    }
    Ok(Response::new(bytes))
}
