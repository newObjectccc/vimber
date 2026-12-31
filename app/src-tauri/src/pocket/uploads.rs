//! A transfer owns a private, bounded staging directory. A phone supplies display
//! names and bytes, never a path. Only the Mac keeps the handle used for delivery.
use super::App;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;
use std::collections::HashMap;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

pub(super) const CHUNK: usize = 192 * 1024;
pub(super) const TOTAL: usize = 256 * 1024 * 1024;
const MAX_FILES: usize = 20;
fn msg_expired() -> &'static str {
    crate::language::text("Attachment transfer expired. Send again.", "附件传输已过期，请重新发送")
}
fn msg_failed() -> &'static str {
    crate::language::text("Can’t save attachments. Check free space on your Mac.", "无法保存附件，请检查 Mac 的可用空间")
}
const PREFIX_EN: &str = "Read the mobile attachments: ";
const DIRECTORY_EN: &str = "Read the mobile attachments in this folder: ";
const PREFIX: &str = "请读取手机附件：";
const DIRECTORY: &str = "请读取目录中的手机附件：";

#[derive(Deserialize)]
pub struct Part {
    name: String,
    size: usize,
}

struct Entry {
    name: String,
    size: usize,
    handle: File,
}

pub struct Transfer {
    dir: PathBuf,
    files: Vec<Entry>,
    index: usize,
    offset: usize,
    updated: Instant,
    queued: bool,
    retain: bool,
}

#[derive(Default)]
pub struct Uploads(Mutex<HashMap<String, Transfer>>);

impl Drop for Transfer {
    fn drop(&mut self) {
        if !self.retain {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

fn safe_name(input: &str) -> Result<String, String> {
    if input.trim().is_empty()
        || input.len() > 512
        || input.contains(['/', '\\'])
        || input.chars().any(char::is_control)
        || matches!(input, "." | "..")
    {
        return Err(crate::language::text("Invalid attachment name. Rename and try again.", "附件名称无效，请重命名后再试").into());
    }
    let name: String = input
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if name.len() <= 64 {
        return Ok(name);
    }
    let ext = name
        .rsplit_once('.')
        .map(|(_, s)| s)
        .filter(|s| s.len() <= 12);
    Ok(format!(
        "{}{}",
        &name[..name.floor_char_boundary(48)],
        ext.map(|e| format!(".{e}")).unwrap_or_default()
    ))
}

fn directory(home: &Path) -> Result<PathBuf, String> {
    let base = home.join("uploads");
    match DirBuilder::new().mode(0o700).create(&base) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            let meta = base.symlink_metadata().map_err(|_| msg_failed())?;
            if !meta.is_dir() || meta.mode() & 0o077 != 0 {
                return Err(crate::language::text("Mac attachment folder unavailable. Check permissions.", "Mac 的附件目录不可用，请核对权限").into());
            }
        }
        Err(_) => return Err(msg_failed().into()),
    }
    Ok(base)
}

fn token(s: &str) -> bool {
    s.len() == 24 && s.bytes().all(|v| v.is_ascii_hexdigit())
}

impl Transfer {
    fn start(home: &Path, files: Vec<Part>, id: &str) -> Result<Self, String> {
        if files.is_empty()
            || files.len() > MAX_FILES
            || files.iter().any(|p| p.size == 0 || p.size > TOTAL)
            || files.iter().map(|p| p.size).sum::<usize>() > TOTAL
        {
            return Err(crate::tr_format!(
                "Send 1 to {MAX_FILES} nonempty attachments totaling up to {} MiB", "一次可发送 1 至 {MAX_FILES} 个非空附件，合计最多 {} MiB",
                TOTAL / (1024 * 1024)
            ));
        }
        let base = directory(home)?;
        let dir = base.join(format!(".partial-{id}"));
        DirBuilder::new()
            .mode(0o700)
            .create(&dir)
            .map_err(|_| msg_failed())?;
        let mut batch = Self {
            dir,
            files: vec![],
            index: 0,
            offset: 0,
            updated: Instant::now(),
            queued: false,
            retain: false,
        };
        for (idx, part) in files.into_iter().enumerate() {
            let name = format!("{}-{}", idx + 1, safe_name(&part.name)?);
            let handle = OpenOptions::new()
                .create_new(true)
                .write(true)
                .read(true)
                .mode(0o600)
                .open(batch.dir.join(&name))
                .map_err(|_| msg_failed())?;
            batch.files.push(Entry {
                name,
                size: part.size,
                handle,
            });
        }
        Ok(batch)
    }

    fn append(&mut self, index: usize, offset: usize, data: &str) -> Result<(), String> {
        if index != self.index || offset != self.offset || data.len() > CHUNK / 3 * 4 {
            return Err(crate::language::text("Attachment chunks out of order or incorrectly sized", "附件分片顺序或大小不正确").into());
        }
        let file = self.files.get_mut(index).ok_or(msg_expired())?;
        let bytes = STANDARD.decode(data).map_err(|_| crate::language::text("Can’t read attachment chunk", "无法读取附件分片"))?;
        if bytes.len() != (file.size - offset).min(CHUNK) {
            return Err(crate::language::text("Attachment size changed", "附件大小已变化").into());
        }
        file.handle.write_all(&bytes).map_err(|_| msg_failed())?;
        self.offset += bytes.len();
        if self.offset == file.size {
            file.handle.sync_all().map_err(|_| msg_failed())?;
            self.index += 1;
            self.offset = 0;
        }
        self.updated = Instant::now();
        Ok(())
    }

    fn complete(&mut self, id: &str) -> Result<(), String> {
        if self.index != self.files.len() {
            return Err(crate::language::text("Attachments still uploading", "附件尚未传完").into());
        }
        let final_dir = self.dir.with_file_name(id);
        if final_dir.try_exists().unwrap_or(true) {
            return Err(msg_failed().into());
        }
        fs::rename(&self.dir, &final_dir).map_err(|_| msg_failed())?;
        self.dir = final_dir;
        Ok(())
    }

    pub fn add_to(&self, text: &mut String) -> Vec<PathBuf> {
        if !text.is_empty() {
            text.push('\n');
        }
        if self.files.len() == 1 {
            text.push_str(&format!(
                "{}{}", crate::language::text(PREFIX_EN, PREFIX),
                self.dir.join(&self.files[0].name).display()
            ));
        } else {
            text.push_str(&format!("{}{}", crate::language::text(DIRECTORY_EN, DIRECTORY), self.dir.display()));
        }
        self.files
            .iter()
            .filter_map(|entry| {
                use std::os::unix::fs::FileExt;
                let mut header = [0_u8; 12];
                entry.handle.read_exact_at(&mut header, 0).ok()?;
                let lower = entry.name.to_lowercase();
                let png = lower.ends_with(".png") && header.starts_with(b"\x89PNG\r\n\x1a\n");
                let jpeg = (lower.ends_with(".jpg") || lower.ends_with(".jpeg"))
                    && header.starts_with(&[255, 216, 255]);
                (png || jpeg).then(|| self.dir.join(&entry.name))
            })
            .collect()
    }

    pub fn keep(&mut self) {
        self.retain = true;
    }
}

impl Uploads {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, HashMap<String, Transfer>>, String> {
        let mut uploads = self.0.lock().map_err(|_| msg_failed())?;
        uploads.retain(|_, v| v.updated.elapsed() < Duration::from_secs(if v.queued { 6 * 3600 } else { 90 }));
        Ok(uploads)
    }
    // Only complete uploads can outlive the transfer timeout. The same
    // opaque, single-use handle is discarded on cancellation or revocation.
    pub fn hold(&self, id: &str) -> Result<(), String> {
        let mut uploads = self.lock()?;
        let u = uploads.get_mut(id).ok_or(msg_expired())?;
        if u.queued || u.index != u.files.len() { return Err(msg_expired().into()); }
        u.updated = Instant::now();
        u.queued = true;
        Ok(())
    }
    pub fn take(&self, id: &str) -> Result<Transfer, String> {
        let mut upload = self.lock()?.remove(id).ok_or(msg_expired())?;
        upload.complete(id)?;
        Ok(upload)
    }
}

#[tauri::command(async)]
pub fn pocket_begin(app: State<'_, App>, files: Vec<Part>) -> Result<String, String> {
    let mut uploads = app.uploads.lock()?;
    if uploads.len() >= 12 {
        return Err(crate::language::text("Receiving other attachments. Try again shortly.", "正在接收其他附件，请稍后重试").into());
    }
    let id = uuid::Uuid::new_v4().simple().to_string()[..24].to_owned();
    let batch = Transfer::start(&app.core()?.home, files, &id)?;
    uploads.insert(id.clone(), batch);
    Ok(id)
}

#[tauri::command(async)]
pub fn pocket_chunk(
    app: State<'_, App>,
    handle: String,
    index: usize,
    offset: usize,
    data: String,
) -> Result<(), String> {
    let mut uploads = app.uploads.lock()?;
    let result = uploads
        .get_mut(&handle)
        .ok_or(msg_expired())?
        .append(index, offset, &data);
    if result.is_err() {
        uploads.remove(&handle);
    }
    result
}

#[tauri::command(async)]
pub fn pocket_discard(app: State<'_, App>, handle: String) -> Result<(), String> {
    app.uploads.lock()?.remove(&handle);
    Ok(())
}

// Only recognize paths generated by this feature. Never return local paths,
// private file contents or arbitrary directory listings to the device.
pub(super) fn display(home: &Path, body: &str, pictures: &mut super::pages::pictures::Catalog) -> Option<(String, Vec<serde_json::Value>)> {
    let (text, line) = body
        .trim_end()
        .rsplit_once('\n')
        .unwrap_or(("", body.trim_end()));
    let path = Path::new(
        line.strip_prefix(PREFIX).or_else(|| line.strip_prefix(PREFIX_EN))
            .or_else(|| line.strip_prefix(DIRECTORY)).or_else(|| line.strip_prefix(DIRECTORY_EN))?,
    );
    let root = home.join("uploads");
    let mut components = path.strip_prefix(&root).ok()?.iter();
    let id = components.next()?.to_str()?;
    if !token(id) || !root.symlink_metadata().ok()?.is_dir() {
        return None;
    }
    let dir = root.join(id);
    if !dir.symlink_metadata().ok()?.is_dir() {
        return None;
    }
    let single = components.next();
    if single.is_some() != (line.starts_with(PREFIX) || line.starts_with(PREFIX_EN)) || components.next().is_some() {
        return None;
    }
    let mut entries = fs::read_dir(dir)
        .ok()?
        .take(MAX_FILES + 1)
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    if entries.is_empty() || entries.len() > MAX_FILES {
        return None;
    }
    // The generated names are numbered from 1. Lexical order puts 10 before 2.
    entries.sort_by_key(|v| {
        v.file_name()
            .to_str()?
            .split_once('-')?
            .0
            .parse::<usize>()
            .ok()
    });
    let mut files = vec![];
    let mut clean = text;
    let mut image = 1;
    for (i, file) in entries.iter().enumerate() {
        if single.is_some_and(|v| v != file.file_name()) || !file.file_type().ok()?.is_file() {
            return None;
        }
        // Codex logs one wrapper around each native --image before the
        // user's words. Remove only metadata naming files in this transfer.
        let tag = format!(
            "<image name=[Image #{image}] path=\"{}\">\n</image>",
            file.path().display()
        );
        if let Some(rest) = clean.strip_prefix(&tag) {
            clean = rest.strip_prefix('\n').unwrap_or(rest);
            image += 1;
        }
        let name = file.file_name().into_string().ok()?;
        let name = name.strip_prefix(&format!("{}-", i + 1))?;
        let mut chip = serde_json::json!({"name": name, "size": file.metadata().ok()?.len()});
        pictures.upload(file.path(), &mut chip);
        files.push(chip);
    }
    Some((clean.to_owned(), files))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn display(home: &Path, body: &str) -> Option<(String, Vec<serde_json::Value>)> {
        super::display(home, body, &mut Default::default())
    }
    const ID: &str = "aabbccddeeff123456789012";

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn part(name: &str, size: usize) -> Part {
        Part {
            name: name.into(),
            size,
        }
    }

    #[test]
    fn queued_files_must_be_complete_and_can_only_be_consumed_once() {
        let temp = Folder::new();
        let uploads = Uploads::default();
        let transfer = Transfer::start(&temp.0, vec![part("note.txt", 1)], ID).unwrap();
        uploads.lock().unwrap().insert(ID.into(), transfer);
        assert!(uploads.hold(ID).is_err());
        uploads.lock().unwrap().get_mut(ID).unwrap().append(0, 0, "QQ==").unwrap();
        uploads.hold(ID).unwrap();
        assert!(uploads.hold(ID).is_err());
        uploads.lock().unwrap().get_mut(ID).unwrap().updated -= Duration::from_secs(150);
        let files = uploads.take(ID).unwrap();
        assert!(uploads.take(ID).is_err());
        let dir = files.dir.clone();
        assert!(dir.is_dir());
        drop(files);
        assert!(!dir.exists());
    }

    #[test]
    fn invalid_batches_and_interrupted_writes_never_leave_staging_files() {
        let temp = Folder::new();
        let base = directory(&temp.0).unwrap();
        for parts in [
            vec![],
            vec![part("a", 0)],
            vec![part("a", 1), part("b", TOTAL)],
            vec![part("a", 5), part("../outside", 1)],
            vec![part("line\nbreak", 8)],
            (0..=MAX_FILES).map(|_| part("a", 2)).collect(),
        ] {
            assert!(Transfer::start(&temp.0, parts, ID).is_err());
        }
        let mut transfer = Transfer::start(&temp.0, vec![part("a", 5)], ID).unwrap();
        assert!(transfer.append(1, 0, "AAAA").is_err());
        assert!(transfer.append(0, 3, "AAAA").is_err());
        assert!(transfer.append(0, 0, "invalid").is_err());
        assert!(transfer.append(0, 0, "AAAA").is_err());
        assert!(transfer.complete(ID).is_err());
        drop(transfer);
        assert_eq!(fs::read_dir(base).unwrap().count(), 0);
    }

    #[test]
    fn larger_batches_accept_the_exact_limit_and_replay_in_selection_order() {
        let temp = Folder::new();
        drop(Transfer::start(&temp.0, vec![part("large", TOTAL)], ID).unwrap());
        let parts = (1..=MAX_FILES)
            .map(|i| part(&format!("附件{i}.txt"), 1))
            .collect();
        let mut files = Transfer::start(&temp.0, parts, ID).unwrap();
        for i in 0..MAX_FILES {
            files.append(i, 0, "QQ==").unwrap();
        }
        files.complete(ID).unwrap();
        let mut text = "按顺序看".to_owned();
        files.add_to(&mut text);
        let (prompt, chips) = display(&temp.0, &text).unwrap();
        assert_eq!(prompt, "按顺序看");
        assert_eq!(chips.len(), 20);
        for (i, chip) in chips.iter().enumerate() {
            assert_eq!(chip["name"], format!("附件{}.txt", i + 1));
        }
        fs::write(files.dir.join("21-other"), "x").unwrap();
        assert!(display(&temp.0, &text).is_none());
    }

    #[test]
    fn chunk_order_owner_only_storage_attachments_and_codex_image_tags() {
        let temp = Folder::new();
        let png = b"\x89PNG\r\n\x1a\nexample";
        let mut files = Transfer::start(
            &temp.0,
            vec![part("图 #1.png", png.len()), part("说明.txt", CHUNK + 3)],
            ID,
        )
        .unwrap();
        files.append(0, 0, &STANDARD.encode(png)).unwrap();
        let data = vec![97; CHUNK + 3];
        files
            .append(1, 0, &STANDARD.encode(&data[..CHUNK]))
            .unwrap();
        assert!(files
            .append(1, 0, &STANDARD.encode(&data[..CHUNK]))
            .is_err());
        files
            .append(1, CHUNK, &STANDARD.encode(&data[CHUNK..]))
            .unwrap();
        files.complete(ID).unwrap();
        let root = files.dir.clone();
        let photo = root.join("1-图__1.png");
        assert_eq!(fs::metadata(&root).unwrap().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&photo).unwrap().mode() & 0o777, 0o600);
        assert_eq!(fs::read(root.join("2-说明.txt")).unwrap(), data);
        let mut text = "请看图".to_owned();
        assert_eq!(files.add_to(&mut text), vec![photo.clone()]);
        let original = format!(
            "<image name=[Image #1] path=\"{}\">\n</image>\n{text}",
            photo.display()
        );
        let (prompt, chips) = display(&temp.0, &original).unwrap();
        assert_eq!(prompt, "请看图");
        assert_eq!(chips[1]["name"], "说明.txt");
        assert!(display(&temp.0, &format!("{text}/../another")).is_none());
        files.keep();
        drop(files);
        assert_eq!(fs::read(photo).unwrap(), png);
    }

    #[test]
    fn single_file_no_text_and_no_fake_image_or_outside_paths() {
        let temp = Folder::new();
        let mut upload = Transfer::start(&temp.0, vec![part("notes.jpg", 14)], ID).unwrap();
        upload
            .append(0, 0, &STANDARD.encode(b"just plain txt"))
            .unwrap();
        upload.complete(ID).unwrap();
        let mut text = String::new();
        assert!(upload.add_to(&mut text).is_empty());
        assert_eq!(display(&temp.0, &text).unwrap().0, "");
        assert!(display(&temp.0, &format!("{PREFIX}/tmp/test.jpg")).is_none());
        let dir = upload.dir.clone();
        drop(upload);
        assert!(!dir.exists());
    }
}
