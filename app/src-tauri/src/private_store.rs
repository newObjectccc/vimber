//! Bounded, private file access shared by host services.
use rusqlite::Connection;
use std::fs::OpenOptions;
use std::io::Read;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::time::Duration;

pub(crate) fn sqlite(path: &Path) -> Result<Connection, String> {
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .mode(0o600)
        .open(path)
        .map_err(|_| crate::language::text("Can’t open database", "无法打开数据库"))?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err(crate::language::text("Invalid database path", "数据库路径无效").into());
    }
    let c = Connection::open(path).map_err(|e| crate::tr_format!("Database error · {e}", "数据库错误：{e}"))?;
    c.busy_timeout(Duration::from_secs(4))
        .map_err(|e| crate::tr_format!("Database error · {e}", "数据库错误：{e}"))?;
    Ok(c)
}

pub(crate) fn read(path: &Path, max: u64) -> Result<String, String> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| crate::language::text("Can’t read file. Check the path and permissions.", "无法读取文件，请检查路径和文件权限"))?;
    if !file.metadata().is_ok_and(|m| m.is_file() && m.len() <= max) {
        return Err(crate::language::text("Only regular files within the size limit are supported", "仅支持大小限制内的普通文件").into());
    }
    let mut buf = String::new();
    file.take(max + 1)
        .read_to_string(&mut buf)
        .map_err(|_| crate::language::text("UTF-8 text required", "需要 UTF-8 文本"))?;
    if buf.len() as u64 > max {
        return Err(crate::language::text("File too large", "文件过大").into());
    }
    Ok(buf)
}
