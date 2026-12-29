//! Local snapshots are separate from frequently autosaved canvas state. Their
//! digest is part of the new card ID, so losing or editing a snapshot cannot
//! silently start a blank or different chat.
use super::Plan;
use crate::history;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

fn msg_damaged() -> &'static str {
    crate::language::text("Fork snapshot missing or changed. No empty session was started. Fork again from the original card.", "分叉快照缺失或已改变，未启动空会话。请从原卡重新分叉")
}
fn path(home: &Path, id: &str, suffix: &str) -> Result<PathBuf, String> {
    if !history::valid_card(id) || !id.starts_with("fork-") {
        return Err(msg_damaged().into());
    }
    let dir = home.join("forks");
    if let Err(e) = fs::DirBuilder::new().mode(0o700).create(&dir) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(crate::language::text("Can’t create fork folder", "不能创建分叉目录").into());
        }
    }
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(crate::language::text("Invalid fork folder", "分叉目录无效").into());
    }
    Ok(dir.join(format!("{id}.{suffix}")))
}
fn write(path: &Path, data: &[u8]) -> Result<(), String> {
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .map_err(|_| crate::language::text("Can’t write fork record", "不能写入分叉记录"))?;
    if f.write_all(data).and_then(|_| f.sync_all()).is_err() {
        let _ = fs::remove_file(path);
        return Err(crate::language::text("Couldn’t save fork. Check disk space.", "保存分叉失败，请检查磁盘空间").into());
    }
    Ok(())
}
fn read(path: &Path) -> Result<Vec<u8>, String> {
    let mut f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| msg_damaged())?;
    if !f.metadata().is_ok_and(|m| m.is_file() && m.len() <= 64 << 20) {
        return Err(msg_damaged().into());
    }
    let mut result = Vec::new();
    f.read_to_end(&mut result).map_err(|_| msg_damaged())?;
    Ok(result)
}
fn key(data: &[u8]) -> String {
    let hex: String = Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect();
    format!("fork-{hex}")
}
pub(super) fn save(home: &Path, p: &Plan) -> Result<String, String> {
    let data = serde_json::to_vec(p).map_err(|_| msg_damaged())?;
    if data.len() > 64 << 20 {
        return Err(super::transcript::msg_too_large().into());
    }
    let id = key(&data);
    write(&path(home, &id, "json")?, &data)?;
    Ok(id)
}
pub(super) fn load(home: &Path, id: &str) -> Result<Plan, String> {
    let data = read(&path(home, id, "json")?)?;
    if key(&data) != id {
        return Err(msg_damaged().into());
    }
    serde_json::from_slice(&data).map_err(|_| msg_damaged().into())
}
// Only consulted between creating a seed and recording the first Run.
// If terminal launch fails and the CLI file changes, retrying must not
// attach an unrelated or subsequently edited conversation.
#[derive(Serialize, Deserialize)]
pub(super) struct Receipt {
    card: String,
    pub sid: String,
    digest: String,
}

fn digest(file: &Path) -> Result<String, String> {
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(file)
        .map_err(|_| msg_damaged())?;
    let n = f.metadata().map_err(|_| msg_damaged())?;
    if !n.is_file() || n.len() == 0 || n.len() > 512 << 20 {
        return Err(msg_damaged().into());
    }
    let mut sha = Sha256::new();
    let mut buf = vec![0; 65536];
    let mut src = f.take(n.len() + 1);
    loop {
        let m = src.read(&mut buf).map_err(|_| msg_damaged())?;
        if m == 0 {
            break;
        }
        sha.update(&buf[..m]);
    }
    if src.limit() != 1 {
        return Err(msg_damaged().into());
    }
    Ok(sha.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

impl Receipt {
    pub fn verify(&self, file: &Path) -> Result<(), String> {
        if digest(file)? != self.digest {
            return Err(crate::language::text("Local history changed after the fork. Nothing connected or sent. Fork again.", "分叉创建后本地历史已改变，未接入或发送。请重新分叉").into());
        }
        Ok(())
    }
}

pub(super) fn bind(home: &Path, id: &str, sid: &str, file: &Path) -> Result<(), String> {
    let seed = Receipt {
        card: id.into(),
        sid: sid.into(),
        digest: digest(file)?,
    };
    let bytes = serde_json::to_vec(&seed).map_err(|_| msg_damaged())?;
    write(&path(home, id, "sid")?, &bytes)
}
pub(super) fn bound(home: &Path, id: &str) -> Result<Option<Receipt>, String> {
    let p = path(home, id, "sid")?;
    if !p.try_exists().map_err(|_| msg_damaged())? {
        return Ok(None);
    }
    let seed: Receipt = serde_json::from_slice(&read(&p)?).map_err(|_| msg_damaged())?;
    if seed.card != id || !history::valid_id(&seed.sid) {
        return Err(msg_damaged().into());
    }
    Ok(Some(seed))
}

pub(super) fn discard(home: &Path, id: &str) -> Result<(), String> {
    for suffix in ["sid", "json"] {
        if let Err(e) = fs::remove_file(path(home, id, suffix)?) {
            if e.kind() != std::io::ErrorKind::NotFound {
                return Err(crate::language::text("Couldn’t remove fork snapshot", "清理分叉快照失败").into());
            }
        }
    }
    Ok(())
}
