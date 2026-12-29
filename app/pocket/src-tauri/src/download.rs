//! Stage a single APK in private app storage. The WebView supplies bytes and
//! a display name, never a destination path. Only verified files can be exported.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
#[cfg(mobile)]
use tauri::{Manager, State};

const CHUNK: usize = 192 * 1024;
const LIMIT: usize = 256 * 1024 * 1024;
const FAILED: &str = "Can’t write the APK. Check available storage.";
const INVALID: &str = "APK verification failed. Download it again.";
const EXPIRED: &str = "APK download canceled. Download it again.";

pub struct Package(pub PathBuf);
impl Drop for Package {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
        if let Some(dir) = self.0.parent() {
            let _ = fs::remove_dir(dir);
        }
    }
}

struct Pending {
    op: String,
    package: Arc<Package>,
    file: File,
    offset: usize,
    size: usize,
    hash: Sha256,
}

impl Pending {
    fn start(root: &Path, op: String, name: String, size: usize) -> Result<Self, String> {
        if op.len() != 43
            || !op
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            || !(4..=LIMIT).contains(&size)
            || name.len() > 255
            || name.starts_with('.')
            || name.trim() != name
            || name.contains(['/', '\\', ':'])
            || name.chars().any(|c| {
                c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
            || !Path::new(&name)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("apk"))
        {
            return Err(INVALID.into());
        }
        let dir = root.join(&op);
        fs::create_dir(&dir).map_err(|_| FAILED)?;
        let package = Arc::new(Package(dir.join(name)));
        let file = File::create_new(&package.0).map_err(|_| FAILED)?;
        Ok(Self {
            op,
            package,
            file,
            offset: 0,
            size,
            hash: Sha256::new(),
        })
    }

    fn append(&mut self, offset: usize, data: &str, sha256: Option<&str>) -> Result<(), String> {
        let expected = CHUNK.min(self.size - self.offset);
        let last = self.offset + expected == self.size;
        if offset != self.offset
            || expected == 0
            || data.len() != expected.div_ceil(3) * 4
            || last != sha256.is_some()
        {
            return Err(INVALID.into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| INVALID)?;
        if bytes.len() != expected || (offset == 0 && !bytes.starts_with(b"PK\x03\x04")) {
            return Err(INVALID.into());
        }
        self.file.write_all(&bytes).map_err(|_| FAILED)?;
        self.hash.update(bytes);
        if let Some(sha256) = sha256 {
            let sum: String = self
                .hash
                .clone()
                .finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            if sum != sha256 {
                return Err(INVALID.into());
            }
            self.file.sync_all().map_err(|_| FAILED)?;
        }
        self.offset += expected;
        Ok(())
    }
}

#[derive(Default)]
pub struct Inbox(Mutex<Option<Pending>>);

impl Inbox {
    pub fn verified(&self, op: &str) -> Result<Arc<Package>, String> {
        self.0
            .lock()
            .map_err(|_| FAILED)?
            .as_ref()
            .filter(|d| d.op == op && d.offset == d.size)
            .map(|d| d.package.clone())
            .ok_or(EXPIRED.into())
    }

    fn append(
        &self,
        op: &str,
        offset: usize,
        data: &str,
        sha256: Option<&str>,
    ) -> Result<(), String> {
        let mut active = self.0.lock().map_err(|_| FAILED)?;
        let pending = active.as_mut().filter(|d| d.op == op).ok_or(EXPIRED)?;
        let result = pending.append(offset, data, sha256);
        if result.is_err() {
            *active = None;
        }
        result
    }

    fn discard(&self, op: &str) -> Result<(), String> {
        let mut active = self.0.lock().map_err(|_| FAILED)?;
        if active.as_ref().is_some_and(|d| d.op == op) {
            *active = None;
        }
        Ok(())
    }
}

#[cfg(mobile)]
#[tauri::command(async)]
pub fn begin_apk(
    app: tauri::AppHandle,
    inbox: State<'_, Inbox>,
    op: String,
    name: String,
    size: usize,
) -> Result<(), String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|_| FAILED)?
        .join("pocket-incoming");
    let mut active = inbox.0.lock().map_err(|_| FAILED)?;
    if active.is_some() {
        return Err("Finish the current download first.".into());
    }
    // Clear partial files left by an interrupted process, never a user destination.
    static CLEANED: std::sync::Once = std::sync::Once::new();
    CLEANED.call_once(|| {
        let _ = fs::remove_dir_all(&root);
    });
    fs::create_dir_all(&root).map_err(|_| FAILED)?;
    *active = Some(Pending::start(&root, op, name, size)?);
    Ok(())
}

#[cfg(mobile)]
#[tauri::command(async)]
pub fn write_apk(
    inbox: State<'_, Inbox>,
    op: String,
    offset: usize,
    data: String,
    sha256: Option<String>,
) -> Result<(), String> {
    inbox.append(&op, offset, &data, sha256.as_deref())
}

#[cfg(mobile)]
#[tauri::command(async)]
pub fn discard_apk(inbox: State<'_, Inbox>, op: String) -> Result<(), String> {
    inbox.discard(&op)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_export_complete_verified_files_and_remove_corrupt_or_cancelled_data() {
        let root = std::env::temp_dir().join(format!("pocket-test-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let op = "x".repeat(43);
        let input = |name: &str, size| Pending::start(&root, op.clone(), name.into(), size);
        for name in [
            "../app.apk",
            "/outside.apk",
            "x.md",
            "x.apk.zip",
            ".apk",
            "a\nb.apk",
        ] {
            assert!(input(name, 12).is_err());
        }
        assert!(input("app.apk", LIMIT + 1).is_err());
        let mut data = vec![77; CHUNK + 4];
        data[..4].copy_from_slice(b"PK\x03\x04");
        let first = STANDARD.encode(&data[..CHUNK]);
        let last = STANDARD.encode(&data[CHUNK..]);
        let hash: String = Sha256::digest(&data)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let start = || Inbox(Mutex::new(Some(input("我的 app.apk", data.len()).unwrap())));
        let inbox = start();
        assert!(inbox.append(&op, 1, &first, None).is_err());
        assert!(inbox.verified(&op).is_err());
        let inbox = start();
        assert!(inbox.append(&op, 0, &first, Some(&hash)).is_err());
        let inbox = start();
        assert!(inbox.append("other", 0, &first, None).is_err());
        inbox.append(&op, 0, &first, None).unwrap();
        assert!(inbox.verified(&op).is_err());
        assert!(inbox.append(&op, CHUNK, &last, Some("wrong")).is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        let inbox = start();
        inbox.append(&op, 0, &first, None).unwrap();
        inbox.discard(&op).unwrap();
        let inbox = start();
        inbox.append(&op, 0, &first, None).unwrap();
        inbox.discard("other").unwrap();
        inbox.append(&op, CHUNK, &last, Some(&hash)).unwrap();
        let package = inbox.verified(&op).unwrap();
        assert_eq!(package.0.file_name().unwrap(), "我的 app.apk");
        inbox.discard(&op).unwrap();
        assert_eq!(fs::read(&package.0).unwrap(), data);
        drop(package);
        fs::remove_dir(root).unwrap();
    }
}
