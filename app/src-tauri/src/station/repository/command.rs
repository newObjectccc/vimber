//! Run Git without a shell, pager, interactive prompts or a user-provided
//! command line. Read queries must not refresh the index or run a diff driver.
use std::{
    io::{Read, Write},
    os::unix::process::CommandExt,
    path::Path,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

pub(super) const MAX_PATCH: usize = 512 * 1024;
const MAX_RESULT: usize = 4 << 20;
fn msg_failed() -> &'static str {
    crate::language::text("Git operation failed. Check repository status and permissions, then press r to refresh.", "Git 操作失败，请确认仓库状态和访问权限后按 r 刷新")
}
pub(super) fn msg_too_large() -> &'static str {
    crate::language::text("Diff too large. Preview stopped. Review in a local editor.", "差异过大，已停止预览。请在本地编辑器中核对")
}

fn command(dir: &Path) -> Command {
    let mut cmd = Command::new("/usr/bin/git");
    cmd.current_dir(dir)
        .args([
            "--no-pager",
            "--literal-pathspecs",
            "-c",
            "color.ui=false",
            "-c",
            "core.quotePath=false",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "diff.mnemonicPrefix=false",
        ])
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "/usr/bin/false")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_EDITOR", "/usr/bin/false")
        .env("GIT_NO_REPLACE_OBJECTS", "1");
    for var in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_NAMESPACE",
        "GIT_PREFIX",
        "GIT_EXTERNAL_DIFF",
        "GIT_CONFIG_PARAMETERS",
        "GIT_CONFIG_COUNT",
    ] {
        cmd.env_remove(var);
    }
    cmd
}

// A remote URL, a token or arbitrary hook output may occur in stderr. Give the
// user a useful recovery action without forwarding those bytes to the WebView.
fn failure(bytes: &[u8]) -> String {
    let err = String::from_utf8_lossy(bytes).to_lowercase();
    let has = |list: &[&str]| list.iter().any(|x| err.contains(x));
    if has(&["not a git repository", "not a git work tree"]) {
        crate::language::text("This session’s folder is outside a Git worktree", "这个会话的目录不在 Git 工作树中")
    } else if has(&["appears as both a file and as a directory"]) {
        crate::language::text("Stage the conflicting deletion first, then stage this file.", "请先暂存与此路径冲突的删除项，再暂存此文件。")
    } else if has(&["index.lock", "another git process"]) {
        crate::language::text("Index in use. Wait for other Git operations to finish, then refresh.", "暂存区正在使用，请等其他 Git 操作结束后刷新")
    } else if has(&["would be overwritten by checkout", "would be overwritten by switch"]) {
        crate::language::text("Git stopped because switching would overwrite local files. You can create a separate worktree for this branch.", "切换会覆盖本地文件，Git 已中止操作。可以为该分支另建独立工作树")
    } else if has(&["already checked out at", "already used by worktree", "already used by work tree"]) {
        crate::language::text("Branch checked out in another worktree. Press w to refresh and view.", "分支已在其他工作树中检出，按 w 刷新后可直接查看")
    } else if has(&[
        "non-fast-forward",
        "fetch first",
        "not possible to fast-forward",
        "divergent branches",
        "would be overwritten",
    ]) {
        crate::language::text("Can’t fast-forward safely. Check remote and local changes in the terminal, then press r to refresh.", "无法安全快进。请在终端核对远端和本地改动，再按 r 刷新")
    } else if has(&[
        "authentication",
        "could not read username",
        "permission denied (publickey)",
        "terminal prompts disabled",
        "access denied",
    ]) {
        crate::language::text("Remote authentication failed. Sign in to Git in the terminal and retry.", "远端认证失败。请先在终端完成 Git 登录，再重试")
    } else if has(&[
        "could not resolve",
        "failed to connect",
        "network is unreachable",
        "connection timed out",
    ]) {
        crate::language::text("Can’t connect to the remote. Check your network or proxy and retry.", "无法连接远端，请检查网络或代理后重试")
    } else if has(&["author identity", "auto-detect email"]) {
        crate::language::text("Configure user.name and user.email in Git first", "请先在 Git 中设置 user.name 和 user.email")
    } else if has(&["failed to sign", "gpg failed"]) {
        crate::language::text("Signing failed. Check Git signing settings in the terminal.", "签名失败，请在终端检查 Git 签名设置")
    } else if has(&["no space left"]) {
        crate::language::text("Not enough disk space. Free some space and refresh.", "磁盘空间不足，请腾出空间后刷新")
    } else if has(&["dubious ownership"]) {
        crate::language::text("Git can’t confirm repository ownership. Check in the terminal.", "Git 无法确认仓库所有者，请到终端核对")
    } else if has(&["[rejected]", "remote rejected", "protected branch"]) {
        crate::language::text("Remote rejected the push. Check branch protection and permissions in the terminal.", "远端拒绝了推送，请在终端核对分支保护和权限")
    } else {
        msg_failed()
    }
    .into()
}

fn drain(mut stream: impl Read, limit: usize) -> std::io::Result<Vec<u8>> {
    let mut data = Vec::new();
    stream.by_ref().take(limit as u64 + 1).read_to_end(&mut data)?;
    // Drain even if the child has more to write. Do not deadlock on either pipe.
    std::io::copy(&mut stream, &mut std::io::sink())?;
    Ok(data)
}

fn execute(
    dir: &Path,
    args: &[&str],
    input: Option<Vec<u8>>,
    limit: usize,
    diff_exit: bool,
) -> Result<String, String> {
    let mut cmd = command(dir);
    let write = input.is_some();
    if write {
        cmd.env("PATH", crate::env::command_path());
    } else {
        cmd.env("GIT_OPTIONAL_LOCKS", "0")
            .args(["-c", "core.hooksPath=/dev/null"]);
    }
    let mut child = cmd
        .args(args)
        .process_group(0)
        .stdin(if input.as_ref().is_some_and(|s| !s.is_empty()) {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| crate::language::text("Can’t start Git. Check command-line tools.", "无法启动 Git，请检查命令行工具"))?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let stdin = child.stdin.take();
    let (tx, rx) = mpsc::channel();
    let errors = tx.clone();
    thread::spawn(move || {
        let _ = errors.send((true, drain(stderr, 16384)));
    });
    thread::spawn(move || {
        let _ = tx.send((false, drain(stdout, limit)));
    });
    if let (Some(mut pipe), Some(bytes)) = (stdin, input) {
        // The only stdin payloads are already size-bounded by the caller.
        thread::spawn(move || {
            let _ = pipe.write_all(&bytes);
        });
    }
    let until = Instant::now() + Duration::from_secs(if write { 90 } else { 12 });
    let mut out = Vec::new();
    let mut err = Vec::new();
    let done = (|| {
        for _ in 0..2 {
            let (error, stream) = rx.recv_timeout(until.saturating_duration_since(Instant::now())).ok()?;
            if error {
                err = stream.ok()?;
            } else {
                out = stream.ok()?;
            }
        }
        loop {
            if let Some(status) = child.try_wait().ok()? {
                return Some(status);
            }
            if Instant::now() >= until {
                return None;
            }
            thread::sleep(Duration::from_millis(3));
        }
    })();
    let Some(status) = done else {
        // Only this invocation's process group, including its remote helper.
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
        let _ = child.wait();
        return Err(crate::language::text("Git timed out or was interrupted. Outcome unknown. Refresh and check the repository first.", "Git 超时或中断，结果未确认。请刷新并核对仓库后再操作").into());
    };
    if !(status.success() || (diff_exit && status.code() == Some(1))) {
        return Err(failure(&err));
    }
    // Hook output and filenames may use a non-UTF-8 encoding. Once Git
    // reports success, do not turn discarded output into a failed write.
    if write {
        return Ok(String::new());
    }
    if out.len() > limit {
        return Err(if limit == MAX_PATCH {
            msg_too_large()
        } else {
            crate::language::text("File list too large. Reduce the working tree and retry.", "文件列表过大，请缩小工作区后重试")
        }
        .into());
    }
    String::from_utf8(out).map_err(|_| crate::language::text("File contains non-UTF-8 data. View it in the terminal.", "文件含非 UTF-8 数据，请在终端查看").into())
}

pub(super) fn read(dir: &Path, args: &[&str]) -> Result<String, String> {
    execute(dir, args, None, MAX_RESULT, false)
}

pub(super) fn patch(dir: &Path, args: &[&str], no_index: bool) -> Result<String, String> {
    execute(dir, args, None, MAX_PATCH, no_index)
}

pub(super) fn write(dir: &Path, args: &[&str], data: &str) -> Result<(), String> {
    execute(dir, args, Some(data.as_bytes().to_vec()), MAX_RESULT, false).map(drop)
}

// One short read on first launch only. Never delay or reject a session when
// Git is unavailable. The original base survives CLI restarts.
pub(crate) fn initial_head(dir: &str) -> Option<String> {
    let mut cmd = command(Path::new(dir));
    cmd.env("GIT_OPTIONAL_LOCKS", "0")
        .args(["rev-parse", "--verify", "HEAD"]);
    let head = String::from_utf8(crate::env::output(&mut cmd, 1)?).ok()?;
    let head = head.trim();
    super::oid(head).then(|| head.to_owned())
}
