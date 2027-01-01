//! A visible link names a candidate, never an automatic read. The desktop
//! supplies additional media directories from this device's saved grant.
use super::{digest, links, pictures, text, Messages, CHUNK};
use crate::preview;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use regex::bytes::Regex;
use serde_json::{json, Value};
use std::fs::{File, Metadata};
use std::os::unix::fs::{FileExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

pub(in crate::pocket) fn offers(
    body: &str,
    pictures_left: &mut usize,
    videos_left: &mut usize,
) -> (Vec<Value>, Vec<Value>) {
    static MEDIA: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i-u)\.(?:jpe?g|png|webp|gif|mp4|m4v|mov|webm)\b").unwrap());
    let mut images = vec![];
    let mut videos = vec![];
    if *pictures_left + *videos_left > 0 {
        links::visit_matching(body, &MEDIA, |_, link| {
            let name = link.split(['?', '#']).next().unwrap_or_default();
            if link.len() <= 4096
                && !name.starts_with("//")
                && (!name.contains(':') || name.starts_with("file:///"))
            {
                let path = Path::new(name);
                let (list, left, kind) = if pictures::mime(path).is_some() {
                    (&mut images, &mut *pictures_left, "picture")
                } else if video_type(path).is_some() {
                    (&mut videos, &mut *videos_left, "video")
                } else {
                    return true;
                };
                if *left > 0 && !list.iter().any(|p: &Value| p["link"] == link) {
                    list.push(
                        json!({"link":link,"key":digest(format!("{kind}:{link}").as_bytes())}),
                    );
                    *left -= 1;
                }
            }
            *pictures_left + *videos_left > 0
        });
    }
    (images, videos)
}

pub(super) fn path(cwd: &Path, home: &Path, extra: &[PathBuf], link: &str) -> Option<PathBuf> {
    cwd.parent()?;
    let name = link.split(['?', '#']).next()?;
    let path = if let Some(rest) = name.strip_prefix("file://") {
        if !rest.starts_with('/') {
            return None;
        }
        preview::local_path(rest)?
    } else if let Some(rest) = name.strip_prefix("~/") {
        let rel = preview::local_path(rest)?;
        if rel.is_absolute() {
            return None;
        }
        home.join(rel)
    } else {
        cwd.join(preview::local_path(name)?)
    };
    // Only the project's standard report folder may be hidden. An external
    // grant never enables general file browsing, parent traversal or HTML.
    let rel = match path.strip_prefix(cwd) {
        Ok(rel) => rel.strip_prefix(".report").unwrap_or(rel),
        Err(_) => extra.iter().find_map(|root| {
            if !root.is_absolute()
                || root.parent().is_none()
                || home.starts_with(root)
                || !preview::html::plain(root.strip_prefix("/").ok()?)
            {
                return None;
            }
            path.strip_prefix(root).ok()
        })?,
    };
    preview::html::plain(rel).then_some(path)
}

fn video_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => Some("video/mp4"),
        "mov" => Some("video/quicktime"),
        "webm" => Some("video/webm"),
        _ => None,
    }
}

fn unavailable() -> &'static str {
    text(
        "Check that the video is in the project or allowed media folder. Use MP4, M4V, MOV or WebM.",
        "请确认视频位于共享项目或已授权的媒体文件夹内，格式为 MP4、M4V、MOV 或 WebM。",
    )
}

fn matches_format(mime: &str, header: &[u8], size: u64) -> bool {
    if mime == "video/webm" {
        return header.starts_with(&[0x1a, 0x45, 0xdf, 0xa3])
            && header.windows(7).any(|part| part == b"\x42\x82\x84webm");
    }
    if header.len() < 16 || &header[4..8] != b"ftyp" {
        return false;
    }
    let len = u32::from_be_bytes(header[..4].try_into().unwrap()) as u64;
    // ISO BMFF also wraps HEIF and audio files. Check a video-compatible
    // major brand before passing any bytes to the device's own decoder.
    (16..=size).contains(&len)
        && matches!(
            &header[8..12],
            b"isom"
                | b"iso2"
                | b"iso3"
                | b"iso4"
                | b"iso5"
                | b"iso6"
                | b"mp41"
                | b"mp42"
                | b"avc1"
                | b"M4V "
                | b"qt  "
                | b"dash"
                | b"MSNV"
        )
}

#[derive(PartialEq)]
struct Version(u64, u64, u64, i64, i64, i64, i64);

fn version(m: &Metadata) -> Version {
    Version(
        m.dev(),
        m.ino(),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec(),
    )
}

pub(super) struct Video {
    path: PathBuf,
    original: Version,
    mime: &'static str,
    size: u64,
}

impl Video {
    pub fn resolve(
        history: &Messages,
        cwd: &Path,
        home: &Path,
        extra: &[PathBuf],
        key: &str,
    ) -> Result<Self, &'static str> {
        let link = history
            .messages
            .iter()
            .filter(|m| m["user"] == false)
            .filter_map(|m| m["videos"].as_array())
            .flatten()
            .find(|v| v["key"] == key)
            .and_then(|v| v["link"].as_str())
            .ok_or_else(unavailable)?;
        path(cwd, home, extra, link)
            .and_then(Self::open)
            .ok_or_else(unavailable)
    }

    fn open(path: PathBuf) -> Option<Self> {
        let mime = video_type(&path)?;
        let file = preview::open_local(&path)?;
        let meta = file.metadata().ok()?;
        let size = meta.len();
        if !(16..=9_007_199_254_740_991).contains(&size) {
            return None;
        }
        let mut header = vec![0; size.min(512) as usize];
        file.read_exact_at(&mut header, 0).ok()?;
        matches_format(mime, &header, size).then(|| Self {
            path,
            mime,
            size,
            original: version(&meta),
        })
    }

    fn unchanged(&self, file: &File) -> bool {
        file.metadata()
            .is_ok_and(|m| m.nlink() == 1 && version(&m) == self.original)
    }

    pub fn read(&self, offset: u64) -> Result<Value, &'static str> {
        if offset >= self.size || offset % CHUNK as u64 != 0 {
            return Err(unavailable());
        }
        // Re-open with no-follow for every range, including after a long
        // pause. Never stitch two versions of a file into one playback.
        let file = preview::open_local(&self.path).ok_or_else(unavailable)?;
        let mut bytes = vec![0; (self.size - offset).min(CHUNK as u64) as usize];
        if !self.unchanged(&file)
            || file.read_exact_at(&mut bytes, offset).is_err()
            || !self.unchanged(&file)
        {
            return Err(unavailable());
        }
        Ok(
            json!({"index":0, "count":0, "offset":offset, "size":self.size, "mime":self.mime, "data":STANDARD.encode(bytes)}),
        )
    }
}
