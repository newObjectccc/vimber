//! Process-bound JSONL logs used by the Codex and Grok monitors.
//! One file-descriptor query for all panes, then only parse appended records.
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn open_files(pids: &[u32], codex: &[u32]) -> HashMap<u32, Vec<PathBuf>> {
    let mut found = lsof(pids);
    // Only Codex can have a separate Node launcher. A Grok login prompt
    // has no file yet and should not trigger a process-table scan.
    let missing: Vec<_> = codex
        .iter()
        .copied()
        .filter(|p| {
            !found
                .get(p)
                .is_some_and(|files| files.iter().any(|path| !path.ends_with("events.jsonl")))
        })
        .collect();
    if !missing.is_empty() {
        if let Ok(ps) = Command::new("/bin/ps").args(["-ax", "-o", "pid=,ppid=,comm="]).output() {
            let owners = crate::codex::wrappers(&String::from_utf8_lossy(&ps.stdout), &missing);
            for (pid, files) in lsof(&owners.keys().copied().collect::<Vec<_>>()) {
                if let Some(parent) = owners.get(&pid) {
                    found.entry(*parent).or_default().extend(files);
                }
            }
        }
    }
    found
}

#[cfg(target_os = "linux")]
pub fn lsof(pids: &[u32]) -> HashMap<u32, Vec<PathBuf>> {
    let mut found: HashMap<u32, Vec<PathBuf>> = HashMap::new();
    for &pid in pids {
        let Ok(files) = std::fs::read_dir(format!("/proc/{pid}/fd")) else { continue };
        for file in files.flatten() {
            let Ok(path) = std::fs::read_link(file.path()) else { continue };
            if path.is_absolute() && path.file_name().and_then(|n| n.to_str()).is_some_and(|name| {
                name == "events.jsonl" || name.starts_with("rollout-") && name.ends_with(".jsonl")
            }) {
                found.entry(pid).or_default().push(path);
            }
        }
    }
    found
}

#[cfg(target_os = "macos")]
pub fn lsof(pids: &[u32]) -> HashMap<u32, Vec<PathBuf>> {
    let mut found: HashMap<u32, Vec<PathBuf>> = HashMap::new();
    if pids.is_empty() {
        return found;
    }
    let list = pids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let Ok(out) = Command::new("/usr/sbin/lsof")
        .args(["-nP", "-Fn", "-p", &list])
        .output()
    else {
        return found;
    };
    let mut pid = None;
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        if let Some(id) = line.strip_prefix('p') {
            pid = id.parse::<u32>().ok();
        } else if let (Some(pid), Some(path)) = (pid, line.strip_prefix('n')) {
            if (path.ends_with(".jsonl") && path.contains("/rollout-")) || path.ends_with("/events.jsonl") {
                found.entry(pid).or_default().push(PathBuf::from(path));
            }
        }
    }
    found
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn proc_finds_only_eligible_open_session_logs() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&dir).unwrap();
    let good = dir.join("rollout-sample.jsonl");
    let other = dir.join("private.jsonl");
    let log = File::create(&good).unwrap();
    let _unrelated = File::create(&other).unwrap();
    let pid = std::process::id();
    let files = lsof(&[pid, u32::MAX]);
    assert!(files[&pid].contains(&good));
    assert!(!files[&pid].contains(&other));
    drop(log);
    assert!(!lsof(&[pid]).get(&pid).is_some_and(|paths| paths.contains(&good)));
    std::fs::remove_dir_all(dir).unwrap();
}

#[derive(Default, Debug)]
pub struct State {
    pub event: Option<String>,
    pub event_at: u64,
    pub prompt: Option<String>,
    pub error: Option<&'static str>,
    pub network_retry: Option<u32>,
    pub(crate) turn: Option<String>,
}

// Keep the most recent event across arbitrarily long tool output. Never retain
// response bodies. A line still being written is reconsidered on the next poll.
#[derive(Default)]
pub struct Log {
    inode: u64,
    pos: u64,
    modified: Option<std::time::SystemTime>,
    skipping: bool,
    state: State,
}

impl Log {
    pub fn read(&mut self, path: &Path, mut record: impl FnMut(&mut State, &[u8], u64)) -> Option<&State> {
        const MAX_LINE: u64 = 1024 * 1024;
        let mut f = File::open(path).ok()?;
        let meta = f.metadata().ok()?;
        let modified = meta.modified().ok()?;
        if meta.ino() != self.inode
            || meta.len() < self.pos
            || (meta.len() == self.pos && self.modified != Some(modified))
        {
            *self = Self {
                inode: meta.ino(),
                ..Self::default()
            };
        }
        self.modified = Some(modified);
        if self.pos == meta.len() {
            return Some(&self.state);
        }
        f.seek(SeekFrom::Start(self.pos)).ok()?;
        let ms = modified.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
        let mut reader = BufReader::new(f.take(meta.len() - self.pos));
        let mut line = Vec::new();
        loop {
            line.clear();
            let n = (&mut reader).take(MAX_LINE).read_until(b'\n', &mut line).ok()? as u64;
            if n == 0 {
                break;
            }
            if line.last() != Some(&b'\n') {
                if n < MAX_LINE && !self.skipping {
                    break;
                }
                self.skipping = true;
            } else if self.skipping {
                self.skipping = false;
            } else {
                record(&mut self.state, &line, ms);
            }
            self.pos += n;
        }
        Some(&self.state)
    }
}
