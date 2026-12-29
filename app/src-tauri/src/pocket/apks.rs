//! A download starts from a visible Agent answer, never a phone-supplied path.
//! Only a file ID, display name and length leave the Mac until the user taps.
use super::{
    binding, digest, messages, source,
    uploads::{CHUNK, TOTAL},
    App, Item,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{File, Metadata, OpenOptions};
use std::os::unix::fs::{FileExt, MetadataExt, OpenOptionsExt};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::State;

fn msg_changed() -> &'static str {
    crate::language::text("APK changed or unavailable. Refresh the conversation and retry.", "安装包已变化或不可用，请刷新会话后重试")
}
fn msg_expired() -> &'static str {
    crate::language::text("Download interrupted. Download again.", "下载已中断，请重新下载")
}
const MAX_OFFERS: usize = 20;

#[cfg(test)]
mod tests;

// Link targets may contain percent-encoded spaces. Inline code, quoted paths
// and bare paths are literal. Never interpret a web URL or a link's label.
static REFERENCE: LazyLock<Regex> = LazyLock::new(|| {
    // Consume the whole link, including non-APK links. A preceding README link
    // must not swallow the next file or turn its display label into an offer.
    Regex::new(concat!(
        r"(?im)\[[^\]\r\n]*\]\(\s*<?((?:[^<>\r\n()]|\([^()\r\n]*\))*?)>?\s*\)",
        r#"|`([^`\r\n]+\.apk)`|"([^"\r\n]+\.apk)"|'([^'\r\n]+\.apk)'"#,
        r#"|(?:^|[\s：，、（(])([^\s`'"<>\[\]()：，、。]+\.apk)"#,
    ))
    .unwrap()
});

fn references(text: &str) -> impl Iterator<Item = String> + '_ {
    REFERENCE.captures_iter(text).filter_map(|caps| {
        if let Some(link) = caps.get(1) {
            return percent_encoding::percent_decode_str(link.as_str())
                .decode_utf8()
                .ok()
                .map(|s| s.into_owned());
        }
        let token = caps.iter().skip(2).flatten().next()?;
        if caps.get(5).is_some() {
            let tail = &text[token.end()..];
            if tail
                .starts_with(|c: char| !c.is_whitespace() && !"，。！：；、）.,;:!?)]".contains(c))
                || tail.starts_with("](")
                || tail
                    .strip_prefix('.')
                    .is_some_and(|s| s.starts_with(char::is_alphanumeric))
            {
                return None;
            }
        }
        Some(token.as_str().to_owned())
    })
}

fn project_file(root: &Path, value: &str) -> Option<PathBuf> {
    if !root.is_absolute()
        || root.parent().is_none()
        || value.len() > 4096
        || value.contains(['\\', ':', '?', '#'])
        || value.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return None;
    }
    let path = Path::new(value);
    let relative = if path.is_absolute() {
        path.strip_prefix(root).ok()?
    } else {
        path.strip_prefix(".").unwrap_or(path)
    };
    if !relative.components().all(|p| {
        matches!(p, Component::Normal(s)
        if s.to_str().is_some_and(|s| !s.starts_with('.') && s.trim() == s))
    }) || !relative.extension()?.eq_ignore_ascii_case("apk")
    {
        return None;
    }
    Some(root.join(relative))
}

// macOS checks every path component in the same open. O_NONBLOCK also keeps
// a named pipe posing as an APK from blocking the history reader.
fn open(path: &Path) -> Option<(File, Metadata)> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    let meta = file.metadata().ok()?;
    (meta.is_file() && meta.nlink() == 1).then_some((file, meta))
}

fn file_id(path: &Path, meta: &Metadata) -> String {
    digest(
        format!(
            "{}|{}|{}|{}|{}|{}|{}|{}",
            path.display(),
            meta.dev(),
            meta.ino(),
            meta.len(),
            meta.mtime(),
            meta.mtime_nsec(),
            meta.ctime(),
            meta.ctime_nsec()
        )
        .as_bytes(),
    )
}

#[derive(Default)]
pub(super) struct Catalog {
    seen: HashSet<PathBuf>,
    paths: HashMap<String, PathBuf>,
}

impl Catalog {
    pub(super) fn offers(&mut self, root: &Path, text: &str) -> Vec<Value> {
        let mut offers = vec![];
        for value in references(text) {
            if self.seen.len() >= MAX_OFFERS {
                break;
            }
            let Some(path) = project_file(root, &value) else {
                continue;
            };
            if !self.seen.insert(path.clone()) {
                continue;
            }
            let name = path.file_name().unwrap().to_string_lossy();
            let Some((_, meta)) = open(&path) else {
                offers.push(
                    json!({"name": name, "issue": crate::language::text("APK not found in the project. Ask the agent to share it again.", "找不到项目内的安装包，请让 Agent 重新提供")}),
                );
                continue;
            };
            let size = meta.len();
            if size < 4 || size > TOTAL as u64 {
                let issue = if size < 4 {
                    crate::language::text("APK is empty or incomplete", "安装包为空或不完整")
                } else {
                    crate::language::text("APK exceeds the 256 MiB limit", "超过单个安装包 256 MiB 的限制")
                };
                offers.push(json!({"name": name, "size": size, "issue": issue}));
                continue;
            }
            let key = file_id(&path, &meta);
            offers.push(json!({"name": name, "size": size, "key": key}));
            self.paths.insert(key, path);
        }
        offers
    }
}

struct Download {
    run: String,
    path: PathBuf,
    key: String,
    offset: usize,
    hash: Sha256,
    updated: Instant,
}

impl Download {
    fn read(&mut self, run: &str, offset: usize) -> Result<Value, String> {
        if self.run != run || self.offset != offset {
            return Err(msg_expired().into());
        }
        let (file, meta) = open(&self.path).ok_or(msg_changed())?;
        if file_id(&self.path, &meta) != self.key {
            return Err(msg_changed().into());
        }
        let size = meta.len() as usize;
        if offset >= size || size > TOTAL {
            return Err(msg_changed().into());
        }
        let mut bytes = vec![0; CHUNK.min(size - offset)];
        file.read_exact_at(&mut bytes, offset as u64)
            .map_err(|_| msg_changed())?;
        if offset == 0 && !bytes.starts_with(b"PK\x03\x04") {
            return Err(crate::language::text("Invalid APK format. Ask the agent to rebuild it.", "安装包格式不正确，请让 Agent 重新构建").into());
        }
        if file_id(&self.path, &file.metadata().map_err(|_| msg_changed())?) != self.key {
            return Err(msg_changed().into());
        }
        self.hash.update(&bytes);
        self.offset += bytes.len();
        self.updated = Instant::now();
        let mut result = json!({"data": STANDARD.encode(bytes)});
        if self.offset == size {
            result["sha256"] = super::hex(&self.hash.clone().finalize()).into();
        }
        Ok(result)
    }
}

#[derive(Default)]
pub struct Downloads(Mutex<HashMap<String, Download>>);

#[tauri::command(async)]
pub fn pocket_apk_begin(app: State<'_, App>, item: Item, key: String) -> Result<String, String> {
    let core = app.core()?;
    let (file, version) = source(core, &item)?;
    let sid = item.sid.as_deref().ok_or(msg_expired())?;
    // Recompute from the current transcript, including the same history budget.
    let mut history = messages(
        file,
        &item.agent,
        sid,
        version,
        &core.home,
        Some(Path::new(&item.cwd)),
    )?;
    if !history.messages.iter().any(|m| {
        m["apks"]
            .as_array()
            .is_some_and(|files| files.iter().any(|file| file["key"] == key))
    }) {
        return Err(msg_changed().into());
    }
    let path = history.packages.paths.remove(&key).ok_or(msg_changed())?;
    let run = binding(core, &item)?.key;
    let mut downloads = app.downloads.0.lock().map_err(|_| msg_expired())?;
    downloads.retain(|_, d| d.updated.elapsed() < Duration::from_secs(90));
    if downloads.len() >= 12 {
        return Err(crate::language::text("Another APK is being sent. Try again shortly.", "正在发送其他安装包，请稍后重试").into());
    }
    let handle = uuid::Uuid::new_v4().simple().to_string();
    downloads.insert(
        handle.clone(),
        Download {
            run,
            path,
            key,
            offset: 0,
            hash: Sha256::new(),
            updated: Instant::now(),
        },
    );
    Ok(handle)
}

#[tauri::command(async)]
pub fn pocket_apk_chunk(
    app: State<'_, App>,
    item: Item,
    handle: String,
    offset: usize,
) -> Result<Value, String> {
    let run = binding(app.core()?, &item)?;
    let mut downloads = app.downloads.0.lock().map_err(|_| msg_expired())?;
    let mut download = downloads.remove(&handle).ok_or(msg_expired())?;
    if download.updated.elapsed() >= Duration::from_secs(90) {
        return Err(msg_expired().into());
    }
    let data = download.read(&run.key, offset)?;
    if data.get("sha256").is_none() {
        downloads.insert(handle, download);
    }
    Ok(data)
}

#[tauri::command(async)]
pub fn pocket_apk_discard(app: State<'_, App>, handle: String) -> Result<(), String> {
    app.downloads.0.lock().map_err(|_| msg_expired())?.remove(&handle);
    Ok(())
}
