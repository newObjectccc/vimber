//! All operations work on Git's actual index. A commit never implies add,
//! pull never rebases/stashes, and push is one explicit non-forced refspec.
use super::{
    command::{read, write},
    digest,
    review::Status,
    Direction, Scope, Target, msg_stale,
};
use serde_json::{json, Value};
use std::path::Path;

fn selected_hunk(patch: &str, index: usize) -> Result<String, String> {
    let mut starts = patch.match_indices("\n@@ ").map(|(n, _)| n + 1).peekable();
    let header = *starts.peek().ok_or(msg_stale())?;
    let start = starts.nth(index).ok_or(msg_stale())?;
    let end = starts.next().unwrap_or(patch.len());
    Ok(format!("{}{}", &patch[..header], &patch[start..end]))
}

impl Status {
    // Even literal pathspecs match whole subtrees. Resetting either end of a
    // rename must not restore or drop another staged file across a file/dir swap.
    fn reset_overlaps(&self, path: &str, old: Option<&str>) -> bool {
        self.files.iter().any(|(other, f)| {
            if other == path || f.index.is_empty() {
                return false;
            }
            let overlaps = |a: &str, b: &str| Path::new(a).starts_with(b) || Path::new(b).starts_with(a);
            std::iter::once(other.as_str()).chain(f.old.as_deref()).any(|b| {
                overlaps(path, b) || old.is_some_and(|a| overlaps(a, b))
            })
        })
    }

    pub fn stage(
        &self,
        target: &Target,
        scope: Scope,
        path: &str,
        stamp: &str,
        undo: bool,
        hunk: Option<usize>,
    ) -> Result<Value, String> {
        // A base..worktree diff can include committed lines. Always operate
        // on a displayed index..worktree or HEAD..index patch, never a range.
        if !matches!(scope, Scope::Work | Scope::Staged) {
            return Err(crate::language::text("Press 1 or 3 to check the actual diff before staging", "请按 1 或 3 核对实际差异后再暂存").into());
        }
        let file = self.files.get(path).ok_or(msg_stale())?;
        if file.conflict || file.submodule || (!undo && file.protected(path)) {
            return Err(crate::language::text("Handle this file manually in the terminal", "这个文件需要在终端手动处理").into());
        }
        let patch = self.patch(target, scope, path)?;
        if patch.stamp != stamp || undo != (scope == Scope::Staged || file.work.is_empty()) {
            return Err(msg_stale().into());
        }
        if let Some(n) = hunk {
            if !patch.hunks {
                return Err(crate::language::text("Only whole-file operations are supported here", "此文件仅支持整份操作").into());
            }
            let part = selected_hunk(&patch.text, n)?;
            let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
            if undo {
                args.push("--reverse");
            }
            args.push("-");
            write(&target.root, &args, &part).map_err(|_| crate::language::text("Hunk changed or can’t be staged separately. Press r to refresh.", "这个改块已变化或无法单独暂存，请按 r 刷新"))?;
        } else if (undo && file.index == "A" && file.old.is_none()) || (!undo && file.work == "D") {
            // Remove exactly this index entry, including when the file on disk
            // has become a directory. Never recurse into its new contents.
            write(&target.root, &["update-index", "--force-remove", "--", path], "")?;
        } else if undo {
            if self.reset_overlaps(path, file.old.as_deref()) {
                return Err(crate::language::text("Unstage the conflicting file or folder contents first. Other staged files were kept.", "请先取消暂存与此路径冲突的文件或目录内的改动。其他暂存项已保留。").into());
            }
            // Path-limited mixed reset, including in an unborn branch. No
            // checkout or worktree restoration. Undo both ends of a rename.
            let mut args = vec!["reset", "-q", "--", path];
            if let Some(old) = file.old.as_deref() {
                args.push(old);
            }
            write(&target.root, &args, "")?;
        } else {
            // Unlike add, update-index without --replace rejects file/directory
            // conflicts instead of implicitly removing an ancestor or children.
            write(&target.root, &["update-index", "--add", "--", path], "")?;
        }
        Ok(json!({"message": if undo { crate::language::text("Unstaged. Working tree kept intact.", "已取消暂存，工作区内容保留") } else { crate::language::text("Staged", "已加入暂存区") }}))
    }

    pub fn commit(&self, t: &Target, message: &str) -> Result<Value, String> {
        let message = message.trim();
        if message.is_empty() || message.len() > 16384 || message.contains('\0') {
            return Err(crate::language::text("Enter a commit message up to 16 KB", "请填写提交说明（最多 16 KB）").into());
        }
        if !self.files.values().any(|f| !f.index.is_empty()) {
            return Err(crate::language::text("Nothing staged. Press s to stage changes first.", "暂存区为空，先按 s 暂存改动").into());
        }
        if self
            .files
            .iter()
            .any(|(path, f)| !f.index.is_empty() && f.protected(path))
        {
            return Err(crate::language::text("The index includes unpreviewed sensitive paths or submodules. Check them and commit in the terminal.", "暂存区包含未预览的敏感路径或子模块，请先核对并在终端提交").into());
        }
        if self.branch == "(detached)" {
            return Err(crate::language::text("No branch checked out. Switch to the target branch before committing.", "当前未检出分支，请切到目标分支后再提交").into());
        }
        write(&t.root, &["commit", "--file=-"], message)
            .map_err(|e| crate::tr_format!("{e}. Check commit hooks and signing in the terminal.", "{e}。可在终端检查提交钩子和签名"))?;
        let head = read(&t.root, &["rev-parse", "--short", "HEAD"]).unwrap_or_default();
        Ok(json!({"message": crate::tr_format!("Committed to {} · {}", "已提交到 {} · {}", self.branch, head.trim())}))
    }

    pub fn sync(&self, t: &Target, direction: Direction, confirm: Option<&str>) -> Result<Value, String> {
        let push = direction == Direction::Push;
        let root = &t.root;
        if self.branch == "(detached)" || self.head.is_empty() {
            return Err(crate::language::text("Check out a local branch with at least one commit first", "请先检出一个有提交的本地分支").into());
        }
        if !push && !self.files.is_empty() {
            return Err(crate::language::text("Uncommitted changes. Commit or handle them in the terminal before pulling.", "有未提交的改动。请先提交或在终端处理，再拉取").into());
        }
        let source = format!("refs/heads/{}", self.branch);
        let tracking = read(
            root,
            &[
                "for-each-ref",
                "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(push:remotename)%00%(push:remoteref)",
                &source,
            ],
        )?;
        let refs: Vec<_> = tracking.trim_end().split('\0').collect();
        let [upstream, tracked, push_remote, push_ref] = refs[..] else {
            return Err(msg_stale().into());
        };
        let publish = upstream.is_empty() && tracked.is_empty();
        if publish && !push {
            return Err(crate::language::text("No upstream branch. Push the new branch or set an upstream in the terminal.", "未关联上游分支。先推送新分支或在终端设置上游").into());
        }
        let names = read(root, &["remote"])?;
        let mut remotes = names.lines();
        // A fork can fetch from upstream and push to the user's own remote.
        // Respect Git's pushRemote / pushDefault without changing the pull target.
        let remote = if push && !push_remote.is_empty() {
            push_remote
        } else if publish {
            let first = remotes.next().ok_or(crate::language::text("No remote. Configure a Git remote in the terminal first.", "还没有远端，请先在终端配置 Git 远端"))?;
            if remotes.next().is_none() {
                first
            } else if names.lines().any(|s| s == "origin") {
                "origin"
            } else {
                return Err(crate::language::text("Multiple remotes. Set the upstream branch in the terminal first.", "存在多个远端，请先在终端设置上游分支").into());
            }
        } else {
            upstream
        };
        let branch = if !push {
            tracked
        } else if !push_ref.is_empty() {
            push_ref
        } else if publish || remote != upstream {
            &source
        } else if tracked == source {
            tracked
        } else {
            // In particular a local topic branch tracking origin/main
            // must not accidentally turn a quick push into a main update.
            return Err(crate::language::text("Local and upstream branch names differ. Specify the push target in the terminal.", "本地与上游分支名不同，请在终端明确指定推送分支").into());
        };
        let short = branch
            .strip_prefix("refs/heads/")
            .ok_or(crate::language::text("Upstream isn’t a remote branch. Check Git configuration.", "上游不是远程分支，请检查 Git 配置"))?;
        if remote.starts_with('-') || !names.lines().any(|s| s == remote) || remote == "." || short.is_empty() {
            return Err(crate::language::text("Linked Git remote not found. Check the upstream in the terminal.", "找不到关联的 Git 远端，请在终端核对上游").into());
        }
        let mut lookup = vec!["remote", "get-url", "--all"];
        if push {
            lookup.push("--push");
        }
        lookup.push(remote);
        let urls = read(root, &lookup)?;
        if urls.lines().count() != 1 || urls.trim().is_empty() {
            return Err(crate::language::text("Remote has multiple URLs. Check them in the terminal first.", "远端包含多个地址，请在终端核对后操作").into());
        }
        // Bind confirmation to the effective URL (including pushurl) but
        // never serialize credentials, URL parameters or arbitrary stderr.
        let dest = format!("{remote}/{short}");
        let seal = digest(
            serde_json::to_vec(&(&self.token, direction, &urls, remote, branch, publish)).map_err(|_| msg_stale())?,
        );
        let Some(proof) = confirm else {
            let commits = if push && remote == upstream && branch == tracked && self.ahead > 0 {
                read(root, &["log", "-8", "--format=%h %s", "@{upstream}..HEAD", "--"])
                    .map_err(|_| crate::language::text("Can’t read outgoing commits. Check the upstream and retry.", "无法读取待推送的提交，请核对上游后重试"))?
            } else {
                String::new()
            };
            let host = url::Url::parse(urls.trim())
                .ok()
                .and_then(|u| u.host_str().map(String::from));
            return Ok(json!({"confirm":seal, "dest":dest, "host":host, "publish":publish, "commits":commits}));
        };
        if proof != seal {
            return Err(msg_stale().into());
        }
        if push {
            // Pin the exact reviewed tip for a tracked branch. For first
            // publication Git requires the named source to set its upstream.
            let from = if publish { &source } else { &self.head };
            let refspec = format!("{from}:{branch}");
            let mirror = format!("remote.{remote}.mirror=false");
            let mut args = vec!["-c", &mirror, "push", "--no-follow-tags", "--recurse-submodules=no"];
            if publish {
                args.push("--set-upstream");
            }
            args.extend(["--", remote, &refspec]);
            write(root, &args, "")?;
        } else {
            write(
                root,
                &[
                    "pull",
                    "--no-rebase",
                    "--ff-only",
                    "--no-autostash",
                    "--no-tags",
                    "--recurse-submodules=no",
                    "--",
                    remote,
                    branch,
                ],
                "",
            )?;
        }
        Ok(json!({"message":format!("{} {dest}", if push { crate::language::text("Pushed to", "已推送至") } else { crate::language::text("Synced", "已同步") })}))
    }
}
