//! Only edit a known, user-level file. No shell, project discovery or backup
//! copies containing credentials. Refuse redirected paths and concurrent edits.
use super::Result;
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Component, Path},
};

const LIMIT: u64 = 4 * 1024 * 1024;

fn check_dir(dir: &Path, meta: &fs::Metadata) -> Result<()> {
    if !meta.is_dir() || meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o022 != 0 {
        return Err("unsafe");
    }
    // A login-shell override may redirect a personal config into a repository.
    // Do not put a credential in a project, including a linked worktree.
    match dir.join(".git").symlink_metadata() {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Ok(_) => Err("project"),
        Err(_) => Err("unsafe"),
    }
}

fn parents(home: &Path, path: &Path, create: bool) -> Result<()> {
    if !home.is_absolute() || home.parent().is_none() {
        return Err("unsafe");
    }
    check_dir(home, &home.symlink_metadata().map_err(|_| "unsafe")?)?;
    let mut dir = home.to_owned();
    let parent = path.parent().ok_or("unsafe")?;
    for component in parent
        .strip_prefix(home)
        .map_err(|_| "unsafe")?
        .components()
    {
        let Component::Normal(part) = component else {
            return Err("unsafe");
        };
        dir.push(part);
        let meta = match dir.symlink_metadata() {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => {
                if !create {
                    continue;
                }
                fs::DirBuilder::new()
                    .mode(0o700)
                    .create(&dir)
                    .map_err(|_| "write")?;
                dir.symlink_metadata().map_err(|_| "unsafe")?
            }
            Err(_) => return Err("unsafe"),
        };
        check_dir(&dir, &meta)?;
    }
    Ok(())
}

pub(super) fn read(home: &Path, path: &Path) -> Result<Option<String>> {
    parents(home, path, false)?;
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("unsafe"),
    };
    let meta = file.metadata().map_err(|_| "unsafe")?;
    if !meta.is_file()
        || meta.nlink() != 1
        || meta.uid() != unsafe { libc::geteuid() }
        || meta.mode() & 0o022 != 0
        || meta.mode() & 0o200 == 0
    {
        return Err("unsafe");
    }
    if meta.len() > LIMIT {
        return Err("invalid");
    }
    let mut text = String::new();
    file.take(LIMIT + 1)
        .read_to_string(&mut text)
        .map_err(|_| "invalid")?;
    if text.len() as u64 > LIMIT {
        return Err("invalid");
    }
    Ok(Some(text))
}

pub(super) fn replace(home: &Path, path: &Path, before: Option<&str>, after: &str) -> Result<()> {
    if after.len() as u64 > LIMIT {
        return Err("invalid");
    }
    parents(home, path, true)?;
    let tmp = path.with_file_name(format!(".vimber-{}.tmp", uuid::Uuid::new_v4()));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(|_| "write")?;
    let result = (|| {
        file.write_all(after.as_bytes())
            .and_then(|()| file.sync_all())
            .map_err(|_| "write")?;
        if read(home, path)?.as_deref() != before {
            return Err("changed");
        }
        if before.is_none() {
            // Publish a new file without ever replacing one created in the meantime.
            fs::hard_link(&tmp, path).map_err(|_| "write")
        } else {
            fs::rename(&tmp, path).map_err(|_| "write")
        }
    })();
    let _ = fs::remove_file(tmp);
    result
}
