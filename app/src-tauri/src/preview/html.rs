//! A preview URL is an opaque, short-lived handle, never a filesystem URL.
//! It belongs to one live terminal and an immutable copy of one linked page.
use super::{
    answer_links, bound_session, local_path, matches_label, read_local, valid_label, App, File,
    HashSet, LazyLock, Path, PathBuf, Regex, State, MAX_BYTES, UNAVAILABLE,
};
use serde::{Deserialize, Serialize};
use std::path::Component;
use tauri::{
    http::{Request, Response},
    Manager, UriSchemeContext, UriSchemeResponder, Wry,
};
use uuid::Uuid;

pub(crate) const MAX_HTML: u64 = 32 * 1024 * 1024;
const MAX_SUPPORT_FILE: u64 = 2 * 1024 * 1024;

#[cfg(test)]
#[path = "html_tests.rs"]
mod tests;

#[derive(Deserialize)]
pub struct HtmlTab {
    label: String,
    // Line number (zero on a narrow pane) and the visible prefix, never a path.
    lines: Vec<(usize, String)>,
}

pub(crate) fn plain(relative: &Path) -> bool {
    relative
        .components()
        .all(|c| matches!(c, Component::Normal(s) if !s.as_encoded_bytes().starts_with(b".")))
}

pub(super) fn target(cwd: &Path, home: &Path, link: &str) -> Option<PathBuf> {
    let path = cwd.join(local_path(link.split(['#', '?']).next()?)?);
    let ext = path.extension()?.to_str()?;
    if !["html", "htm"].iter().any(|s| ext.eq_ignore_ascii_case(s)) {
        return None;
    }
    if cwd.parent().is_some() && path.strip_prefix(cwd).is_ok_and(plain) {
        return Some(path);
    }
    // Reports may be written to the main checkout while an agent works in
    // another tree. Only admit an explicit answer link into a report folder.
    if home.parent().is_some() {
        if let Ok(relative) = path.strip_prefix(home.join(".local/share/agent-reports")) {
            return (relative.components().count() >= 3 && plain(relative)).then_some(path);
        }
    }
    let folder = path.parent()?;
    let reports = folder.parent()?;
    let project = reports.parent()?;
    if reports.file_name()? != ".report"
        || folder.file_name()?.as_encoded_bytes().starts_with(b".")
        || path.file_name()?.as_encoded_bytes().starts_with(b".")
    {
        return None;
    }
    [cwd, home]
        .iter()
        .any(|base| base.parent().is_some() && project.strip_prefix(base).is_ok_and(plain))
        .then_some(path)
}

impl HtmlTab {
    fn valid(&self) -> bool {
        !self.lines.is_empty()
            && self.lines.len() <= 12
            && self
                .lines
                .iter()
                .all(|(_, line)| !line.is_empty() && line.len() <= 512)
            && self.label.len() <= 256
            && self.label.split('/').all(valid_label)
    }

    fn matches(&self, path: &Path) -> bool {
        let mut ancestors = path.ancestors();
        self.label
            .rsplit('/')
            .all(|part| ancestors.next().is_some_and(|p| matches_label(part, p)))
    }

    fn visible(&self, source: &str) -> bool {
        // Two links named index.html are common. Check what Codex actually
        // painted, including when it shortens both the folder and file name.
        let mut rows = source.lines().enumerate();
        self.lines.iter().all(|(number, sample)| {
            if *number == 0 {
                return source.contains(sample);
            }
            rows.find(|(i, _)| i + 1 >= *number)
                .is_some_and(|(i, row)| i + 1 == *number && row.trim_start().starts_with(sample))
        })
    }
}

fn resolve(tab: &HtmlTab, cwd: &Path, home: &Path, log: File) -> Option<(PathBuf, String)> {
    if !tab.valid() || !cwd.is_absolute() {
        return None;
    }
    let mut paths = HashSet::new();
    answer_links(log, |link| {
        if let Some(path) = target(cwd, home, link).filter(|p| tab.matches(p)) {
            paths.insert(path);
        }
        (paths.len() <= 32).then_some(())
    })?;
    let mut matched = None;
    let mut budget = MAX_HTML * 2;
    for path in paths {
        let Some(bytes) = read_local(&path, MAX_HTML) else {
            continue;
        };
        budget = budget.checked_sub(bytes.len() as u64)?;
        let Ok(source) = String::from_utf8(bytes) else {
            continue;
        };
        if !source.contains('\0') && tab.visible(source.trim_start_matches('\u{feff}')) {
            if matched.is_some() {
                return None;
            }
            matched = Some((path, source));
        }
    }
    matched
}

#[derive(Clone, Serialize)]
pub struct Ticket {
    id: String,
    interactive: Option<String>,
}

pub struct Page {
    pub(super) ticket: Ticket,
    path: PathBuf,
    pub(super) source: String,
}

fn key() -> String {
    Uuid::new_v4().simple().to_string()
}

impl Page {
    pub(super) fn new(path: PathBuf, source: String) -> Self {
        // This controls whether to offer the button. CSP enforces the actual
        // script policy independently, including for inline event handlers.
        static SCRIPTS: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?i)<script[\s/>]|\son[a-z]+\s*=").unwrap());
        let ticket = Ticket {
            id: key(),
            interactive: SCRIPTS.is_match(&source).then(key),
        };
        Self {
            ticket,
            path,
            source,
        }
    }

    pub fn owns(&self, id: &str) -> bool {
        self.ticket.id == id || self.ticket.interactive.as_deref() == Some(id)
    }

    fn document(&self, interactive: bool) -> Response<Vec<u8>> {
        // In reading mode only the host's keyboard bridge can run. The second
        // URL is never placed in the embedded page and requires a user action.
        let nonce = key();
        let scripts = if interactive {
            "'unsafe-inline' vimber-preview:".to_owned()
        } else {
            format!("'nonce-{nonce}'")
        };
        let policy = format!(
            "default-src 'none'; base-uri 'none'; form-action 'none'; \
            frame-src 'none'; object-src 'none'; connect-src 'none'; worker-src 'none'; \
            style-src 'unsafe-inline' vimber-preview:; img-src data: blob: vimber-preview:; \
            font-src data: vimber-preview:; script-src {scripts}"
        );
        let bridge = include_str!("bridge.js");
        let source = self.source.trim_start_matches('\u{feff}');
        let html = format!("<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"{policy}\"><script nonce=\"{nonce}\">{bridge}</script>{source}");
        response("text/html; charset=utf-8", html.into_bytes(), &policy)
    }

    fn resource(&self, name: &str, interactive: bool) -> Option<Response<Vec<u8>>> {
        let relative = local_path(name)?;
        if !plain(&relative) {
            return None;
        }
        // Only the report's assets and explicitly referenced relative files
        // can load. Never serve another HTML file, logs or arbitrary text.
        let path = relative.to_str()?;
        if !relative.starts_with("assets")
            && !self.source.contains(name)
            && !self.source.contains(path)
        {
            return None;
        }
        let ext = relative.extension()?.to_str()?.to_ascii_lowercase();
        let kind = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "css" => "text/css",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "js" | "mjs" if interactive => "text/javascript",
            _ => return None,
        };
        let file = self.path.parent()?.join(relative);
        let limit = if kind.starts_with("image/") {
            MAX_BYTES
        } else {
            MAX_SUPPORT_FILE
        };
        let bytes = read_local(&file, limit)?;
        Some(response(kind, bytes, "default-src 'none'; sandbox"))
    }
}

fn response(mime: &str, body: Vec<u8>, policy: &str) -> Response<Vec<u8>> {
    Response::builder()
        .header("Content-Type", mime)
        .header("Content-Security-Policy", policy)
        .header("Cache-Control", "no-store")
        .header("Referrer-Policy", "no-referrer")
        .header("X-Content-Type-Options", "nosniff")
        .body(body)
        .unwrap()
}

#[tauri::command(async)]
pub fn codex_html_preview(
    app: State<'_, App>,
    client: u32,
    tab: HtmlTab,
) -> Result<Ticket, &'static str> {
    let (cwd, _, log) = bound_session(&app, client)?;
    let (path, source) = resolve(&tab, &cwd, &crate::env::home_dir(), log).ok_or(UNAVAILABLE)?;
    let page = Page::new(path, source);
    let ticket = page.ticket.clone();
    app.clients.show_page(client, page).ok_or(UNAVAILABLE)?;
    Ok(ticket)
}

#[tauri::command]
pub fn close_html_preview(app: State<'_, App>, client: u32, id: String) {
    app.clients.close_page(client, &id);
}

fn lookup(app: &App, req: &Request<Vec<u8>>) -> Option<Response<Vec<u8>>> {
    if req.method() != "GET" || req.uri().authority()?.as_str() != "localhost" {
        return None;
    }
    let (id, name) = req.uri().path().strip_prefix('/')?.split_once('/')?;
    let page = app.clients.page(id)?;
    let interactive = page.ticket.interactive.as_deref() == Some(id);
    if name == "index.html" {
        return Some(page.document(interactive));
    }
    page.resource(name, interactive)
}

pub fn serve(
    ctx: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    respond: UriSchemeResponder,
) {
    let handle = ctx.app_handle().clone();
    let main = ctx.webview_label() == "main";
    tauri::async_runtime::spawn_blocking(move || {
        let result = main
            .then(|| lookup(&handle.state::<App>(), &request))
            .flatten();
        respond.respond(
            result.unwrap_or_else(|| Response::builder().status(404).body(Vec::new()).unwrap()),
        );
    });
}
