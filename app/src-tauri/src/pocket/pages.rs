//! A paired phone selects a destination already shown in a visible answer.
//! Paths, native handles and the resource list stay on the Mac.
use super::{binding, digest, messages, source as transcript, uploads::CHUNK, App, Item, Messages};
use crate::{language::text, preview::links};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use source::{loopback, Source};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

mod document;
pub(super) mod pictures;
mod source;
#[cfg(test)]
mod tests;

fn changed() -> &'static str {
    text(
        "Reopen this session and choose the HTML link again.",
        "请重新打开会话，再点一次 HTML 链接。",
    )
}

fn unavailable() -> &'static str {
    text(
        "Check that the HTML file is still in the shared project and is at most 2 MiB.",
        "请确认文件仍在共享项目内，且 HTML 大小不超过 2 MiB。",
    )
}

pub(super) fn offers(body: &str, budget: &mut usize) -> Vec<Value> {
    let mut pages = vec![];
    if *budget == 0 {
        return pages;
    }
    links::visit(body, |_, link| {
        let file = link.split(['?', '#']).next().unwrap_or_default();
        let ext = file.rsplit('.').next().unwrap_or_default();
        let port = loopback(link).map(|address| address.port);
        let local = !file.starts_with("//")
            && (!file.contains(':') || file.starts_with("file:///"))
            && (ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm"));
        if link.len() <= 4096
            && (local || port.is_some())
            && !pages.iter().any(|p: &Value| p["link"] == link)
        {
            pages.push(json!({"link":link, "key":digest(link.as_bytes()), "port":port}));
            *budget -= 1;
        }
        *budget > 0
    });
    pages
}

fn resolve(
    history: &Messages,
    cwd: &Path,
    home: &Path,
    key: &str,
    port: Option<u16>,
) -> Result<document::Document, &'static str> {
    let link = history
        .messages
        .iter()
        .filter_map(|m| m["pages"].as_array())
        .flatten()
        .find(|page| page["key"] == key)
        .and_then(|page| page["link"].as_str())
        .ok_or_else(changed)?;
    if let Some(address) = loopback(link) {
        if Some(address.port) != port {
            return Err(changed());
        }
        let (source, base, bytes) =
            address
                .open(crate::preview::html::MAX_HTML)
                .ok_or_else(|| {
                    text(
                        "Can’t reach this HTML page. Check the preview server on your Mac.",
                        "无法连接到此网页，请检查 Mac 上的预览服务。",
                    )
                })?;
        return document::build(source, &base, &bytes);
    }
    // A desktop may open a report in a sibling checkout. A device is
    // authorized for the selected project alone, even for .report links.
    let path = links::from_link(cwd, home, link)
        .filter(|p| cwd.parent().is_some() && p.starts_with(cwd))
        .ok_or_else(unavailable)?;
    let bytes = crate::preview::read_local(&path, crate::preview::html::MAX_HTML)
        .ok_or_else(unavailable)?;
    document::build(Source::File, path.parent().ok_or_else(unavailable)?, &bytes)
}

struct Preview {
    run: String,
    document: document::Document,
    index: usize,
    offset: usize,
    updated: Instant,
}

impl Preview {
    fn read(&mut self, run: &str, index: usize, offset: usize) -> Result<Value, &'static str> {
        if self.run != run
            || self.index != index
            || self.offset != offset
            || self.updated.elapsed() > Duration::from_secs(75)
        {
            return Err(changed());
        }
        if index > 0 && offset == 0 {
            self.document.load(index - 1)?;
        }
        let part = &self.document;
        let size = part.bytes.len();
        let end = size.min(offset + CHUNK);
        let data = STANDARD.encode(&part.bytes[offset..end]);
        let count = part.assets.len();
        if end == size {
            self.index += 1;
            self.offset = 0;
            self.document.bytes = vec![];
        } else {
            self.offset = end;
        }
        self.updated = Instant::now();
        Ok(json!({
            "index":index, "offset":offset, "size":size, "data":data,
            "mime":self.document.mime, "count":count, "partial":self.document.partial,
        }))
    }
}

#[derive(Default)]
pub struct Previews(Mutex<HashMap<String, Preview>>);

#[tauri::command(async)]
pub fn pocket_html_open(
    app: State<'_, App>,
    item: Item,
    revision: String,
    key: String,
    port: Option<u16>,
    picture: Option<bool>,
) -> Result<String, String> {
    let core = app.core()?;
    let (file, version) = transcript(core, &item)?;
    if version != revision {
        return Err(changed().into());
    }
    let sid = item.sid.as_deref().ok_or_else(changed)?;
    let history = messages(file, &item.agent, sid, version, &core.home, None)?;
    let cwd = Path::new(&item.cwd);
    let home = crate::env::home_dir();
    let document = if picture == Some(true) {
        if port.is_some() {
            return Err(changed().into());
        }
        pictures::resolve(&history, cwd, &home, &key)?
    } else {
        resolve(&history, cwd, &home, &key, port)?
    };
    let run = binding(core, &item)?.key;
    let mut pages = app.pages.0.lock().map_err(|_| changed())?;
    pages.retain(|_, p| p.updated.elapsed() < Duration::from_secs(75));
    if pages.len() >= 12 {
        return Err(changed().into());
    }
    let handle = uuid::Uuid::new_v4().simple().to_string();
    pages.insert(
        handle.clone(),
        Preview {
            run,
            document,
            index: 0,
            offset: 0,
            updated: Instant::now(),
        },
    );
    Ok(handle)
}

#[tauri::command(async)]
pub fn pocket_html_chunk(
    app: State<'_, App>,
    item: Item,
    handle: String,
    index: usize,
    offset: usize,
) -> Result<Value, String> {
    let run = binding(app.core()?, &item)?;
    // Never hold the shared lock during file IO.
    let mut page = app
        .pages
        .0
        .lock()
        .map_err(|_| changed())?
        .remove(&handle)
        .ok_or_else(changed)?;
    let part = page.read(&run.key, index, offset)?;
    if page.index <= page.document.assets.len() {
        app.pages
            .0
            .lock()
            .map_err(|_| changed())?
            .insert(handle, page);
    }
    Ok(part)
}

#[tauri::command(async)]
pub fn pocket_html_close(app: State<'_, App>, handle: String) {
    if let Ok(mut pages) = app.pages.0.lock() {
        pages.remove(&handle);
    }
}
