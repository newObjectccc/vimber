//! Codediff is an official host view. The renderer selects a persisted
//! session, never a working directory, reference, URL or Git command.
mod actions;
mod command;
mod evidence;
mod review;

use super::{db, files, model::digest};
use crate::{history, run::Run, store};
pub(crate) use command::initial_head;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const STALE: &str = "会话、分支或改动已变化。本次未执行，请按 r 刷新后核对";

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Work,
    Session,
    Staged,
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
    List {
        preview: Option<Scope>,
        path: Option<String>,
    },
    Patch {
        token: String,
        scope: Scope,
        path: String,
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

#[derive(Debug)]
struct Target {
    id: String,
    agent: String,
    sid: Option<String>,
    cwd: PathBuf,
    root: PathBuf,
    git_dir: PathBuf,
    base: Option<String>,
    // Only a known fork or dispatch with a matching branch is labelled
    // as a private worktree. An arbitrary cwd override is not attribution.
    private_branch: Option<String>,
}

impl Target {
    fn resolve(home: &Path, conn: &Connection, id: &str) -> Result<Self, String> {
        if db::switches(conn)?["codediff"] == false {
            return Err("Codediff 已停用".into());
        }
        if !history::valid_card(id) {
            return Err("请选择一个会话".into());
        }
        let state = store::load(home)?.ok_or("画布还未保存，请稍后重试")?;
        let mut cards = ["cards", "archive"]
            .into_iter()
            .flat_map(|k| state[k].as_array().into_iter().flatten())
            .filter(|c| c["id"] == id);
        let card = cards.next().ok_or("找不到这个会话，请返回画布重新选择")?;
        if cards.next().is_some() || !card["kind"].is_null() {
            return Err("请选择一张 Agent 会话卡".into());
        }
        let agent = card["agent"].as_str().ok_or("没有关联的 Agent")?;
        let ws = card["ws"].as_str().ok_or("没有关联的项目")?;
        if !state["workspaces"]
            .as_array()
            .is_some_and(|all| all.iter().any(|w| w["path"] == ws))
        {
            return Err("该会话的项目已从画布移除".into());
        }
        let cwd = card["cwd"].as_str().unwrap_or(ws);
        if !Path::new(cwd).is_absolute() || store::resolve_dir(cwd)? != cwd {
            return Err("会话目录已变化，请在画布核对原工作树".into());
        }
        let mut sid = card["sid"].as_str().map(String::from);
        let mut base = None;
        if let Some(run) = Run::load(&home.join("status"), id)? {
            if run.cwd != cwd
                || run.agent != agent
                || run.sid.as_ref().zip(sid.as_ref()).is_some_and(|(a, b)| a != b)
            {
                return Err("会话和实际工作目录不匹配，请重新选择".into());
            }
            sid = sid.or(run.sid);
            base = run.code_base;
        }
        let mut private_branch = None;
        if let (Some(start), Some(branch)) = (card["fork"]["base"].as_str(), card["fork"]["branch"].as_str()) {
            if cwd != ws && oid(start) {
                base = Some(start.to_owned());
                private_branch = Some(branch.to_owned());
            }
        }
        if let Some(key) = card["stationRun"].as_str() {
            if let Some(r) = db::find(conn, key)? {
                if r.cwd() != cwd || !(r.card == id || r.review_card.as_deref() == Some(id)) {
                    return Err(STALE.into());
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
        let paths = command::read(&cwd, &["rev-parse", "--show-toplevel", "--absolute-git-dir"])?;
        let mut lines = paths.lines();
        let root = PathBuf::from(lines.next().unwrap_or_default());
        let git_dir = PathBuf::from(lines.next().unwrap_or_default());
        if !cwd.starts_with(&root) || !root.is_dir() || !git_dir.is_absolute() || lines.next().is_some() {
            return Err("无法确认会话的 Git 根目录".into());
        }
        Ok(Self {
            id: id.into(),
            agent: agent.into(),
            sid,
            cwd,
            root,
            git_dir,
            base: base.filter(|b| oid(b)),
            private_branch,
        })
    }
}

pub(super) fn handle(home: &Path, conn: &Connection, card: &str, action: Action) -> Result<Value, String> {
    let target = Target::resolve(home, conn, card)?;
    use Action::*;
    // Different cards can point to the same index. Re-read the status
    // under the lease on every write, not just when opening a preview.
    let _lock = if matches!(action, Stage { .. } | Commit { .. } | Sync { .. }) {
        Some(files::lock(home, &format!("codediff:{}", target.git_dir.display()))?)
    } else {
        None
    };
    let mut status = review::Status::read(&target)?;
    let token = match &action {
        List { preview, path } => {
            status.relate(&target);
            let mut data = json!(status);
            // Return the first patch in this same request. Opening the
            // panel should not need to run status twice on a large repo.
            if let Some(scope) = *preview {
                if let Some(selected) = status.preferred(scope, path.as_deref()) {
                    if let Ok(patch) = status.preview(&target, scope, selected) {
                        data["preview"] = json!({"path":selected,"patch":patch});
                    }
                }
            }
            return Ok(data);
        }
        Stage { token, .. }
        | Patch { token, .. }
        | Commit { token, .. }
        | Preview { token, .. }
        | Sync { token, .. } => token,
    };
    if *token != status.token {
        return Err(STALE.into());
    }
    if let Patch { scope, path, .. } = action {
        if scope == Scope::Session {
            status.relate(&target);
        }
        return status.preview(&target, scope, &path);
    }
    if status.busy {
        return Err("仓库有冲突或其他 Git 操作尚未完成。请先在终端处理，再按 r 刷新".into());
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
        Sync { direction, confirm, .. } => status.sync(&target, direction, Some(&confirm)),
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests;
