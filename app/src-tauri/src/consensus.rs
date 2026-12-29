//! A Markdown file is the source of truth for its contents. A prompt reads the most
//! recent atomically saved graph by canvas card id, even after the GUI quits.
//! CLIs without a prompt hook that reread instruction files get a folder of
//! links to the same Markdown, kept in step with every saved graph.
//! No project-wide instructions, per-agent file copies, or keystroke injection.

use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{symlink, DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

#[derive(Deserialize)]
pub struct Note {
    pub id: String,
    pub ws: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: String,
    pub title: String,
    pub path: String,
    pub lines: Vec<String>,
    pub bytes: u64,
    pub revision: String,
    pub error: Option<String>,
    pub editing: bool,
}

#[derive(Deserialize)]
struct Card {
    id: String,
    ws: String,
    #[serde(default)]
    agent: String,
    #[serde(default)]
    consensus: Vec<String>,
    #[serde(default, rename = "linkVersion")]
    link_version: String,
}

#[derive(Deserialize, Default)]
struct Graph {
    #[serde(default)]
    language: serde_json::Value,
    #[serde(default)]
    cards: Vec<Card>,
    #[serde(default)]
    notes: Vec<Note>,
}

#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Receipt {
    pub version: String,
    // Only ids and revision stamps. Never persist document contents here.
    pub files: BTreeMap<String, String>,
    pub shortened: Vec<String>,
}

pub fn receipt(home: &Path, id: &str) -> Option<Receipt> {
    let bytes = fs::read(home.join("status").join(format!("{id}.consensus"))).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn save_receipt(home: &Path, id: &str, receipt: &Receipt) {
    let dir = home.join("status");
    let path = dir.join(format!("{id}.consensus"));
    let tmp = dir.join(format!("{id}.consensus.{}.tmp", Uuid::new_v4()));
    if fs::write(&tmp, serde_json::to_vec(receipt).unwrap_or_default()).is_ok() {
        let _ = fs::rename(tmp, path);
    }
}

// On resume, a previous CLI turn can still be part of the transcript. Keep
// enough metadata to revoke its instructions but never show it as a new read.
pub fn reset_delivery(home: &Path, id: &str) {
    if let Some(mut old) = receipt(home, id) {
        old.version.clear();
        save_receipt(home, id, &old);
    }
}

impl Note {
    pub fn target(&self) -> String {
        format!("vc-{}-nvim", self.id)
    }

    fn folder(&self, home: &Path) -> Result<PathBuf, String> {
        if self
            .id
            .strip_prefix("md-")
            .and_then(|s| Uuid::parse_str(s).ok())
            .is_none_or(|id| format!("md-{id}") != self.id)
            || !Path::new(&self.ws).is_absolute()
        {
            return Err(crate::language::text("Invalid shared context card ID", "共识卡片标识无效").into());
        }
        // A readable name plus a stable path discriminator, including for
        // two checkouts with the same directory name. Not used for access checks.
        let slug: String = Path::new(&self.ws)
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .chars()
            .take(40)
            .map(|c| if c.is_alphanumeric() || c == '-' { c } else { '_' })
            .collect();
        let key = self
            .ws
            .bytes()
            .fold(0xcbf29ce484222325u64, |h, c| (h ^ u64::from(c)).wrapping_mul(0x100000001b3));
        let root = home.join("consensus");
        let folder = root.join(format!("{slug}-{key:016x}"));
        if root.is_symlink() || folder.is_symlink() {
            return Err(crate::language::text("The shared context folder cannot be a symbolic link", "共识目录不能是符号链接").into());
        }
        Ok(folder)
    }

    pub(crate) fn file(&self, home: &Path) -> Result<PathBuf, String> {
        Ok(self.folder(home)?.join(format!("{}.md", self.id)))
    }

    pub fn existing_file(&self, home: &Path) -> Result<PathBuf, String> {
        let path = self.file(home)?;
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
            return Err(crate::tr_format!("Shared context file missing or invalid. Restore {}.", "找不到共识文件或文件类型不符，请恢复 {}", path.display()));
        }
        Ok(path)
    }
}

pub fn create(home: &Path, ws: String, title: String) -> Result<Preview, String> {
    let note = Note { id: format!("md-{}", Uuid::new_v4()), ws };
    let dir = note.folder(home)?;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir)
        .map_err(|e| crate::tr_format!("Can’t create shared context folder · {e}", "创建共识目录失败：{e}"))?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(note.file(home)?)
        .map_err(|e| crate::tr_format!("Can’t create shared context · {e}", "创建共识失败：{e}"))?;
    if !title.trim().is_empty() {
        writeln!(file, "# {}\n", title.trim()).map_err(|e| crate::tr_format!("Can’t write title · {e}", "写入标题失败：{e}"))?;
    }
    Ok(preview(home, &note, false))
}

struct Document {
    data: String,
    revision: String,
    bytes: u64,
}

// Bound the work on each poll. A long document is always editable in nvim.
const HEAD: usize = 32 * 1024;
const INLINE: usize = 6_000;

fn read(home: &Path, note: &Note) -> Result<Document, String> {
    let file = File::open(note.existing_file(home)?).map_err(|e| e.to_string())?;
    let m = file.metadata().map_err(|e| e.to_string())?;
    let mut buf = vec![];
    file.take(HEAD as u64).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    if let Err(e) = std::str::from_utf8(&buf) {
        if e.error_len().is_some() || m.len() <= HEAD as u64 {
            return Err(crate::language::text("Invalid file encoding. Save as UTF-8.", "文件编码无效，请用 UTF-8 保存").into());
        }
        buf.truncate(e.valid_up_to());
    }
    let data = String::from_utf8(buf).map_err(|e| e.to_string())?;
    if data.contains('\0') {
        return Err(crate::language::text("Shared context requires plain-text Markdown", "共识需要纯文本 Markdown").into());
    }
    let revision = format!("{}:{}:{}:{}", m.ino(), m.len(), m.mtime(), m.mtime_nsec());
    Ok(Document { data, revision, bytes: m.len() })
}

pub fn preview(home: &Path, note: &Note, editing: bool) -> Preview {
    let mut out = Preview {
        id: note.id.clone(),
        editing,
        path: note.file(home).map(|p| p.display().to_string()).unwrap_or_default(),
        ..Default::default()
    };
    match read(home, note) {
        Err(e) => out.error = Some(e),
        Ok(doc) => {
            out.revision = doc.revision;
            out.bytes = doc.bytes;
            let mut lines = doc.data.lines().map(str::trim).filter(|s| !s.is_empty());
            let first = lines.next().unwrap_or_default().trim_start_matches('\u{feff}');
            out.title = first.trim_start_matches('#').trim().chars().take(80).collect();
            out.lines = lines.take(6).map(|s| s.chars().take(100).collect()).collect();
        }
    }
    out
}

fn graph(home: &Path) -> Option<Graph> {
    // This is a read-only hook: do not use store::load, which repairs broken files.
    // The graph also holds terminal previews. Parse from memory to avoid
    // single-byte file reads for each character of those skipped previews.
    let state: Graph = serde_json::from_slice(&fs::read(home.join("state.json")).ok()?).ok()?;
    // This hook is a separate process. Read the preference from the same
    // snapshot as the links, without creating or repairing any profile files.
    crate::language::set(state.language.as_str());
    Some(state)
}

fn linked<'a>(state: &'a Graph, id: &str) -> Option<(&'a Card, Vec<&'a Note>)> {
    let mut matches = state.cards.iter().filter(|c| c.id == id);
    let card = matches.next()?;
    if matches.next().is_some() {
        return None;
    }
    let mut seen = HashSet::new();
    let notes = state
        .notes
        .iter()
        .filter(|n| n.ws == card.ws && card.consensus.contains(&n.id) && seen.insert(&n.id))
        .collect::<Vec<_>>();
    Some((card, notes))
}

/// The folder a CLI reads by itself on every prompt. It exists only while
/// something is linked to the card.
pub fn folder(home: &Path, card: &str) -> PathBuf {
    home.join("context").join(card)
}

const GUIDE: &str = "vimber.md";

/// Take away what an earlier graph offered. Leave anything that is not ours.
fn clear(dir: &Path, keep: &HashSet<&str>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_str().unwrap_or_default();
        let ours = name == GUIDE || name.starts_with("md-") || name.ends_with(".tmp");
        if ours && !keep.contains(name) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Follow the graph that was just saved. Edits need no update, because each
/// entry is a link to the original note.
pub fn sync(home: &Path, state: &serde_json::Value) {
    let state = Graph::deserialize(state).unwrap_or_default();
    let root = home.join("context");
    if root.is_symlink() {
        return;
    }
    let mut kept = HashSet::new();
    for card in state.cards.iter().filter(|c| crate::agents::reads_files(&c.agent) && crate::history::valid_card(&c.id)) {
        let Some((_, notes)) = linked(&state, &card.id).filter(|(_, notes)| !notes.is_empty()) else { continue };
        kept.insert(card.id.as_str());
        let _ = share(home, &folder(home, &card.id), &notes);
    }
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let path = entry.path();
        if !path.is_symlink() && !entry.file_name().to_str().is_some_and(|name| kept.contains(name)) {
            clear(&path, &HashSet::new());
            let _ = fs::remove_dir(path);
        }
    }
}

fn share(home: &Path, dir: &Path, notes: &[&Note]) -> std::io::Result<()> {
    let files: Vec<_> = notes.iter().filter_map(|n| Some((format!("{}.md", n.id), n.file(home).ok()?, *n))).collect();
    if dir.is_symlink() {
        fs::remove_file(dir)?;
    }
    fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    // Unlinking must take effect even if something below fails.
    clear(dir, &files.iter().map(|(name, ..)| name.as_str()).chain([GUIDE]).collect());
    // The CLI can read this folder at any moment. Only complete files get an .md name.
    let write = |name: &str, text: &str| {
        let path = dir.join(name);
        if !path.is_symlink() && fs::read_to_string(&path).is_ok_and(|old| old == text) {
            return Ok(());
        }
        let tmp = dir.join(format!("{}.tmp", Uuid::new_v4()));
        fs::write(&tmp, text)?;
        fs::rename(tmp, path)
    };
    write(GUIDE, crate::language::text(
        "# Shared context from Vimber\n\nThe user linked the Markdown files in this folder to this session. Every prompt includes their current saved text. Follow the current text and disregard earlier versions. The user has unlinked any file that is no longer included. Do not reuse or reread it.\n",
        "# Vimber 会话共识\n\n本文件夹里的 Markdown 由用户连接到本会话，每次提问都附上当前已保存的内容。请以当前内容为准，不沿用旧版本。没有再附上的文件表示用户已断开，请勿沿用或重新读取。\n",
    ))?;
    for (name, target, note) in files {
        let path = dir.join(&name);
        match read(home, note) {
            // The canvas shows this note as unavailable. A CLI must not get it either.
            Err(_) if fs::symlink_metadata(&target).is_ok() => {
                let _ = fs::remove_file(path);
            }
            Ok(doc) if doc.bytes > HEAD as u64 => write(&name, &crate::tr_format!(
                "This linked document is too long to include here. Before you answer, run \"$VC_STATUS_DIR/../hooks/vc-consensus.sh\" {} to read its current full text.\n", "这份共识较长，未直接附上。回答前请运行 \"$VC_STATUS_DIR/../hooks/vc-consensus.sh\" {} 读取当前全文。\n",
                note.id
            ))?,
            // A missing note works again as soon as the user restores it.
            _ if fs::read_link(&path).is_ok_and(|old| old == target) => {}
            _ => {
                let tmp = dir.join(format!("{}.tmp", Uuid::new_v4()));
                symlink(&target, &tmp)?;
                fs::rename(tmp, &path)?;
            }
        }
    }
    Ok(())
}

/// What the folder really offers right now. False marks a pointer to a long note.
pub fn shared_files(home: &Path, card: &str) -> BTreeMap<String, bool> {
    fs::read_dir(folder(home, card))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().is_file())
        .filter_map(|entry| Some((entry.file_name().to_str()?.strip_suffix(".md")?.to_owned(), entry.path().is_symlink())))
        .filter(|(id, _)| id.starts_with("md-"))
        .collect()
}

fn context(home: &Path, id: &str) -> Option<(String, Receipt)> {
    let state = graph(home)?;
    let (card, notes) = linked(&state, id)?;
    let mut ack = Receipt { version: card.link_version.clone(), ..Default::default() };
    let docs = notes
        .into_iter()
        .filter_map(|note| {
            let doc = read(home, note).ok()?;
            (!doc.data.trim().is_empty()).then_some((note, doc))
        })
        .collect::<Vec<_>>();
    // Distribute unused space from short notes before truncating longer ones,
    // while keeping the original order stable across edits.
    let mut lengths: Vec<_> =
        docs.iter().enumerate().map(|(i, (_, doc))| (doc.data.chars().count(), i)).collect();
    lengths.sort_unstable();
    let mut remaining = INLINE;
    let count = docs.len();
    let mut budgets = vec![0; count];
    for (rank, (length, i)) in lengths.into_iter().enumerate() {
        budgets[i] = length.min(remaining / (count - rank));
        remaining -= budgets[i];
    }
    let mut parts = Vec::with_capacity(count);
    for ((note, doc), budget) in docs.into_iter().zip(budgets) {
        let body: String = doc.data.chars().take(budget).collect();
        let mut part = format!("--- Markdown {} ---\n{}", note.id, body);
        if body.len() < doc.bytes as usize {
            ack.shortened.push(note.id.clone());
            part.push_str(&crate::tr_format!(
                "\n[Excerpt. Run \"$VC_STATUS_DIR/../hooks/vc-consensus.sh\" {} to read the full text of current connections.]", "\n[节选。可运行 \"$VC_STATUS_DIR/../hooks/vc-consensus.sh\" {} 读取当前连线全文。]",
                note.id
            ));
        }
        parts.push(part);
        ack.files.insert(note.id.clone(), doc.revision);
    }
    if parts.is_empty() {
        // Some CLIs replay past hook messages. Supersede those once, without
        // revealing any title, file path or content to a disconnected session.
        if !receipt(home, id)?.files.is_empty() {
            return Some((
                crate::language::text("No canvas context applies to this turn. All previously attached canvas context has expired. Do not reuse or reread it.", "本轮没有生效的画布共识。此前由画布附加的共识均已失效，请勿沿用或重新读取。").into(),
                ack,
            ));
        }
        return None;
    }
    let text = crate::tr_format!(
        "The user linked the following Markdown context to this session for this turn only. Use this version and disregard context from earlier turns.\n\n{}\n--- End of shared context ---", "以下是用户为本会话连接的 Markdown 共识，仅适用于本轮提问。以本次提供的版本为准，请勿沿用历史中的共识。\n\n{}\n--- 共识结束 ---",
        parts.join("\n\n")
    );
    Some((text, ack))
}

// Droid reads the display flag and additionalContext from the same object.
// Copilot ignores the nested form. With no links other agents still expect
// empty stdout.
fn prompt_output(text: Option<&str>, agent: &str) -> Option<serde_json::Value> {
    let droid = agent == "droid";
    let mut output = match text {
        Some(text) if agent == "copilot" => json!({"additionalContext":text}),
        Some(text) => json!({"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":text}}),
        None if droid => json!({}),
        None => return None,
    };
    if droid {
        output["suppressOutput"] = json!(true);
    }
    Some(output)
}

// The same executable can serve a CLI hook from tmux without starting any GUI.
// Optional document reads repeat the link check, including after disconnection.
pub fn emit(requested: Option<String>) {
    let (Ok(id), Some(status)) = (std::env::var("VC_SESSION"), std::env::var_os("VC_STATUS_DIR")) else {
        return;
    };
    let key = id;
    // VC_SESSION names one launch. VC_CARD_ID names the stable canvas card.
    // Older processes used the card ID directly. A superseded launch must
    // never receive documents or overwrite the current receipt.
    let id = std::env::var("VC_CARD_ID").unwrap_or_else(|_| key.clone());
    if !crate::history::valid_card(&id) { return; }
    let dir = PathBuf::from(status);
    let Some(home) = dir.parent().filter(|_| dir.is_absolute() && dir.ends_with("status")) else { return };
    match crate::run::Run::load(&dir, &id) {
        Ok(Some(run)) if run.key == key => {}
        Ok(None) if key == id => {}
        _ => return,
    }
    if let Some(wanted) = requested {
        let Some(state) = graph(home) else { return };
        let Some((_, notes)) = linked(&state, &id) else { return };
        let Some(note) = notes.iter().find(|n| n.id == wanted) else { return };
        if let Ok(path) = note.existing_file(home) {
            if let Ok(mut file) = File::open(path) {
                let _ = std::io::copy(&mut file, &mut std::io::stdout());
            }
        }
        return;
    }
    let agent = std::env::var("VC_AGENT").unwrap_or_default();
    let prompt = context(home, &id);
    let Some(payload) = prompt_output(prompt.as_ref().map(|(text, _)| text.as_str()), &agent) else { return };
    if writeln!(std::io::stdout().lock(), "{payload}").is_ok() {
        if let Some((_, receipt)) = prompt {
            save_receipt(home, &id, &receipt);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("vc-consensus-{}", Uuid::new_v4()));
            fs::create_dir_all(root.join("status")).unwrap();
            Self(root)
        }

        fn note(&self, ws: &str, title: &str) -> Note {
            let md = create(&self.0, ws.to_owned(), title.into()).unwrap();
            Note { id: md.id, ws: ws.to_owned() }
        }

        fn save(&self, graph: serde_json::Value) {
            crate::store::save(&self.0, &graph).unwrap();
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_droid_suppresses_success_with_or_without_prompt_context() {
        assert_eq!(prompt_output(None, "droid"), Some(json!({"suppressOutput":true})));
        for agent in ["claude", "codex", "qwen", "copilot"] {
            assert_eq!(prompt_output(None, agent), None);
        }
        let text = "# 约定\n引号 \" 和 {括号} 原样保留。";
        let context = json!({"hookEventName":"UserPromptSubmit", "additionalContext":text});
        assert_eq!(prompt_output(Some(text), "droid"), Some(json!({
            "suppressOutput":true, "hookSpecificOutput":context
        })));
        for agent in ["claude", "codex", "qwen", "gemini", "kimi", "zcode"] {
            assert_eq!(prompt_output(Some(text), agent), Some(json!({"hookSpecificOutput":context})));
        }
        assert_eq!(prompt_output(Some(text), "copilot"), Some(json!({"additionalContext":text})));
    }

    #[test]
    fn generated_files_are_private_unique_and_use_the_first_nonempty_line() {
        let f = Fixture::new();
        let a = f.note("/a/仓库 v1", "../../标题");
        let b = f.note("/b/仓库 v1", "另一个同名目录");
        let path = a.existing_file(&f.0).unwrap();
        assert!(path.starts_with(f.0.join("consensus")));
        assert_eq!(path.extension().unwrap(), "md");
        assert_eq!(fs::metadata(&path).unwrap().mode() & 0o077, 0);
        assert_eq!(fs::metadata(path.parent().unwrap()).unwrap().mode() & 0o077, 0);
        assert_ne!(path.parent(), b.existing_file(&f.0).unwrap().parent());
        assert_eq!(fs::read_to_string(&path).unwrap(), "# ../../标题\n\n");
        fs::write(&path, "\n # 中文标题\n\n- first\r\n   - second\n").unwrap();
        let info = preview(&f.0, &a, true);
        assert_eq!(info.title, "中文标题");
        assert_eq!(info.lines, ["- first", "- second"]);
        assert!(info.editing);
        assert_eq!(a.target(), format!("vc-{}-nvim", a.id));
    }

    #[test]
    fn hook_uses_the_profile_language_and_leaves_shared_text_untouched() {
        let f = Fixture::new();
        let a = f.note("/a", "用户原文 {0}");
        for (pref, prefix) in [(json!("zh-CN"), "以下是用户"), (json!(null), "The user linked"), (json!(2), "The user linked")] {
            f.save(json!({
                "language":pref,
                "cards":[{"id":"one","ws":"/a","consensus":[a.id]}],
                "notes":[{"id":a.id,"ws":"/a"}]
            }));
            let (prompt, _) = context(&f.0, "one").unwrap();
            assert!(prompt.starts_with(prefix));
            assert!(prompt.contains("用户原文 {0}"));
        }
    }

    #[test]
    fn prompt_reads_live_links_once_and_never_crosses_workspaces() {
        let f = Fixture::new();
        let a = f.note("/a", "共识甲");
        let b = f.note("/a", "共识乙");
        let c = f.note("/b", "其他项目");
        f.save(json!({
            "cards": [
                {"id":"main","ws":"/a","consensus":[a.id,b.id,a.id,c.id,"missing"],"linkVersion":"v1"},
                {"id":"other","ws":"/a","consensus":[b.id]},
                {"id":"empty","ws":"/a"}
            ],
            "notes": [{"id":a.id,"ws":"/a"},{"id":b.id,"ws":"/a"},{"id":c.id,"ws":"/b"}],
            "archive": [{"id":"old","ws":"/a","consensus":[a.id]}]
        }));
        let (text, ack) = context(&f.0, "main").unwrap();
        assert!(text.contains("共识乙") && !text.contains("其他项目"));
        assert_eq!(text.matches("共识甲").count(), 1);
        assert_eq!(ack.files.len(), 2);
        assert_eq!(ack.version, "v1");
        assert!(ack.shortened.is_empty());
        assert!(context(&f.0, "empty").is_none());
        assert!(context(&f.0, "old").is_none());
        assert!(!context(&f.0, "other").unwrap().0.contains("共识甲"));
        fs::write(a.existing_file(&f.0).unwrap(), "# Newly saved\n").unwrap();
        let (edited, ack2) = context(&f.0, "main").unwrap();
        assert!(edited.contains("Newly saved") && !edited.contains("共识甲"));
        assert_ne!(ack.files[&a.id], ack2.files[&a.id]);
        assert_eq!(ack.files[&b.id], ack2.files[&b.id]);
        fs::remove_file(b.existing_file(&f.0).unwrap()).unwrap();
        assert!(context(&f.0, "other").is_none());
        assert_eq!(context(&f.0, "main").unwrap().1.files.len(), 1);
    }

    #[test]
    fn files_read_by_a_cli_follow_the_saved_graph_and_the_original_note() {
        let f = Fixture::new();
        let a = f.note("/a", "共识甲");
        let b = f.note("/a", "共识乙");
        let c = f.note("/b", "其他项目");
        let notes = json!([{"id":a.id,"ws":"/a"},{"id":b.id,"ws":"/a"},{"id":c.id,"ws":"/b"}]);
        let save = |agent: &str, links: &[&str]| f.save(json!({
            "cards":[{"id":"one","ws":"/a","agent":agent,"consensus":links},
                {"id":"other","ws":"/a","agent":"mimo","consensus":[b.id]},
                {"id":"plain","ws":"/a","agent":"opencode"}],
            "notes":notes,
            "archive":[{"id":"old","ws":"/a","agent":"opencode","consensus":[a.id]}]
        }));
        let dir = folder(&f.0, "one");
        let text = |id: &str| fs::read_to_string(dir.join(format!("{id}.md"))).unwrap();
        save("opencode", &[&a.id, &b.id, &c.id, "missing"]);
        assert_eq!(shared_files(&f.0, "one"), BTreeMap::from([(a.id.clone(), true), (b.id.clone(), true)]));
        assert_eq!(fs::metadata(&dir).unwrap().mode() & 0o077, 0);
        assert!(text("vimber").starts_with("# Shared context from Vimber"));
        assert!(text(&a.id).contains("共识甲"));
        assert!(!folder(&f.0, "plain").exists() && !folder(&f.0, "old").exists());
        // An editor may write in place or replace the file. Neither needs another save.
        let note = a.existing_file(&f.0).unwrap();
        fs::write(&note, "# edited\n").unwrap();
        assert_eq!(text(&a.id), "# edited\n");
        fs::write(note.with_extension("new"), "# replaced\n").unwrap();
        fs::rename(note.with_extension("new"), &note).unwrap();
        assert_eq!(text(&a.id), "# replaced\n");
        save("opencode", &[&b.id]);
        assert_eq!(shared_files(&f.0, "one"), BTreeMap::from([(b.id.clone(), true)]));
        assert!(note.exists());
        save("opencode", &[]);
        assert!(!dir.exists() && folder(&f.0, "other").exists());
        save("claude", &[&a.id]);
        assert!(!dir.exists());
        f.save(json!({"cards":"unreadable"}));
        assert!(!folder(&f.0, "other").exists() && note.exists());
    }

    #[test]
    fn unlinking_survives_foreign_entries_and_never_deletes_them() {
        let f = Fixture::new();
        let a = f.note("/a", "共识甲");
        let b = f.note("/a", "共识乙");
        let save = |links: &[&str]| f.save(json!({"cards":[{"id":"one","ws":"/a","agent":"opencode","consensus":links}],
            "notes":[{"id":a.id,"ws":"/a"},{"id":b.id,"ws":"/a"}]}));
        let dir = folder(&f.0, "one");
        save(&[&a.id, &b.id]);
        let foreign = [dir.join("0/notes.txt"), dir.join("own.md"), f.0.join("context/theirs/readme.md")];
        for path in &foreign {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "theirs").unwrap();
        }
        save(&[&b.id]);
        assert_eq!(shared_files(&f.0, "one"), BTreeMap::from([(b.id.clone(), true)]));
        save(&[]);
        assert!(shared_files(&f.0, "one").is_empty() && !dir.join(GUIDE).exists());
        assert!(foreign.iter().all(|path| fs::read_to_string(path).unwrap() == "theirs"));

        // A folder that points elsewhere, here at the notes themselves, is replaced and not followed.
        let notes = a.existing_file(&f.0).unwrap();
        fs::remove_dir_all(&dir).unwrap();
        symlink(notes.parent().unwrap(), &dir).unwrap();
        save(&[]);
        assert!(notes.exists() && b.existing_file(&f.0).is_ok());
        save(&[&a.id]);
        assert!(!dir.is_symlink() && b.existing_file(&f.0).is_ok());
        assert_eq!(shared_files(&f.0, "one"), BTreeMap::from([(a.id.clone(), true)]));
    }

    #[test]
    fn long_missing_and_redirected_notes_are_not_offered_as_full_text() {
        let f = Fixture::new();
        let a = f.note("/a", "长");
        let path = a.existing_file(&f.0).unwrap();
        let graph = json!({"cards":[{"id":"one","ws":"/a","agent":"opencode","consensus":[a.id]}],
            "notes":[{"id":a.id,"ws":"/a"}]});
        let entry = folder(&f.0, "one").join(format!("{}.md", a.id));
        crate::language::set(Some("zh-CN"));
        fs::write(&path, "长".repeat(HEAD)).unwrap();
        f.save(graph.clone());
        assert_eq!(shared_files(&f.0, "one"), BTreeMap::from([(a.id.clone(), false)]));
        let pointer = fs::read_to_string(&entry).unwrap();
        assert!(pointer.contains(&format!("vc-consensus.sh\" {} ", a.id)) && !pointer.contains("长长"));
        assert!(fs::read_to_string(folder(&f.0, "one").join(GUIDE)).unwrap().starts_with("# Vimber 会话共识"));
        fs::write(&path, "短").unwrap();
        f.save(graph.clone());
        assert_eq!(shared_files(&f.0, "one"), BTreeMap::from([(a.id.clone(), true)]));
        assert_eq!(fs::read_to_string(&entry).unwrap(), "短");
        fs::remove_file(&path).unwrap();
        assert!(shared_files(&f.0, "one").is_empty());
        fs::write(&path, "restored").unwrap();
        assert_eq!(shared_files(&f.0, "one").len(), 1);
        // The canvas calls this one unavailable, so nobody may read it.
        fs::write(&path, b"\xff\xfe not UTF-8").unwrap();
        assert!(preview(&f.0, &a, false).error.is_some());
        f.save(graph.clone());
        assert!(shared_files(&f.0, "one").is_empty() && !entry.is_symlink());
        fs::remove_file(&path).unwrap();
        symlink(f.0.join("state.json"), &path).unwrap();
        f.save(graph.clone());
        assert!(shared_files(&f.0, "one").is_empty() && !entry.is_symlink());
        // Ids that are ambiguous or could leave the folder are never used as paths.
        let item = &graph["cards"][0];
        f.save(json!({"cards":[item, item, {"id":"../out","ws":"/a","agent":"opencode","consensus":[a.id]}],"notes":graph["notes"]}));
        assert!(!folder(&f.0, "one").exists() && !f.0.join("out").exists());
    }

    #[test]
    fn only_previously_served_cards_receive_one_anonymous_revocation() {
        let f = Fixture::new();
        let a = f.note("/a", "private content");
        let cards = json!([{"id":"s","ws":"/a","consensus":[a.id],"linkVersion":"v"}]);
        f.save(json!({"cards":cards, "notes":[{"id":a.id,"ws":"/a"}]}));
        let (_, old) = context(&f.0, "s").unwrap();
        save_receipt(&f.0, "s", &old);
        reset_delivery(&f.0, "s");
        let stored = fs::read_to_string(f.0.join("status/s.consensus")).unwrap();
        assert!(!stored.contains("private content"));
        assert!(receipt(&f.0, "s").unwrap().version.is_empty());
        f.save(json!({"cards":cards, "notes":[], "archivedNotes":[{"id":a.id,"ws":"/a"}]}));
        let (revoked, empty) = context(&f.0, "s").unwrap();
        assert!(!revoked.contains("private content") && !revoked.contains(&a.id));
        assert!(empty.files.is_empty());
        save_receipt(&f.0, "s", &empty);
        assert!(context(&f.0, "s").is_none());
    }

    #[test]
    fn missing_corrupted_ambiguous_and_legacy_graphs_do_not_leak_or_repair_state() {
        let f = Fixture::new();
        assert!(context(&f.0, "same").is_none());
        let file = f.0.join("state.json");
        fs::write(&file, "{oops").unwrap();
        assert!(context(&f.0, "same").is_none());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{oops");
        f.save(json!({"cards":[{"id":"same","ws":"/a"}]}));
        assert!(context(&f.0, "same").is_none());
        let a = f.note("/a", "duplicate");
        let item = json!({"id":"same","ws":"/a","consensus":[a.id]});
        f.save(json!({"cards":[item,item],"notes":[{"id":a.id,"ws":"/a"}]}));
        assert!(context(&f.0, "same").is_none());
    }

    #[test]
    fn arbitrary_paths_symlinks_empty_and_non_text_files_fail_closed() {
        let f = Fixture::new();
        let invalid = Note { id: "../../elsewhere".into(), ws: "/x".into() };
        assert!(invalid.file(&f.0).is_err());
        assert!(create(&f.0, "relative".into(), "bad".into()).is_err());
        let md = f.note("/x", "");
        let path = md.existing_file(&f.0).unwrap();
        f.save(json!({"cards":[{"id":"s","ws":"/x","consensus":[md.id]}],
            "notes":[{"id":md.id,"ws":"/x"}]}));
        assert!(context(&f.0, "s").is_none());
        for bad in [&b"not\0text"[..], &b"bad\xff"[..]] {
            fs::write(&path, bad).unwrap();
            assert!(preview(&f.0, &md, false).error.is_some());
            assert!(context(&f.0, "s").is_none());
        }
        fs::remove_file(&path).unwrap();
        symlink(f.0.join("state.json"), &path).unwrap();
        assert!(md.existing_file(&f.0).is_err());
        assert!(context(&f.0, "s").is_none());
        fs::remove_file(&path).unwrap();
        fs::remove_dir(path.parent().unwrap()).unwrap();
        symlink(&f.0, path.parent().unwrap()).unwrap();
        assert!(md.file(&f.0).is_err());
    }

    #[test]
    fn share_unused_space_without_changing_document_order() {
        let f = Fixture::new();
        let a = f.note("/x", "");
        let b = f.note("/x", "短");
        let file = a.existing_file(&f.0).unwrap();
        f.save(json!({"cards":[{"id":"s","ws":"/x","consensus":[a.id,b.id]}],
            "notes":[{"id":a.id,"ws":"/x"},{"id":b.id,"ws":"/x"}]}));
        fs::write(&file, "长".repeat(INLINE - 5)).unwrap();
        let (text, full) = context(&f.0, "s").unwrap();
        assert!(full.shortened.is_empty());
        assert!(text.find(&a.id).unwrap() < text.find(&b.id).unwrap());
        fs::write(&file, "长".repeat(INLINE * 2)).unwrap();
        let (text, preview) = context(&f.0, "s").unwrap();
        assert_eq!(preview.shortened, [a.id]);
        assert_eq!(text.matches('长').count(), INLINE - 5);
        assert!(text.contains("# 短"));
    }

    #[test]
    fn long_unicode_documents_are_bounded_without_splitting_characters() {
        let f = Fixture::new();
        let md = f.note("/x", "");
        let path = md.existing_file(&f.0).unwrap();
        fs::write(path, "雪".repeat(HEAD)).unwrap();
        let info = preview(&f.0, &md, false);
        assert!(info.error.is_none());
        assert_eq!(info.title.chars().count(), 80);
        f.save(json!({"cards":[{"id":"s","ws":"/x","consensus":[md.id]}],
            "notes":[{"id":md.id,"ws":"/x"}]}));
        let (text, ack) = context(&f.0, "s").unwrap();
        assert_eq!(text.matches('雪').count(), INLINE);
        assert!(ack.shortened.contains(&md.id) && text.contains("vc-consensus.sh"));
        assert_eq!(ack.files[&md.id], info.revision);
    }
}
