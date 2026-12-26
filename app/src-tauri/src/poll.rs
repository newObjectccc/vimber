//! One snapshot of every hosted agent: process state, last screen, hook event.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::codex;
use crate::consensus;
use crate::tmux::Tmux;

const SEP: &str = "__VC_SEP__";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub agent: String,
    pub cwd: String,
    pub sid: Option<String>,
    #[serde(default)]
    pub started_at: u64,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub exists: bool,
    pub dead: bool,
    pub exit_code: Option<i32>,
    pub activity: u64,
    pub screen: String,
    pub event: Option<String>,
    pub hook: Option<Value>,
    pub event_at: u64,
    pub sid: Option<String>,
    pub prompt: Option<String>,
    pub branch: Option<String>,
    pub context_ready: bool,
    pub receipt: Option<consensus::Receipt>,
}

#[derive(Serialize)]
pub struct Poll {
    pub now: u64,
    pub items: Vec<Snapshot>,
    pub notes: Vec<consensus::Preview>,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

struct Pane {
    dead: bool,
    exit_code: Option<i32>,
    activity: u64,
    pid: u32,
    context_ready: bool,
}

fn panes(tmux: &Tmux) -> HashMap<String, Pane> {
    let format = "#{session_name}\t#{pane_dead}\t#{pane_dead_status}\t#{window_activity}\t#{pane_pid}\t#{VC_CONTEXT_VERSION}";
    tmux.run(&["list-panes", "-a", "-F", format])
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let mut f = line.split('\t');
            let name = f.next()?.to_string();
            let pane = Pane {
                dead: f.next()? == "1",
                exit_code: f.next()?.parse().ok(),
                activity: f.next()?.parse::<u64>().ok()? * 1000,
                pid: f.next()?.parse().ok()?,
                context_ready: f.next() == Some("1"),
            };
            Some((name, pane))
        })
        .collect()
}

fn capture(tmux: &Tmux, names: &[String]) -> HashMap<String, String> {
    let mut args: Vec<String> = vec![];
    for (i, name) in names.iter().enumerate() {
        if i > 0 {
            args.extend([";".into(), "display-message".into(), "-p".into(), SEP.into(), ";".into()]);
        }
        args.extend(["capture-pane".into(), "-e".into(), "-p".into(), "-t".into(), format!("={name}:")]);
    }
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    match tmux.run(&refs) {
        Ok(out) if !names.is_empty() => {
            let sep = format!("{SEP}\n");
            names.iter().cloned().zip(out.split(sep.as_str()).map(str::to_string)).collect()
        }
        // A session vanished mid-chain: fall back to one call each.
        _ => names
            .iter()
            .filter_map(|n| Some((n.clone(), tmux.run(&["capture-pane", "-e", "-p", "-t", &format!("={n}:")]).ok()?)))
            .collect(),
    }
}

fn git_branch(cwd: &str) -> Option<String> {
    let mut dir = Some(Path::new(cwd));
    while let Some(d) = dir {
        let git = d.join(".git");
        if git.exists() {
            let gitdir = if git.is_file() {
                let text = fs::read_to_string(&git).ok()?;
                d.join(text.trim().strip_prefix("gitdir: ")?)
            } else {
                git
            };
            let head = fs::read_to_string(gitdir.join("HEAD")).ok()?;
            let head = head.trim();
            return Some(match head.strip_prefix("ref: refs/heads/") {
                Some(branch) => branch.into(),
                None => head.chars().take(7).collect(),
            });
        }
        dir = d.parent();
    }
    None
}

/// The rollout file a running codex holds open, which ties a card to its session exactly.
fn open_rollout(pane_pid: u32) -> Option<String> {
    let table = Command::new("/bin/ps").args(["-A", "-o", "pid=,ppid="]).output().ok()?;
    let parents: Vec<(u32, u32)> = String::from_utf8_lossy(&table.stdout)
        .lines()
        .filter_map(|l| {
            let mut f = l.split_whitespace();
            Some((f.next()?.parse().ok()?, f.next()?.parse().ok()?))
        })
        .collect();
    let mut tree = vec![pane_pid];
    let mut i = 0;
    while i < tree.len() {
        let pid = tree[i];
        tree.extend(parents.iter().filter(|(_, p)| *p == pid).map(|(c, _)| *c));
        i += 1;
    }
    let list = tree.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let files = Command::new("/usr/sbin/lsof").args(["-Fn", "-p", &list]).output().ok()?;
    String::from_utf8_lossy(&files.stdout).lines().find_map(|line| {
        let name = Path::new(line.strip_prefix('n')?).file_name()?.to_str()?;
        let stem = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
        // rollout-<yyyy-mm-ddThh-mm-ss>-<uuid>
        stem.get(stem.len().checked_sub(36)?..).map(str::to_string)
    })
}

pub fn poll(tmux: &Tmux, home: &Path, items: Vec<Item>, notes: Vec<consensus::Note>) -> Poll {
    let status_dir = home.join("status");
    let panes = panes(tmux);
    let live: Vec<String> = items
        .iter()
        .map(|i| format!("vc-{}", i.id))
        .filter(|n| panes.contains_key(n))
        .collect();
    let mut screens = capture(tmux, &live);
    let mut claimed: HashSet<String> = items.iter().filter_map(|i| i.sid.clone()).collect();

    let out = items
        .into_iter()
        .map(|item| {
            let name = format!("vc-{}", item.id);
            let mut snap = Snapshot { id: item.id.clone(), sid: item.sid.clone(), branch: git_branch(&item.cwd), ..Default::default() };
            if let Some(p) = panes.get(&name) {
                snap.exists = true;
                snap.dead = p.dead;
                snap.exit_code = p.exit_code;
                snap.activity = p.activity;
                snap.context_ready = p.context_ready;
                snap.screen = screens.remove(&name).unwrap_or_default();
                if !notes.is_empty() {
                    snap.receipt = consensus::receipt(home, &item.id);
                }
            }

            let file = status_dir.join(&item.id);
            if let Ok(text) = fs::read_to_string(&file) {
                let (event, body) = text.split_once('\n').unwrap_or((&text, ""));
                snap.event = Some(event.trim().to_string());
                snap.hook = serde_json::from_str(body).ok();
                snap.event_at = fs::metadata(&file)
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                if let Some(sid) = snap.hook.as_ref().and_then(|h| h["session_id"].as_str()) {
                    snap.sid = Some(sid.to_string());
                }
            }
            snap.prompt = fs::read_to_string(status_dir.join(format!("{}.prompt", item.id)))
                .ok()
                .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                .and_then(|v| v["prompt"].as_str().map(str::to_string));

            if item.agent == "codex" {
                if snap.sid.is_none() && snap.exists && !snap.dead {
                    let pid = panes[&name].pid;
                    snap.sid = open_rollout(pid)
                        .or_else(|| codex::discover(&item.cwd, item.started_at, &claimed))
                        .filter(|id| !claimed.contains(id));
                    claimed.extend(snap.sid.clone());
                }
                if let Some(sid) = &snap.sid {
                    let state = codex::state(sid);
                    snap.event = state.event;
                    snap.prompt = state.prompt;
                }
            }
            snap
        })
        .collect();

    let notes = notes.iter().map(|note| {
        let editing = panes.get(&note.target()).is_some_and(|p| !p.dead);
        consensus::preview(home, note, editing)
    }).collect();
    Poll { now: now_ms(), items: out, notes }
}
