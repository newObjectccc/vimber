//! Local, transient measurements. The WebView never supplies a PID or a path.
//! tmux panes and managed Work Station children are the only process roots.
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    ffi::CString,
    mem::MaybeUninit,
    os::unix::ffi::OsStrExt,
    path::Path,
    sync::{LazyLock, Mutex},
};

#[derive(Debug, Serialize)]
pub(crate) struct Disk {
    total: u64,
    available: u64,
}

fn volume(path: &Path) -> Option<Disk> {
    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut info = MaybeUninit::<libc::statvfs>::uninit();
    // SAFETY: the path is NUL-terminated and statvfs initializes info on success.
    let fs = unsafe {
        if libc::statvfs(path.as_ptr(), info.as_mut_ptr()) != 0 {
            return None;
        }
        info.assume_init()
    };
    // macOS f_bsize is the preferred I/O size. Counts use f_frsize instead.
    let total = fs.f_frsize.checked_mul(u64::from(fs.f_blocks))?;
    let available = fs.f_frsize.checked_mul(u64::from(fs.f_bavail))?;
    (total > 0 && available <= total).then_some(Disk { total, available })
}

#[tauri::command(async)]
pub(crate) fn disk_usage() -> Option<Disk> {
    volume(&crate::env::home_dir())
}

// Automatic Codex jobs run directly, outside tmux. Keep a binding only while
// the child is owned by the runner. Never revive a PID from a saved layout.
static JOBS: LazyLock<Mutex<HashMap<String, u32>>> = LazyLock::new(Mutex::default);

pub(crate) struct Job(String, u32);

pub(crate) fn track(card: &str, pid: u32) -> Job {
    if let Ok(mut jobs) = JOBS.lock() {
        jobs.insert(card.to_owned(), pid);
    }
    Job(card.to_owned(), pid)
}

impl Drop for Job {
    fn drop(&mut self) {
        if let Ok(mut jobs) = JOBS.lock() {
            if jobs.get(&self.0) == Some(&self.1) {
                jobs.remove(&self.0);
            }
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub(crate) struct Memory {
    bytes: u64,
    processes: u32,
    partial: bool,
}

struct Process {
    parent: u32,
    rss: u64,
    children: Vec<u32>,
    partial: bool,
}

// Bound the work even if a build creates children faster than we enumerate.
const MAX_PROCESSES: usize = 4096;

#[cfg(target_os = "macos")]
fn process(pid: u32) -> Option<Process> {
    use std::mem::size_of;
    let pid = i32::try_from(pid).ok().filter(|pid| *pid > 0)?;
    let mut info = MaybeUninit::<libc::proc_taskallinfo>::uninit();
    let size = size_of::<libc::proc_taskallinfo>() as i32;
    // SAFETY: the flavor, buffer type and size match. A process may have
    // exited between the pane listing and this call, so reject short reads.
    let info = unsafe {
        if libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTASKALLINFO,
            0,
            info.as_mut_ptr().cast(),
            size,
        ) != size
        {
            return None;
        }
        info.assume_init()
    };
    if info.pbsd.pbi_pid != pid as u32 {
        return None;
    }
    let mut children = vec![0u32; 16];
    let partial = loop {
        // SAFETY: libproc takes a size in bytes but returns a count of PIDs.
        // No command lines, environments or process names leave the sampler.
        let count = unsafe {
            libc::proc_listchildpids(
                pid,
                children.as_mut_ptr().cast(),
                (children.len() * size_of::<u32>()) as i32,
            )
        };
        let full = count >= children.len() as i32;
        if !full || children.len() == MAX_PROCESSES {
            children.truncate(count.max(0) as usize);
            break count < 0 || full;
        }
        children.resize(children.len() * 2, 0);
    };
    Some(Process {
        parent: info.pbsd.pbi_ppid,
        rss: info.ptinfo.pti_resident_size,
        children,
        partial,
    })
}

#[cfg(target_os = "linux")]
fn process(pid: u32) -> Option<Process> {
    use std::fs;
    let root = std::path::PathBuf::from(format!("/proc/{pid}"));
    let status = fs::read_to_string(root.join("status")).ok()?;
    let field = |key: &str| status.lines().find_map(|line| line.strip_prefix(key))
        .and_then(|value| value.split_whitespace().next());
    let parent = field("PPid:")?.parse().ok()?;
    let rss = field("VmRSS:")?.parse::<u64>().ok()?.checked_mul(1024)?;
    let mut children = Vec::new();
    let mut partial = false;
    // Each thread has its own children list. Never walk unrelated processes
    // or include a child whose current parent does not match (see measure).
    if let Ok(tasks) = fs::read_dir(root.join("task")) {
        for (index, task) in tasks.enumerate() {
            if index >= MAX_PROCESSES || children.len() >= MAX_PROCESSES {
                partial = true;
                break;
            }
            let Ok(list) = task.and_then(|t| fs::read_to_string(t.path().join("children"))) else {
                partial = true;
                continue;
            };
            for child in list.split_whitespace() {
                if children.len() == MAX_PROCESSES {
                    partial = true;
                    break;
                }
                if let Ok(id) = child.parse() { children.push(id); }
            }
        }
    } else {
        partial = true;
    }
    Some(Process { parent, rss, children, partial })
}

fn measure(
    roots: impl Iterator<Item = u32>,
    inspect: impl Fn(u32) -> Option<Process>,
) -> Option<Memory> {
    let mut pending: Vec<_> = roots
        .filter(|&pid| pid > 0)
        .map(|pid| (pid, None))
        .collect();
    if pending.is_empty() {
        return None;
    }
    let mut seen = HashSet::new();
    let mut usage = Memory::default();
    while let Some((pid, parent)) = pending.pop() {
        if !seen.insert(pid) {
            continue;
        }
        if seen.len() > MAX_PROCESSES {
            usage.partial = true;
            break;
        }
        let Some(p) = inspect(pid) else {
            usage.partial = true;
            continue;
        };
        // Ignore reparented children and recycled child PIDs.
        if parent.is_some_and(|owner| owner != p.parent) {
            usage.partial = true;
            continue;
        }
        usage.partial |= p.partial;
        usage.bytes = usage.bytes.saturating_add(p.rss);
        usage.processes += 1;
        pending.extend(p.children.into_iter().map(|child| (child, Some(pid))));
    }
    Some(usage)
}

pub(crate) fn memory(card: &str, pane: impl Fn(&str) -> Option<u32>) -> Option<Memory> {
    let job = JOBS.lock().ok().and_then(|jobs| jobs.get(card).copied());
    let roots = ["", "-nvim", "-yazi"]
        .into_iter()
        .filter_map(|suffix| pane(&format!("vc-{card}{suffix}")))
        .chain(job);
    measure(roots, process)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_each_related_process_once_and_ignores_reparented_children() {
        let usage = measure([10, 12, 10].into_iter(), |pid| {
            let (parent, children) = match pid {
                10 => (1, vec![11, 12, 13, 14]),
                11 => (10, vec![15]),
                12 => (10, vec![]),
                13 => (99, vec![]), // sibling from an unrelated tree
                14 => return None,  // exited during this sample
                15 => (11, vec![]),
                _ => unreachable!(),
            };
            Some(Process {
                parent,
                rss: pid as u64 * 1024,
                children,
                partial: false,
            })
        })
        .unwrap();
        assert_eq!(usage.processes, 4);
        assert_eq!(usage.bytes, (10 + 11 + 12 + 15) * 1024);
        assert!(usage.partial);
    }

    #[test]
    fn missing_and_unreadable_are_distinct() {
        assert!(measure([0].into_iter(), |_| None).is_none());
        let unavailable = measure([40].into_iter(), |_| None).unwrap();
        assert!(unavailable.partial);
        assert_eq!(unavailable.processes, 0);
    }

    #[test]
    fn disk_is_the_users_volume_and_missing_paths_stay_unknown() {
        let path = std::env::temp_dir();
        let d = volume(&path).unwrap();
        assert!(d.total > 0 && d.available <= d.total);
        assert!(volume(&path.join(uuid::Uuid::new_v4().to_string())).is_none());
    }

    #[test]
    fn native_sample_follows_exact_card_tools_and_managed_jobs() {
        let mut first = std::process::Command::new("/bin/sleep")
            .arg("20")
            .spawn()
            .unwrap();
        let mut tool = std::process::Command::new("/bin/sleep")
            .arg("20")
            .spawn()
            .unwrap();
        let card = uuid::Uuid::new_v4().to_string();
        let agent = format!("vc-{card}");
        let editor = format!("{agent}-nvim");
        let pane = |name: &str| {
            if name == agent {
                Some(first.id())
            } else if name == editor {
                Some(tool.id())
            } else {
                None
            }
        };
        let sample = memory(&card, pane).unwrap();
        assert_eq!(sample.processes, 2);
        assert!(!sample.partial);
        assert!(memory("other", pane).is_none());
        let previous = track(&card, first.id());
        let active = track(&card, tool.id());
        drop(previous);
        assert_eq!(memory(&card, |_| None).unwrap().processes, 1);
        drop(active);
        assert!(memory(&card, |_| None).is_none());
        for child in [&mut first, &mut tool] {
            let _ = child.kill();
            child.wait().unwrap();
        }
    }
}
