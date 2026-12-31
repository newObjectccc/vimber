//! HTML discovery belongs to Vimber. The live tmux pane works even for an
//! unknown CLI. A verified conversation can additionally recover Markdown
//! destinations which a CLI displays as a label without a path.
use super::{
    history,
    html::{self, Page, Ticket, MAX_HTML},
    open_local, read_local, reader, App, File, HashSet, LazyLock, Path, PathBuf, Regex, Run, State,
    UNAVAILABLE,
};
use serde::Serialize;
use uuid::Uuid;

const MAX_LINKS: usize = 32;

#[cfg(test)]
#[path = "links_tests.rs"]
mod tests;

static HTML: LazyLock<regex::bytes::Regex> = LazyLock::new(|| {
    regex::bytes::Regex::new(r"(?i-u)\.htm|http://(?:localhost|127\.0\.0\.1|\[::1\]):").unwrap()
});

fn caption(label: &str) -> String {
    label
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect()
}

#[derive(Clone, Serialize)]
pub struct Offer {
    pub id: String,
    path: PathBuf,
    label: String,
    link: String,
    aliases: Vec<String>,
}

fn offer(path: PathBuf, label: &str, link: &str) -> Offer {
    Offer {
        id: Uuid::new_v4().simple().to_string(),
        path,
        label: caption(label),
        link: link.to_owned(),
        aliases: vec![],
    }
}

pub(crate) fn from_link(cwd: &Path, home: &Path, link: &str) -> Option<PathBuf> {
    if !cwd.is_absolute() || link.len() > 4096 {
        return None;
    }
    let link = link.split(['?', '#']).next()?;
    let file = link.strip_prefix("file://").unwrap_or(link);
    if file != link && !file.starts_with('/') {
        return None;
    }
    if let Some(relative) = file.strip_prefix("~/") {
        return html::target(cwd, home, &format!("{}/{relative}", home.to_str()?));
    }
    html::target(cwd, home, file)
}

fn plain(text: &str, pattern: &regex::bytes::Regex, add: &mut impl FnMut(&str, &str) -> bool) -> bool {
    // Never reinterpret the tail of an https:// URL as a local file.
    for token in text.split(|c: char| c.is_whitespace() || "\"'`<>()（）【】。，、；：".contains(c))
    {
        if pattern.is_match(token.as_bytes()) && !add("", token.trim_end_matches([',', ';', '.', '!']))
        {
            return false;
        }
    }
    true
}

// The mobile history can offer the same destinations without opening any files.
// Stop scanning as soon as the caller reaches its own budget.
pub(crate) fn visit(text: &str, add: impl FnMut(&str, &str) -> bool) {
    visit_matching(text, &HTML, add);
}

pub(crate) fn visit_matching(
    text: &str,
    pattern: &regex::bytes::Regex,
    mut add: impl FnMut(&str, &str) -> bool,
) {
    // Consume entire Markdown links so labels and spaces in destinations
    // are preserved, even if the label happens to be a file name.
    static LINK: LazyLock<Regex> = LazyLock::new(|| {
        // A quoted Markdown title belongs to the label, never the path.
        Regex::new(r#"\[([^\]\r\n]*)\]\(\s*<?((?:[^<>\r\n()]|\([^()\r\n]*\))*?)>?(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^()\r\n]*\)))?\s*\)"#).unwrap()
    });
    for line in text.lines().rev() {
        if !pattern.is_match(line.as_bytes()) {
            continue;
        }
        let mut after = 0;
        for found in LINK.captures_iter(line) {
            if !plain(&line[after..found.get(0).unwrap().start()], pattern, &mut add)
                || !add(&found[1], found[2].trim())
            {
                return;
            }
            after = found.get(0).unwrap().end();
        }
        if !plain(&line[after..], pattern, &mut add) {
            break;
        }
    }
}

struct Candidates<'a> {
    cwd: &'a Path,
    home: &'a Path,
    checked: HashSet<PathBuf>,
    results: Vec<Offer>,
}

impl<'a> Candidates<'a> {
    fn new(cwd: &'a Path, home: &'a Path) -> Self {
        Self {
            cwd,
            home,
            checked: HashSet::new(),
            results: vec![],
        }
    }

    fn full(&self) -> bool {
        self.results.len() >= MAX_LINKS || self.checked.len() >= MAX_LINKS * 4
    }

    fn add(&mut self, label: &str, link: &str) {
        let Some(path) = from_link(self.cwd, self.home, link) else {
            return;
        };
        if !self.checked.insert(path.clone()) {
            if let Some(item) = self.results.iter_mut().find(|o| o.path == path) {
                if !label.is_empty() && item.label.is_empty() {
                    item.label = caption(label);
                }
                if item.link != link
                    && item.aliases.len() < 4
                    && !item.aliases.iter().any(|s| s == link)
                {
                    item.aliases.push(link.to_owned());
                }
            }
            return;
        }
        if open_local(&path).is_some() {
            self.results.push(offer(path, label, link));
        }
    }

    fn text(&mut self, text: &str) {
        if self.full() {
            return;
        }
        visit(text, |label, link| {
            self.add(label, link);
            !self.full()
        });
    }

    fn replies(&mut self, file: File, agent: &str, sid: &str) {
        let Some((bytes, partial)) = reader::read_tail(file) else {
            return;
        };
        if agent == "grok" {
            if let Some(text) = crate::grok::last_reply(&bytes, partial, sid) {
                self.text(&text);
            }
            return;
        }
        let start = if partial {
            bytes
                .iter()
                .position(|&b| b == b'\n')
                .map_or(bytes.len(), |n| n + 1)
        } else {
            0
        };
        for line in bytes[start..].rsplit(|&b| b == b'\n') {
            if self.full() {
                break;
            }
            if line.len() > 1024 * 1024 || !HTML.is_match(line) {
                continue;
            }
            let Ok(v) = serde_json::from_slice(line) else {
                continue;
            };
            if reader::final_answer(agent, &v) {
                if let Some((false, text)) = reader::bound_message(agent, sid, &v) {
                    self.text(&text);
                }
            }
        }
    }
}

fn session(app: &App, client: u32) -> Result<(String, Run), &'static str> {
    let target = app.clients.target(client).ok_or(UNAVAILABLE)?;
    let card = target.strip_prefix("vc-").ok_or(UNAVAILABLE)?;
    let run = Run::load(&app.core().map_err(|_| UNAVAILABLE)?.status_dir(), card)
        .ok()
        .flatten()
        .ok_or(UNAVAILABLE)?;
    Ok((target, run))
}

#[tauri::command(async)]
pub fn list_html_previews(
    app: State<'_, App>,
    client: u32,
    label: Option<String>,
) -> Result<Vec<Offer>, &'static str> {
    let (target, run) = session(&app, client)?;
    let core = app.core().map_err(|_| UNAVAILABLE)?;
    let cwd = Path::new(&run.cwd);
    let home = crate::env::home_dir();
    let mut files = Candidates::new(cwd, &home);
    // Only run on explicit user action. Never scan histories on a PTY redraw.
    if let Ok(text) = core.tmux.run(&[
        "capture-pane",
        "-p",
        "-J",
        "-S",
        "-100",
        "-t",
        &format!("={target}:"),
    ]) {
        files.text(&text);
    }
    if let Some(sid) = run.sid.as_deref() {
        let log = match run.agent.as_str() {
            "codex" | "grok" => core
                .monitor
                .lock()
                .ok()
                .and_then(|m| m.bound_log(&target, sid)),
            agent => {
                history::root(agent).and_then(|root| history::locate(&root, agent, sid, cwd).ok())
            }
        };
        if let Some(file) = log.and_then(|path| open_local(&path)) {
            files.replies(file, &run.agent, sid);
        }
    }
    // A click on unrelated styled terminal output must not invalidate the
    // open page's reload handle or replace the current chooser's selection.
    if let Some(label) = label {
        files
            .results
            .retain(|item| !label.is_empty() && item.label == label);
        if files.results.is_empty() {
            return Ok(vec![]);
        }
    }
    app.clients
        .offer_pages(client, files.results.clone())
        .ok_or(UNAVAILABLE)?;
    Ok(files.results)
}

// The native panel is the only way to authorize a file outside this session.
// Never accept a path from a webview, an iframe or the CLI as a chooser result.
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn choose_html_file(window: tauri::WebviewWindow, app: State<'_, App>, client: u32) -> Result<Option<Offer>, &'static str> {
    let (_, run) = session(&app, client)?;
    let Some(path) = crate::linux::choose(&window, crate::linux::Picker::Html, Some(Path::new(&run.cwd)))? else {
        return Ok(None);
    };
    let item = offer(path, "", "");
    app.clients.offer_pages(client, vec![item.clone()]).ok_or(UNAVAILABLE)?;
    Ok(Some(item))
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn choose_html_file(app: State<'_, App>, client: u32) -> Result<Option<Offer>, &'static str> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseCancel, NSModalResponseOK};
    use objc2_foundation::{NSArray, NSString, NSURL};
    let (_, run) = session(&app, client)?;
    let panel = crate::open_panel(MainThreadMarker::new().ok_or(UNAVAILABLE)?)?;
    panel.setCanChooseFiles(true);
    panel.setCanChooseDirectories(false);
    panel.setCanCreateDirectories(false);
    panel.setAllowsMultipleSelection(false);
    let cwd = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&run.cwd), true);
    panel.setDirectoryURL(Some(&cwd));
    #[allow(deprecated)]
    panel.setAllowedFileTypes(Some(&NSArray::<NSString>::from_slice(&[
        &NSString::from_str("html"),
        &NSString::from_str("htm"),
    ])));
    let result = panel.runModal();
    if result == NSModalResponseCancel {
        return Ok(None);
    }
    if result != NSModalResponseOK {
        return Err(UNAVAILABLE);
    }
    let path = panel.URL().and_then(|url| url.path()).ok_or(UNAVAILABLE)?;
    let item = offer(PathBuf::from(path.to_string()), "", "");
    app.clients
        .offer_pages(client, vec![item.clone()])
        .ok_or(UNAVAILABLE)?;
    Ok(Some(item))
}

fn read_page(path: PathBuf) -> Result<Page, &'static str> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    if !ext.eq_ignore_ascii_case("html") && !ext.eq_ignore_ascii_case("htm") {
        return Err(UNAVAILABLE);
    }
    let bytes = read_local(&path, MAX_HTML).ok_or(UNAVAILABLE)?;
    let source = String::from_utf8(bytes).map_err(|_| UNAVAILABLE)?;
    if source.contains('\0') {
        return Err(UNAVAILABLE);
    }
    Ok(Page::new(path, source))
}

#[tauri::command(async)]
pub fn open_html_preview(
    app: State<'_, App>,
    client: u32,
    id: String,
) -> Result<Ticket, &'static str> {
    let item = app.clients.offered_page(client, &id).ok_or(UNAVAILABLE)?;
    let page = read_page(item.path)?;
    let ticket = page.ticket.clone();
    app.clients.show_page(client, page).ok_or(UNAVAILABLE)?;
    Ok(ticket)
}

#[tauri::command(async)]
pub fn html_preview_source(
    app: State<'_, App>,
    client: u32,
    id: String,
) -> Result<String, &'static str> {
    Ok(app
        .clients
        .client_page(client, &id)
        .ok_or(UNAVAILABLE)?
        .source
        .clone())
}
