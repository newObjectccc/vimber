//! Capture a read-only baseline and an immutable patch. Never stage, stash,
//! commit or clean the user's checkout. Do not send an ambiguous diff.
use super::model::{digest, Evidence};
use std::{
    fs,
    io::Read,
    path::Path,
    process::{Command, Stdio},
};

const LIMIT: usize = 384 * 1024;
fn msg_large() -> &'static str {
    crate::language::text("Changes too large or include binary or special files. Check the scope manually.", "变更过大、包含二进制或特殊文件，请人工核对范围")
}
fn msg_dirty() -> &'static str {
    crate::language::text("An automatic workflow needs a clean, exclusive Git working tree. Use a separate worktree or assign manually.", "自动流程需要干净、独占的 Git 工作区。请用单独的 worktree 或切换到手动派发")
}
fn msg_git() -> &'static str {
    crate::language::text("Can’t read Git history. Choose the root of a repository with an initial commit.", "无法读取 Git 记录，请选择有初始提交的 Git 仓库根目录")
}

fn git(cwd: &str, args: &[&str]) -> Result<String, String> {
    let mut child = Command::new("/usr/bin/git")
        .current_dir(cwd)
        .args([
            "--no-pager",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "color.ui=false",
            "-c",
            "core.quotePath=false",
            "-c",
            "core.hooksPath=/dev/null",
        ])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .stdin(Stdio::null())
        .spawn()
        .map_err(|_| msg_git())?;
    let mut bytes = vec![];
    let result = child
        .stdout
        .take()
        .unwrap()
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes);
    let status = child.wait().map_err(|_| msg_git())?;
    if bytes.len() > LIMIT {
        return Err(msg_large().into());
    }
    if !status.success() || result.is_err() {
        return Err(msg_git().into());
    }
    String::from_utf8(bytes).map_err(|_| msg_large().into())
}

fn revision(cwd: &str) -> Result<(String, String), String> {
    let head = git(cwd, &["rev-parse", "--verify", "HEAD"])?.trim().to_string();
    let branch = git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])?.trim().to_string();
    Ok((head, branch))
}

pub fn baseline(cwd: &str) -> Result<Evidence, String> {
    prepare(cwd, false)
}

pub fn prepare(cwd: &str, isolated: bool) -> Result<Evidence, String> {
    let root = git(cwd, &["rev-parse", "--show-toplevel"])?;
    if fs::canonicalize(root.trim_end()).ok() != fs::canonicalize(cwd).ok() {
        return Err(msg_git().into());
    }
    if !isolated && !git(cwd, &["status", "--porcelain=v1", "-z", "--untracked-files=normal"])?.is_empty() {
        return Err(msg_dirty().into());
    }
    let (base, branch) = revision(cwd)?;
    Ok(Evidence {
        base,
        branch,
        ..Default::default()
    })
}

/// Preview is side-effect free. Branch and directory are derived solely from
/// the host's data directory and the canonical dispatch UUID.
pub fn destination(home: &Path, project: &str, id: &str) -> Result<(String, String), String> {
    let uuid = uuid::Uuid::parse_str(id).map_err(|_| crate::language::text("Invalid dispatch ID", "无效派发 ID"))?;
    let short = &uuid.simple().to_string()[..12];
    let parent = fs::canonicalize(home)
        .map_err(|_| crate::language::text("Can’t verify local folder", "无法确认本地目录"))?
        .join("worktrees");
    if parent.starts_with(project) || parent.is_symlink() {
        return Err(crate::language::text("A separate worktree must be in a regular local folder outside the project", "独立工作树必须位于项目之外的本地普通目录").into());
    }
    let path = parent.join(short);
    if path.try_exists().unwrap_or(true) || path.is_symlink() {
        return Err(crate::language::text("Worktree already exists. Reselect the task. The existing folder won’t be overwritten.", "目标工作树已经存在，请重新选择任务，不会覆盖现有目录").into());
    }
    Ok((path.display().to_string(), format!("vim-canvas/{short}")))
}

pub fn create(home: &Path, project: &str, id: &str, target: &str, evidence: &Evidence) -> Result<(), String> {
    let (path, branch) = destination(home, project, id)?;
    if path != target
        || branch != evidence.branch
        || !matches!(evidence.base.len(), 40 | 64)
        || !evidence.base.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(crate::language::text("Invalid worktree destination or baseline. Nothing run.", "工作树目标或基线无效，未执行").into());
    }
    super::files::dir(home, "worktrees")?;
    git(project, &["worktree", "add", "-b", &branch, &path, &evidence.base])
        .map_err(|_| crate::language::text("Couldn’t create a separate worktree. Check the branch, disk space and permissions. Existing files kept.", "创建独立工作树失败，请检查 Git 分支、磁盘空间和项目权限。未自动清理已有文件"))?;
    Ok(())
}

pub(super) fn safe(path: &str) -> bool {
    if path.chars().any(char::is_control) {
        return false;
    }
    let path = Path::new(path);
    if path.is_absolute() || path.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
        return false;
    }
    let name = path.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    !(name.starts_with(".env")
        || name.ends_with(".pem")
        || name.ends_with(".key")
        || name.ends_with(".p12")
        || matches!(
            name.as_str(),
            "id_rsa" | "id_ed25519" | ".npmrc" | ".netrc" | "credentials.json" | "auth.json"
        ))
}

pub fn freeze(cwd: &str, base: &Evidence) -> Result<(Evidence, String), String> {
    let (head, branch) = revision(cwd)?;
    if branch != base.branch
        || head != base.base && git(cwd, &["merge-base", "--is-ancestor", &base.base, "HEAD"]).is_err()
    {
        return Err(crate::language::text("Branch or baseline changed. Can’t confirm the scope of changes.", "分支或基线已改变，无法确认本次修改范围").into());
    }
    let tracked = git(
        cwd,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--name-only",
            "-z",
            &base.base,
            "--",
        ],
    )?;
    let extra = git(cwd, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    let mut files: Vec<_> = tracked
        .split_terminator('\0')
        .chain(extra.split_terminator('\0'))
        .map(String::from)
        .collect();
    files.sort();
    files.dedup();
    if files.is_empty() {
        return Err(crate::language::text("No file changes relative to the baseline. Check delivery.", "未检测到相对基线的文件改动，请核对交付").into());
    }
    if files.len() > 128 {
        return Err(msg_large().into());
    }
    if files.iter().any(|p| !safe(p)) {
        return Err(crate::language::text("Sensitive or unusual paths found. Automatic review paused. Check manually.", "包含敏感或异常路径，已暂停自动复审，请手动核对").into());
    }
    let mut patch = git(
        cwd,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--no-color",
            "--full-index",
            &base.base,
            "--",
        ],
    )?;
    if patch.contains("Binary files ") || patch.contains("Subproject commit ") {
        return Err(msg_large().into());
    }
    for relative in extra.split_terminator('\0') {
        let path = Path::new(cwd).join(relative);
        let meta = path.symlink_metadata().map_err(|_| msg_large())?;
        if !meta.is_file() || meta.len() > LIMIT as u64 {
            return Err(msg_large().into());
        }
        let body = fs::read_to_string(path).map_err(|_| msg_large())?;
        if body.contains('\0') {
            return Err(msg_large().into());
        }
        patch.push_str(&format!(
            "\n--- /dev/null\n+++ b/{relative}\n@@ -0,0 +1,{} @@\n",
            body.lines().count()
        ));
        for line in body.split_inclusive('\n') {
            patch.push('+');
            patch.push_str(line);
        }
        if !body.ends_with('\n') {
            patch.push_str("\n\\ No newline at end of file\n");
        }
        if patch.len() > LIMIT {
            return Err(msg_large().into());
        }
    }
    if patch.is_empty() {
        return Err(crate::language::text("Can’t read the full diff. Review manually.", "无法读取完整差异，请人工审核").into());
    }
    let evidence = Evidence {
        head,
        branch,
        base: base.base.clone(),
        files,
        digest: digest(&patch),
    };
    Ok((evidence, patch))
}

pub fn verify(cwd: &str, evidence: &Evidence) -> Result<(), String> {
    let (current, _) = freeze(cwd, evidence)?;
    if current.digest != evidence.digest || current.head != evidence.head {
        return Err(crate::language::text("Working tree changed after delivery. Original diff kept. Review manually.", "工作区在交付后发生了变化，已保留原始差异，请人工核对").into());
    }
    Ok(())
}

#[cfg(test)]
pub(super) fn repo() -> std::path::PathBuf {
    let root = super::test_dir().canonicalize().unwrap();
    let cwd = root.to_str().unwrap();
    git(cwd, &["init", "-q", "-b", "test"]).unwrap();
    fs::write(root.join("tracked.txt"), "before\n").unwrap();
    git(cwd, &["add", "tracked.txt"]).unwrap();
    git(
        cwd,
        &[
            "-c",
            "user.name=Tester",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=/dev/null",
            "commit",
            "-qm",
            "init",
        ],
    )
    .unwrap();
    root
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dirty_start_and_late_changes_stop_review_without_staging() {
        crate::language::set(Some("zh-CN"));
        let root = repo();
        let cwd = root.to_str().unwrap();
        let base = baseline(cwd).unwrap();
        assert!(freeze(cwd, &base).is_err());
        fs::write(root.join("tracked.txt"), "after\n").unwrap();
        fs::write(root.join("新 文件.txt"), "new\n").unwrap();
        assert!(baseline(cwd).is_err());
        let (ev, patch) = freeze(cwd, &base).unwrap();
        assert_eq!(ev.files.len(), 2);
        assert!(patch.contains("+after") && patch.contains("+new"));
        verify(cwd, &ev).unwrap();
        assert!(git(cwd, &["diff", "--cached", "--name-only"]).unwrap().is_empty());
        fs::write(root.join("新 文件.txt"), "later\n").unwrap();
        assert!(verify(cwd, &ev).is_err());
        fs::write(root.join(".env.local"), "ignored secret").unwrap();
        assert!(freeze(cwd, &base).unwrap_err().contains("敏感"));
        fs::remove_dir_all(root).unwrap();
    }
}
