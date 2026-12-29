//! Typed repository operations for the driver service. A persisted card anchors every request.
//! Existing local refs and checkouts are selected only by host-issued keys.
mod actions;
mod branches;
mod command;
mod evidence;
mod repository;
mod review;

use super::{db, files, model::digest};
use crate::{history, run::Run, store, tmux::Tmux};
pub(crate) use command::initial_head;
use repository::Inventory;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn msg_stale() -> &'static str {
    crate::language::text("Session, branch or changes updated. Nothing run. Press r to refresh and check.", "会话、分支或改动已变化。本次未执行，请按 r 刷新后核对")
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Work,
    Session,
    Staged,
    Compare,
}

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    Pull,
    Push,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Action {
    Repository,
    Stats {
        keys: Vec<String>,
    },
    BranchPlan {
        change: branches::Change,
    },
    BranchApply {
        change: branches::Change,
        confirm: String,
    },
    List {
        preview: Option<Scope>,
        path: Option<String>,
        target: Option<String>,
    },
    Patch {
        token: String,
        scope: Scope,
        path: String,
        target: Option<String>,
    },
    Stage {
        token: String,
        scope: Scope,
        path: String,
        stamp: String,
        undo: bool,
        hunk: Option<usize>,
    },
    Commit {
        token: String,
        message: String,
    },
    Preview {
        token: String,
        direction: Direction,
    },
    Sync {
        token: String,
        direction: Direction,
        confirm: String,
    },
}

fn oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|c| c.is_ascii_hexdigit())
}

#[derive(Debug, Clone)]
struct Target {
    id: String,
    agent: String,
    sid: Option<String>,
    cwd: PathBuf,
    root: PathBuf,
    git_dir: PathBuf,
    common: PathBuf,
    base: Option<String>,
    // Only a known fork or dispatch with a matching branch is labelled
    // as a private worktree. An arbitrary cwd override is not attribution.
    private_branch: Option<String>,
}

impl Target {
    fn resolve(home: &Path, conn: &Connection, id: &str) -> Result<Self, String> {
        if db::switches(conn)?["codediff"] == false {
            return Err(crate::language::text("Codediff disabled", "Codediff 已停用").into());
        }
        if !history::valid_card(id) {
            return Err(crate::language::text("Choose a session", "请选择一个会话").into());
        }
        let state = store::load(home)?.ok_or(crate::language::text("Canvas hasn’t been saved yet. Try again shortly.", "画布还未保存，请稍后重试"))?;
        let mut cards = ["cards", "archive"]
            .into_iter()
            .flat_map(|k| state[k].as_array().into_iter().flatten())
            .filter(|c| c["id"] == id);
        let card = cards.next().ok_or(crate::language::text("Session not found. Return to the canvas and choose again.", "找不到这个会话，请返回画布重新选择"))?;
        if cards.next().is_some() || !card["kind"].is_null() {
            return Err(crate::language::text("Select an agent session card", "请选择一张 Agent 会话卡").into());
        }
        let agent = card["agent"].as_str().ok_or(crate::language::text("No linked agent", "没有关联的 Agent"))?;
        let ws = card["ws"].as_str().ok_or(crate::language::text("No linked project", "没有关联的项目"))?;
        if !state["workspaces"]
            .as_array()
            .is_some_and(|all| all.iter().any(|w| w["path"] == ws))
        {
            return Err(crate::language::text("This session’s project was removed from the canvas", "该会话的项目已从画布移除").into());
        }
        let cwd = card["cwd"].as_str().unwrap_or(ws);
        if !Path::new(cwd).is_absolute() || store::resolve_dir(cwd)? != cwd {
            return Err(crate::language::text("Session folder changed. Check the original worktree on the canvas.", "会话目录已变化，请在画布核对原工作树").into());
        }
        let mut sid = card["sid"].as_str().map(String::from);
        let mut base = None;
        if let Some(run) = Run::load(&home.join("status"), id)? {
            if run.cwd != cwd
                || run.agent != agent
                || run.sid.as_ref().zip(sid.as_ref()).is_some_and(|(a, b)| a != b)
            {
                return Err(crate::language::text("Session and working folder don’t match. Choose again.", "会话和实际工作目录不匹配，请重新选择").into());
            }
            sid = sid.or(run.sid);
            base = run.code_base;
        }
        let mut private_branch = None;
        if let (Some(start), Some(branch)) = (card["fork"]["base"].as_str(), card["fork"]["branch"].as_str())
        {
            if cwd != ws && oid(start) {
                base = Some(start.to_owned());
                private_branch = Some(branch.to_owned());
            }
        }
        if let Some(key) = card["stationRun"].as_str() {
            if let Some(r) = db::find(conn, key)? {
                if r.cwd() != cwd || !(r.card == id || r.review_card.as_deref() == Some(id)) {
                    return Err(msg_stale().into());
                }
                if oid(&r.evidence.base) {
                    base = Some(r.evidence.base);
                }
                if r.worktree.is_some() {
                    private_branch = Some(r.evidence.branch);
                }
            }
        }
        let cwd = PathBuf::from(cwd);
        let (root, git_dir, common) = Self::paths(&cwd)?;
        Ok(Self {
            id: id.into(),
            agent: agent.into(),
            sid,
            cwd,
            root,
            git_dir,
            common,
            base: base.filter(|b| oid(b)),
            private_branch,
        })
    }

    fn paths(cwd: &Path) -> Result<(PathBuf, PathBuf, PathBuf), String> {
        let paths = command::read(
            cwd,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--show-toplevel",
                "--absolute-git-dir",
                "--git-common-dir",
            ],
        )?;
        let mut lines = paths.lines();
        let root = PathBuf::from(lines.next().unwrap_or_default());
        let git_dir = PathBuf::from(lines.next().unwrap_or_default());
        let common = PathBuf::from(lines.next().unwrap_or_default());
        if !cwd.starts_with(&root)
            || lines.next().is_some()
            || [&root, &git_dir, &common]
                .iter()
                .any(|p| !p.is_absolute() || !p.is_dir())
        {
            return Err(crate::language::text("Can’t identify the session’s Git root", "无法确认会话的 Git 根目录").into());
        }
        Ok((root, git_dir, common.canonicalize().map_err(|_| msg_stale())?))
    }
}

pub(super) fn handle(
    home: &Path,
    conn: &Connection,
    tmux: &Tmux,
    card: &str,
    action: Action,
) -> Result<Value, String> {
    let target = Target::resolve(home, conn, card)?;
    use Action::*;
    let token = match &action {
        Repository => return Ok(json!(Inventory::read(&target)?)),
        Stats { keys } => return Inventory::read(&target)?.stats(&target, keys),
        BranchPlan { change } => return change.prepare(home, conn, tmux, &target, None),
        BranchApply { change, confirm } => return change.prepare(home, conn, tmux, &target, Some(confirm)),
        List {
            preview,
            path,
            target: key,
        } => return review::inspect(&target, key.as_deref(), *preview, path.as_deref(), None),
        Patch {
            token,
            scope,
            path,
            target: key,
        } => return review::inspect(&target, key.as_deref(), Some(*scope), Some(path), Some(token)),
        Stage { token, .. } | Commit { token, .. } | Preview { token, .. } | Sync { token, .. } => token,
    };
    // Different cards can point to the same index. Re-read the status
    // under the lease on every write, not just when opening a preview.
    let _lock = if matches!(action, Stage { .. } | Commit { .. } | Sync { .. }) {
        Some(files::lock(
            home,
            &format!("codediff:{}", target.git_dir.display()),
        )?)
    } else {
        None
    };
    let status = review::Status::read(&target)?;
    if *token != status.token {
        return Err(msg_stale().into());
    }
    if status.busy {
        return Err(crate::language::text("Resolve conflicts or finish the current Git operation in the terminal, then press r to refresh", "仓库有冲突或其他 Git 操作尚未完成。请先在终端处理，再按 r 刷新").into());
    }
    match action {
        Stage {
            scope,
            path,
            stamp,
            undo,
            hunk,
            ..
        } => status.stage(&target, scope, &path, &stamp, undo, hunk),
        Commit { message, .. } => status.commit(&target, &message),
        Preview { direction, .. } => status.sync(&target, direction, None),
        Sync {
            direction, confirm, ..
        } => status.sync(&target, direction, Some(&confirm)),
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests;
