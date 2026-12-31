//! Only display original attachments and supported pictures linked by visible
//! final replies. The phone never supplies a filename, log offset or URL.
use super::{changed, digest, document::Document, links, text, Messages};
use crate::{preview, reader};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use regex::bytes::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

const MAX: usize = 16 * 1024 * 1024;
const FORMATS: [(&str, &str); 4] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("webp", "image/webp"),
    ("gif", "image/gif"),
];

fn mime(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?;
    if ext.eq_ignore_ascii_case("jpeg") {
        return Some("image/jpeg");
    }
    FORMATS
        .into_iter()
        .find(|(e, _)| e.eq_ignore_ascii_case(ext))
        .map(|(_, m)| m)
}

fn unavailable() -> &'static str {
    text(
        "Check that the file is still in the shared project or sent attachments. Use PNG, JPEG, WebP or GIF up to 16 MiB and 24 MP.",
        "请确认图片仍在共享项目或已发送的附件中，格式为 PNG、JPEG、WebP 或 GIF，且不超过 16 MiB 和 2400 万像素。",
    )
}

pub(in crate::pocket) fn offers(body: &str, budget: &mut usize) -> Vec<Value> {
    static PICTURE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i-u)\.(?:jpe?g|png|webp|gif)\b").unwrap());
    let mut result = vec![];
    if *budget > 0 {
        links::visit_matching(body, &PICTURE, |_, link| {
            let path = link.split(['?', '#']).next().unwrap_or_default();
            if link.len() <= 4096
                && !path.starts_with("//")
                && (!path.contains(':') || path.starts_with("file:///"))
                && mime(Path::new(path)).is_some()
                && !result.iter().any(|p: &Value| p["link"] == link)
            {
                result
                    .push(json!({"link":link,"key":digest(format!("picture:{link}").as_bytes())}));
                *budget -= 1;
            }
            *budget > 0
        });
    }
    result
}

// Codex can retain just the clipboard marker after the actual image has
// gone. Never resolve the path in that marker, even if it still exists.
pub(in crate::pocket) fn codex_prompt(mut body: &str, available: usize) -> (&str, bool) {
    let mut markers = 0;
    loop {
        let prefix = format!("<image name=[Image #{}] path=\"", markers + 1);
        let Some((path, rest)) = body
            .strip_prefix(&prefix)
            .and_then(|s| s.split_once("\">\n</image>"))
        else {
            break;
        };
        if !path.starts_with('/') || path.contains(['\n', '"']) {
            break;
        }
        body = rest.strip_prefix('\n').unwrap_or(rest);
        markers += 1;
    }
    (body, markers > available)
}

enum Attachment {
    Upload(PathBuf),
    Embedded(&'static str, String),
}

// Never serialize local paths, base64 or a transfer ID alongside history.
#[derive(Default)]
pub(in crate::pocket) struct Catalog(HashMap<String, Attachment>);

impl Catalog {
    pub(in crate::pocket) fn upload(&mut self, path: PathBuf, chip: &mut Value) {
        if mime(&path).is_some() {
            let key = digest(path.as_os_str().as_encoded_bytes());
            self.0.insert(key.clone(), Attachment::Upload(path));
            chip["picture"] = key.into();
        }
    }

    // Photos can be the entire prompt. In that case we still require an
    // ordinary user row consisting solely of visible picture parts. Don't
    // resurrect tool results or a skipped system/context prompt.
    pub(in crate::pocket) fn standalone(
        &mut self,
        agent: &str,
        sid: &str,
        row: &Value,
        pos: u64,
    ) -> Vec<Value> {
        if agent == "grok" {
            return crate::grok::user_image(row, sid)
                .and_then(|(kind, data)| self.chip(kind, data, pos, 0, 1))
                .into_iter()
                .collect();
        }
        let msg = match (agent, row["type"].as_str()) {
            ("codex", Some("response_item")) if row["payload"]["type"] == "message" => {
                &row["payload"]
            }
            ("claude", Some("user")) | ("droid" | "pi", Some("message")) => &row["message"],
            _ => return vec![],
        };
        if !msg["content"].as_array().is_some_and(|parts| {
            parts.iter().all(|p| {
                matches!(p["type"].as_str(), Some("image" | "input_image")) && !reader::hidden(p)
            })
        }) {
            return vec![];
        }
        self.embedded(agent, row, pos)
    }

    // Only the image parts of an already-visible user message. In particular,
    // never read a path from a pasted <image> tag or follow a remote image_url.
    pub(in crate::pocket) fn embedded(&mut self, agent: &str, row: &Value, pos: u64) -> Vec<Value> {
        let msg = if agent == "codex" {
            &row["payload"]
        } else {
            &row["message"]
        };
        let Some(parts) = msg["content"].as_array() else {
            return vec![];
        };
        if msg["role"] != "user" || reader::hidden(msg) || reader::hidden(row) {
            return vec![];
        }
        let mut chips = vec![];
        for (i, part) in parts.iter().enumerate() {
            if reader::hidden(part) || chips.len() == 20 {
                continue;
            }
            let (kind, encoded) = match part["type"].as_str() {
                Some("input_image") if agent == "codex" => {
                    let Some((kind, data)) = part["image_url"]
                        .as_str()
                        .and_then(|s| s.strip_prefix("data:"))
                        .and_then(|s| s.split_once(";base64,"))
                    else {
                        continue;
                    };
                    (kind, data)
                }
                Some("image")
                    if agent == "claude"
                        && part["source"]["type"] == "base64"
                        && !reader::hidden(&part["source"]) =>
                {
                    (
                        part["source"]["media_type"].as_str().unwrap_or_default(),
                        part["source"]["data"].as_str().unwrap_or_default(),
                    )
                }
                Some("image") if matches!(agent, "pi" | "droid") => (
                    part["mimeType"].as_str().unwrap_or_default(),
                    part["data"].as_str().unwrap_or_default(),
                ),
                _ => continue,
            };
            if let Some(chip) = self.chip(kind, encoded, pos, i, chips.len() + 1) {
                chips.push(chip);
            }
        }
        chips
    }

    fn chip(
        &mut self,
        kind: &str,
        encoded: &str,
        pos: u64,
        i: usize,
        number: usize,
    ) -> Option<Value> {
        let (ext, mime) = FORMATS.into_iter().find(|(_, m)| *m == kind)?;
        if encoded.len() < 4 || encoded.len() > MAX.div_ceil(3) * 4 || encoded.len() % 4 != 0 {
            return None;
        }
        let size = encoded.len() / 4 * 3
            - if encoded.ends_with("==") {
                2
            } else {
                usize::from(encoded.ends_with('='))
            };
        if size > MAX {
            return None;
        }
        let key = digest(format!("embedded:{pos}:{i}:{}", digest(encoded.as_bytes())).as_bytes());
        self.0
            .insert(key.clone(), Attachment::Embedded(mime, encoded.to_owned()));
        let name = format!("Image-{number}.{ext}");
        Some(json!({"name":name,"size":size,"picture":key}))
    }
}

fn project_path(cwd: &Path, home: &Path, link: &str) -> Option<PathBuf> {
    cwd.parent()?;
    let file = link.split(['?', '#']).next()?;
    let path = if let Some(rest) = file.strip_prefix("file://") {
        if !rest.starts_with('/') {
            return None;
        }
        preview::local_path(rest)?
    } else if let Some(rest) = file.strip_prefix("~/") {
        home.join(preview::local_path(rest)?)
    } else {
        cwd.join(preview::local_path(file)?)
    };
    let rel = path.strip_prefix(cwd).ok()?;
    // Allow only the standard report folder at the project root. Reject
    // traversal, hidden directories, symlinks and hard links on every tap.
    let content = rel.strip_prefix(".report").unwrap_or(rel);
    preview::html::plain(content).then_some(path)
}

fn read(path: &Path) -> Option<Document> {
    let mime = mime(path)?;
    Document::picture(preview::read_local(path, MAX as u64)?, mime)
}

pub(super) fn resolve(
    history: &Messages,
    cwd: &Path,
    home: &Path,
    key: &str,
) -> Result<Document, &'static str> {
    for m in &history.messages {
        if m["user"] == true {
            if m["attachments"]
                .as_array()
                .is_some_and(|files| files.iter().any(|f| f["picture"] == key))
            {
                return match history.pictures.0.get(key).ok_or_else(changed)? {
                    Attachment::Upload(path) => read(path),
                    Attachment::Embedded(mime, encoded) => STANDARD
                        .decode(encoded)
                        .ok()
                        .and_then(|data| Document::picture(data, mime)),
                }
                .ok_or_else(unavailable);
            }
        } else if let Some(link) = m["pictures"]
            .as_array()
            .and_then(|files| files.iter().find(|f| f["key"] == key))
            .and_then(|f| f["link"].as_str())
        {
            return project_path(cwd, home, link)
                .and_then(|p| read(&p))
                .ok_or_else(unavailable);
        }
    }
    Err(changed())
}
