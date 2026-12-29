//! Branch changes have a separate preview / confirm path. A selector can
//! identify only an existing local ref or checkout in the card's repository.
//! The only name supplied by the renderer is a new, validated branch name.
use super::{
    command::{read, write},
    db, digest, files, oid,
    repository::{Entry, Inventory},
    review::Status,
    store, Connection, Target, Tmux, msg_stale,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
};

#[derive(Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Change {
    Create {
        start: String,
        name: String,
        worktree: bool,
    },
    Attach {
        branch: String,
    },
    Switch {
        branch: String,
        tree: String,
    },
}

fn branch_name(t: &Target, name: &str) -> Result<(), String> {
    let invalid = crate::language::text("Invalid branch name. Try a name like feature/search.", "分支名无效，可使用 feature/search 这样的名称");
    if name.len() > 240
        || name.starts_with('-')
        || matches!(name, "@" | "HEAD" | "")
        || name.chars().any(|c| {
            c.is_control() || matches!(c, '\u{200b}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return Err(invalid.into());
    }
    // Validate a literal ref, never expand the previous-checkout shorthand.
    read(&t.root, &["check-ref-format", &format!("refs/heads/{name}")]).map_err(|_| invalid)?;
    Ok(())
}

fn destination(home: &Path, t: &Target, repo: &Inventory, name: &str) -> Result<PathBuf, String> {
    let parent = home.canonicalize().map_err(|_| msg_stale())?.join("worktrees");
    if parent.is_symlink()
        || parent.starts_with(&t.common)
        || repo
            .entries
            .iter()
            .filter_map(|e| e.root.as_ref())
            .any(|root| parent.starts_with(root))
    {
        return Err(crate::language::text("Worktree must be a regular local folder outside the repository", "工作树必须位于仓库之外的本地普通目录").into());
    }
    let slug: String = name
        .chars()
        .take(36)
        .map(|c| if c.is_alphanumeric() || c == '-' { c } else { '-' })
        .collect();
    let suffix = digest(serde_json::to_vec(&(&t.common, name)).map_err(|_| msg_stale())?);
    let dest = parent.join(format!("{slug}-{}", &suffix[..10]));
    if dest.try_exists().unwrap_or(true)
        || dest.is_symlink()
        || repo.entries.iter().any(|e| e.root.as_ref() == Some(&dest))
    {
        return Err(crate::language::text("Target worktree folder already exists or hasn’t been cleaned up. Check it and retry.", "目标工作树目录已存在或尚未清理，请核对后再试").into());
    }
    Ok(dest)
}

// Check live Vimber panes (including archived cards) as well as workflows
// which can write again without an interactive pane. Never read pane content.
fn check_users(home: &Path, conn: &Connection, tmux: &Tmux, root: &Path) -> Result<usize, String> {
    let active = crate::language::text("An agent or editor is using this folder. Stop the process first or create a separate worktree.", "有 Agent 或编辑器正在使用这个目录。请先停止对应进程，或另建独立工作树");
    if db::runs(conn)?
        .iter()
        .any(|r| !r.phase.closed() && r.auto && Path::new(r.cwd()).starts_with(root))
    {
        return Err(crate::language::text("A Work Station workflow is using this folder. Create a separate worktree.", "工作台自动流程正在使用这个目录，请另建独立工作树").into());
    }
    let panes = tmux
        .if_running(&[
            "list-panes",
            "-a",
            "-F",
            "#{pane_dead}\t#{session_name}\t#{pane_current_path}",
        ])
        .map_err(|_| crate::language::text("Can’t verify running sessions. Check tmux or create a separate worktree.", "无法核对正在运行的会话，请检查 tmux 或另建独立工作树"))?;
    let mut live = HashSet::new();
    for line in panes.lines() {
        if let Some((name, path)) = line.strip_prefix("0\tvc-").and_then(|s| s.split_once('\t')) {
            if Path::new(path).starts_with(root) {
                return Err(active.into());
            }
            live.insert(name);
        }
    }
    let state = store::load(home)?.ok_or(msg_stale())?;
    let mut count = 0;
    for card in ["cards", "archive"]
        .into_iter()
        .flat_map(|k| state[k].as_array().into_iter().flatten())
    {
        if !card["kind"].is_null() {
            continue;
        }
        let Some(cwd) = card["cwd"].as_str().or_else(|| card["ws"].as_str()) else {
            continue;
        };
        if !Path::new(cwd).starts_with(root) {
            continue;
        }
        let id = card["id"].as_str().unwrap_or_default();
        if live.contains(id)
            || live.contains(format!("{id}-nvim").as_str())
            || live.contains(format!("{id}-yazi").as_str())
        {
            return Err(active.into());
        }
        if card["fork"]["branch"].is_string() && card["cwd"] != card["ws"] {
            return Err(crate::language::text("This folder belongs to a forked session. Keep its original branch or create another worktree.", "这是分叉会话的独立目录，请保留原分支或另建工作树").into());
        }
        count += 1;
    }
    Ok(count)
}

impl Change {
    pub(super) fn prepare(
        &self,
        home: &Path,
        conn: &Connection,
        tmux: &Tmux,
        t: &Target,
        proof: Option<&str>,
    ) -> Result<Value, String> {
        let _repository = if proof.is_some() {
            Some(files::lock(
                home,
                &format!("codediff-refs:{}", t.common.display()),
            )?)
        } else {
            None
        };
        let repo = Inventory::read(t)?;
        let source: &Entry = repo.find(Some(match self {
            Self::Create { start, .. } => start,
            Self::Switch { branch, .. } | Self::Attach { branch } => branch,
        }))?;
        if !oid(&source.head) {
            return Err(crate::language::text("Make the first commit before creating a branch or worktree", "请先完成首次提交，再创建分支或工作树").into());
        }
        let name = if let Self::Create { name, .. } = self {
            branch_name(t, name)?;
            if repo.entries.iter().any(|e| {
                e.name == *name
                    || e.name.starts_with(&format!("{name}/"))
                    || name.starts_with(&format!("{}/", e.name))
            }) {
                return Err(crate::language::text("Branch name already in use or conflicting with an existing branch. Choose another name.", "分支名已存在或与现有分支冲突，请换一个名称").into());
            }
            name
        } else {
            if source.root.is_some() {
                return Err(crate::language::text("Branch already checked out in a worktree. Press w to view it.", "该分支已在工作树中检出，请按 w 直接查看对应目录").into());
            }
            branch_name(t, &source.name)?;
            &source.name
        };
        let mut plan = json!({
            "name": name, "start":source.label(), "head":source.head,
            "sessionRoot":t.root, "sessionHead":repo.entries[0].head, "sessionBranch":repo.entries[0].label(),
        });
        let _checkout;
        let mut switch_token = String::new();
        let destination = match self {
            Self::Switch { tree, .. } => {
                let entry = repo.find(Some(tree))?;
                if entry.locked {
                    return Err(crate::language::text("Worktree locked. Cannot switch branches.", "工作树已锁定，不能切换分支").into());
                }
                if entry.name.is_empty() || entry.head.is_empty() {
                    return Err(crate::language::text("Detached HEAD or no commits yet. Check the branch in the terminal first.", "目录处于分离 HEAD 或尚无提交，请先在终端确认分支").into());
                }
                let target = entry.checkout(t)?;
                if proof.is_some() {
                    _checkout = files::lock(home, &format!("codediff:{}", target.git_dir.display()))?;
                }
                let status = Status::read(&target)?;
                entry.check(&status)?;
                if status.busy || target.git_dir.join("index.lock").exists() {
                    return Err(crate::language::text("Resolve conflicts or finish Git operations in the target folder before switching", "目标目录存在冲突或 Git 操作未完成，请先处理后再切换").into());
                }
                if !status.files.is_empty() {
                    return Err(crate::tr_format!(
                        "Switch blocked. This folder has {} uncommitted files. Check changes first or create a separate worktree.", "该目录有 {} 个未提交文件，已阻止切换。可先查看改动，或另建独立工作树",
                        status.files.len()
                    ));
                }
                let sessions = check_users(home, conn, tmux, &target.root)?;
                plan["sessions"] = json!(sessions);
                plan["from"] = json!(entry.label());
                plan["fromHead"] = json!(entry.head);
                switch_token = status.token;
                Some(target.root)
            }
            Self::Create { worktree: false, .. } => None,
            _ => Some(destination(home, t, &repo, name)?),
        };
        plan["path"] = json!(destination);
        let meta = t.common.metadata().map_err(|_| msg_stale())?;
        let seal = digest(
            serde_json::to_vec(&(
                self,
                &plan,
                &t.id,
                &t.sid,
                &t.agent,
                &t.cwd,
                meta.dev(),
                meta.ino(),
                switch_token,
            ))
            .map_err(|_| msg_stale())?,
        );
        let Some(confirm) = proof else {
            plan["confirm"] = json!(seal);
            return Ok(plan);
        };
        if seal != confirm {
            return Err(crate::language::text("Session, branch or target folder changed. Nothing run. Choose Check again to confirm the latest target.", "会话、分支或目标目录已变化，本次未执行。请点「重新核对」确认最新目标").into());
        }
        let path = destination.as_deref().and_then(Path::to_str);
        let message = match self {
            Self::Create { worktree: false, .. } => {
                write(&t.root, &["branch", "--no-track", "--", name, &source.head], "")?;
                crate::tr_format!("Created local branch {name}. Session folder unchanged.", "已新建本地分支 {name}，会话目录保持不变")
            }
            Self::Switch { .. } => {
                let root = destination.as_deref().ok_or(msg_stale())?;
                write(
                    root,
                    &[
                        "switch",
                        "--no-guess",
                        "--no-overwrite-ignore",
                        "--no-recurse-submodules",
                        "--",
                        name,
                    ],
                    "",
                )
                .map_err(|e| crate::tr_format!("{e}. Refresh, then check the branch and files in the target folder before retrying.", "{e}。请先刷新并检查目标目录的分支及文件，再决定是否重试"))?;
                crate::tr_format!("Switched {} to {name}", "已在 {} 切换到 {name}", root.display())
            }
            _ => {
                files::dir(home, "worktrees")?;
                let path = path.ok_or(msg_stale())?;
                let mut args = vec!["worktree", "add", "--no-guess-remote"];
                if matches!(self, Self::Create { .. }) {
                    args.extend(["--no-track", "-b", name, "--", path, &source.head]);
                } else {
                    args.extend(["--", path, name]);
                }
                write(&t.root, &args, "").map_err(|e| crate::tr_format!("{e}. Refresh and check whether the branch and worktree were created.", "{e}。请刷新后核对分支和工作树是否已创建"))?;
                crate::tr_format!("Created a separate worktree for {name}", "已为 {name} 创建独立工作树")
            }
        };
        // A post-checkout hook may fail after Git has updated the target.
        // Never suggest repeating a completed write if refreshing fails.
        let entry = Inventory::read(t).ok().and_then(|r| {
            r.entries
                .into_iter()
                .find(|e| e.name == *name && e.root == destination && e.head == source.head)
        });
        Ok(json!({"message": if entry.is_some() { message } else {
            crate::language::text("Git ran but the latest location is unknown. Press r to refresh and check.", "Git 已执行，无法确认最新位置。请按 r 刷新后核对").into()
        }, "entry":entry}))
    }
}
