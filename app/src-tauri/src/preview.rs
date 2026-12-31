//! Local previews are tied to the attached terminal. Codex document tabs
//! have a separate adapter in addition to the shared HTML chooser.
use crate::{history, reader, run::Run, App};
use imagesize::ImageType;
use regex::Regex;
use serde::Deserialize;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Read;
use std::os::unix::fs::MetadataExt;
#[cfg(target_os = "macos")]
use std::{fs::OpenOptions, os::unix::fs::OpenOptionsExt};
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use tauri::{ipc::Response, State};

const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_CANDIDATES: usize = 8;
const UNAVAILABLE: &str = "unavailable";

pub mod html;
pub mod links;

#[cfg(test)]
mod tests;

#[derive(Deserialize)]
pub struct Tab {
    label: String,
    format: String,
    width: usize,
    height: usize,
}

fn valid_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= 128
        && !label.contains(['/', '\\', ':'])
        && !label.chars().any(char::is_control)
        && label.matches('…').count() <= 1
        && !label.starts_with(['.', '…'])
}

fn matches_label(label: &str, path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    match label.split_once('…') {
        Some((prefix, suffix)) => {
            name.len() > prefix.len() + suffix.len()
                && name.starts_with(prefix)
                && name.ends_with(suffix)
        }
        None => name == label,
    }
}

impl Tab {
    fn valid(&self) -> bool {
        (1..=16384).contains(&self.width)
            && (1..=16384).contains(&self.height)
            && self.width * self.height <= 24_000_000
            && valid_label(&self.label)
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

pub(crate) fn local_path(link: &str) -> Option<PathBuf> {
    let value = percent_encoding::percent_decode_str(link)
        .decode_utf8()
        .ok()?;
    if value.len() > 4096
        || value.starts_with("//")
        || value.contains(['\\', ':', '?', '#'])
        || value.chars().any(char::is_control)
    {
        return None;
    }
    Some(PathBuf::from(value.as_ref()))
}

fn project_target(cwd: &Path, link: &str) -> Option<PathBuf> {
    let path = local_path(link)?;
    let relative = if path.is_absolute() {
        path.strip_prefix(cwd).ok()?
    } else {
        path.strip_prefix(".").unwrap_or(&path)
    };
    relative
        .components()
        .all(|part| matches!(part, Component::Normal(s) if !s.as_encoded_bytes().starts_with(b".")))
        .then(|| cwd.join(relative))
}

// Only follow Markdown targets in visible answers from this thread.
fn answer_links(log: File, mut visit: impl FnMut(&str) -> Option<()>) -> Option<()> {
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
            visit(&link[1])?;
        }
    }
    Some(())
}

pub(crate) fn open_local(path: &Path) -> Option<File> {
    // Check the entire path on open. A swapped symlink or FIFO must never
    // turn the preview into an arbitrary read or a blocked IPC worker.
    #[cfg(target_os = "macos")]
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    #[cfg(target_os = "linux")]
    let file = {
        use rustix::fs::{openat2, Mode, OFlags, ResolveFlags, CWD};
        // No fallback to a check-then-open sequence on older kernels.
        let flags = OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NONBLOCK;
        File::from(openat2(CWD, path, flags, Mode::empty(), ResolveFlags::NO_SYMLINKS).ok()?)
    };
    let meta = file.metadata().ok()?;
    (meta.is_file() && meta.nlink() == 1).then_some(file)
}

pub(crate) fn read_local(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let file = open_local(path)?;
    let meta = file.metadata().ok()?;
    if meta.len() > limit {
        return None;
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(limit + 1).read_to_end(&mut bytes).ok()?;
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
            if matches_label(&tab.label, &path) {
                paths.insert(path);
                if paths.len() > MAX_CANDIDATES {
                    return None;
                }
            }
        }
    }
    answer_links(log, |link| {
        if let Some(path) = project_target(cwd, link).filter(|p| matches_label(&tab.label, p)) {
            paths.insert(path);
        }
        (paths.len() <= MAX_CANDIDATES).then_some(())
    })?;
    let mut image = None;
    for path in paths {
        let bytes = read_local(&path, MAX_BYTES)?;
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

fn bound_session(app: &App, client: u32) -> Result<(PathBuf, String, File), &'static str> {
    let core = app.core().map_err(|_| UNAVAILABLE)?;
    let target = app.clients.target(client).ok_or(UNAVAILABLE)?;
    let card = target.strip_prefix("vc-").ok_or(UNAVAILABLE)?;
    let run = Run::load(&core.status_dir(), card)
        .ok()
        .flatten()
        .filter(|r| r.agent == "codex")
        .ok_or(UNAVAILABLE)?;
    // A first reply can paint before the session monitor has bound the ID.
    let sid = run.sid.ok_or("pending")?;
    let log = core
        .monitor
        .lock()
        .map_err(|_| UNAVAILABLE)?
        .bound_log(&target, &sid)
        .ok_or("pending")?;
    Ok((
        PathBuf::from(run.cwd),
        sid,
        open_local(&log).ok_or(UNAVAILABLE)?,
    ))
}

#[tauri::command(async)]
pub fn codex_image_preview(
    app: State<'_, App>,
    client: u32,
    tab: Tab,
) -> Result<Response, &'static str> {
    let (cwd, sid, log) = bound_session(&app, client)?;
    let generated = history::root("codex")
        .ok_or(UNAVAILABLE)?
        .with_file_name("generated_images")
        .join(sid);
    let bytes = resolve(&tab, &generated, &cwd, log).ok_or(UNAVAILABLE)?;
    if app.clients.target(client).is_none() {
        return Err(UNAVAILABLE);
    }
    Ok(Response::new(bytes))
}
