//! A receipt must come from this child, on this turn. Screen text and tmux
//! status are deliberately not inputs. Prompts use stdin, never shell strings.
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    os::unix::{
        fs::{DirBuilderExt, OpenOptionsExt},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use super::{
    files,
    model::{clean, uid},
};
use crate::env;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub(super) struct Receipt {
    pub status: String,
    pub summary: String,
    pub verification: String,
}

#[derive(Default)]
struct Stream {
    sid: Option<String>,
    started: bool,
    complete: bool,
    message: String,
}

fn msg_bad() -> &'static str {
    crate::language::text("No complete, unique Codex delivery receipt. Check the session. Vimber won’t resend automatically.", "没有收到完整、唯一的 Codex 交付回执。请核对会话，系统不会自动重发")
}

impl Stream {
    fn event(&mut self, v: Value) -> Result<(), String> {
        match v["type"].as_str() {
            Some("thread.started") if self.sid.is_none() && !self.started => {
                let id = v["thread_id"].as_str().ok_or(msg_bad())?;
                uuid::Uuid::parse_str(id).map_err(|_| msg_bad())?;
                self.sid = Some(id.to_string());
            }
            Some("turn.started") if self.sid.is_some() && !self.started => self.started = true,
            // Codex can report a non-fatal model metadata warning before
            // turn.started. A warning is neither a receipt nor a failed turn.
            Some("item.completed") if v["item"]["type"] == "error" && v["item"]["severity"] == "warning" => (),
            Some("item.completed") if v["item"]["type"] == "error" => return Err(msg_bad().into()),
            Some("item.completed") if self.started && !self.complete => {
                if v["item"]["type"] == "agent_message" {
                    self.message = v["item"]["text"].as_str().ok_or(msg_bad())?.to_string();
                }
            }
            Some("turn.completed") if self.started && !self.complete => self.complete = true,
            Some("item.started" | "item.updated" | "warning") => (),
            Some("turn.failed" | "error") => {
                return Err(crate::language::text("Codex failed. Check local sign-in, model and quota. Verify actual progress first.", "Codex 返回失败，请检查本机登录、模型和额度，核对实际进度后再处理").into())
            }
            _ => return Err(msg_bad().into()),
        }
        Ok(())
    }

    fn receipt(self, review: bool) -> Result<Receipt, String> {
        if !self.complete || self.sid.is_none() {
            return Err(msg_bad().into());
        }
        let mut result: Receipt = serde_json::from_str(&self.message).map_err(|_| msg_bad())?;
        result.summary = clean(&result.summary, 8000);
        result.verification = clean(&result.verification, 4000);
        if !choices(review).contains(&result.status.as_str())
            || result.summary.is_empty()
            || result.verification.is_empty()
        {
            return Err(msg_bad().into());
        }
        Ok(result)
    }
}

fn choices(review: bool) -> [&'static str; 3] {
    if review {
        ["pass", "changes", "blocked"]
    } else {
        ["delivered", "blocked", "failed"]
    }
}

struct Schema(PathBuf);
impl Drop for Schema {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn schema(home: &Path, review: bool) -> Result<Schema, String> {
    let shape = json!({"type":"object","additionalProperties":false,
        "properties":{
            "status":{"type":"string","enum":choices(review)},
            "summary":{"type":"string"},
            "verification":{"type":"string"}
        },
        "required":["status","summary","verification"]
    });
    write_schema(&files::dir(home, "station-jobs")?, shape)
}

fn write_schema(dir: &Path, shape: Value) -> Result<Schema, String> {
    let path = dir.join(format!("{}.json", uid()));
    let mut f = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&path)
        .map_err(|_| crate::language::text("Couldn’t create receipt schema", "无法创建回执格式"))?;
    f.write_all(shape.to_string().as_bytes())
        .map_err(|_| crate::language::text("Couldn’t write receipt schema", "无法写入回执格式"))?;
    Ok(Schema(path))
}

pub(super) struct Runtime {
    program: PathBuf,
    env: HashMap<String, String>,
}

impl Runtime {
    pub fn codex() -> Result<Self, String> {
        Ok(Self {
            program: env::which("codex").ok_or(crate::language::text("codex not found. Install the CLI or assign manually.", "找不到 codex，请安装 CLI 或使用手动派发"))?,
            env: env::login_env().clone(),
        })
    }

    #[cfg(test)]
    pub fn fixture(program: PathBuf) -> Self {
        Self {
            program,
            env: HashMap::from([("PATH".into(), "/usr/bin:/bin".into())]),
        }
    }

    /// Called on a worker thread with a per-run OS lock. The callback records
    /// thread identity as soon as it arrives and checks cancellation on ticks.
    pub fn run(
        &self,
        home: &Path,
        cwd: &str,
        card: &str,
        review: bool,
        prompt: String,
        tick: impl FnMut(Option<&str>) -> Result<(), String>,
    ) -> Result<Receipt, String> {
        let schema = schema(home, review)?;
        let sandbox = if review { "read-only" } else { "workspace-write" };
        let mut cmd = Command::new(&self.program);
        cmd.env_clear()
            .envs(&self.env)
            .current_dir(cwd)
            .args([
                "exec",
                "--json",
                "--sandbox",
                sandbox,
                "--web-search",
                "disabled",
                "--no-read-memories",
                "--no-subagents",
                "--output-schema",
            ])
            .arg(&schema.0)
            .arg("-");
        Self::execute(cmd, prompt, Duration::from_secs(3600), Some(card), tick)?.receipt(review)
    }

    /// A briefing is never run in a project or attached to an agent. Only a
    /// bounded, user-previewed document is written to this child's stdin.
    pub fn brief(
        &self,
        shape: Value,
        prompt: String,
        tick: impl FnMut(Option<&str>) -> Result<(), String>,
    ) -> Result<String, String> {
        struct Scratch(PathBuf);
        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = fs::remove_dir(&self.0);
            }
        }
        let path = std::env::temp_dir().join(format!("vc-brief-{}", uid()));
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .map_err(|_| crate::language::text("Can’t create temporary folder", "无法创建临时目录"))?;
        let dir = Scratch(path);
        let schema = write_schema(&dir.0, shape)?;
        let mut cmd = Command::new(&self.program);
        cmd.env_clear().current_dir(&dir.0);
        for key in [
            "PATH",
            "HOME",
            "CODEX_HOME",
            "LANG",
            "TERM",
            "TMPDIR",
            "USER",
            "SHELL",
            "HTTPS_PROXY",
            "HTTP_PROXY",
            "ALL_PROXY",
            "NO_PROXY",
            "https_proxy",
            "http_proxy",
            "all_proxy",
            "no_proxy",
        ] {
            if let Some(value) = self.env.get(key) {
                cmd.env(key, value);
            }
        }
        cmd.args([
            "exec",
            "--json",
            "--ephemeral",
            "--skip-git-repo-check",
            "--ignore-user-config",
            "--no-read-memories",
            "--no-subagents",
            "--web-search",
            "disabled",
            "--sandbox",
            "read-only",
            "-c",
            "project_doc_max_bytes=0",
            "-c",
            "analytics.enabled=false",
        ]);
        for name in [
            "shell_tool",
            "unified_exec",
            "apps",
            "plugins",
            "hooks",
            "view_image",
            "image_generation",
            "goals",
        ] {
            cmd.args(["--disable", name]);
        }
        cmd.arg("--output-schema").arg(&schema.0).arg("-");
        let out = Self::execute(cmd, prompt, Duration::from_secs(100), None, tick)?;
        if !out.complete || out.sid.is_none() || out.message.len() > 128 * 1024 {
            return Err(crate::language::text("No complete briefing result received", "没有收到完整的整理结果").into());
        }
        Ok(out.message)
    }

    fn execute(
        mut cmd: Command,
        prompt: String,
        timeout: Duration,
        card: Option<&str>,
        mut tick: impl FnMut(Option<&str>) -> Result<(), String>,
    ) -> Result<Stream, String> {
        tick(None)?;
        let mut child = cmd
            .process_group(0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| crate::language::text("Can’t start Codex. Check the CLI version and path.", "启动 Codex 失败，请检查 CLI 版本和路径"))?;
        let job = card.map(|id| crate::resources::track(id, child.id()));
        let mut stdin = child.stdin.take().unwrap();
        let writer = thread::spawn(move || stdin.write_all(prompt.as_bytes()));
        let stdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::sync_channel(32);
        let reader = thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                let mut buf = vec![];
                let bytes = Read::by_ref(&mut reader)
                    .take(4 * 1024 * 1024)
                    .read_until(b'\n', &mut buf);
                if matches!(bytes, Ok(0)) {
                    break;
                }
                if bytes.is_err() || !buf.ends_with(b"\n") {
                    let _ = tx.send(Value::Null);
                    break;
                }
                if buf.iter().all(u8::is_ascii_whitespace) {
                    continue;
                }
                let event = serde_json::from_slice(&buf).unwrap_or(Value::Null);
                if tx.send(event).is_err() {
                    break;
                }
            }
        });
        let start = Instant::now();
        let mut checked = Instant::now();
        let mut stream = Stream::default();
        let mut eof = false;
        let outcome = (|| -> Result<(), String> {
            loop {
                if checked.elapsed() > Duration::from_millis(350) {
                    if start.elapsed() > timeout {
                        return Err(crate::language::text("Codex timed out and was stopped. Check the result.", "Codex 执行超时，已停止，请核对运行结果").into());
                    }
                    tick(None)?;
                    checked = Instant::now();
                }
                if eof {
                    if let Some(status) = child.try_wait().map_err(|_| msg_bad())? {
                        return if status.success() {
                            Ok(())
                        } else {
                            Err(crate::language::text("Codex exited unexpectedly. Check local sign-in and CLI version. No automatic retry.", "Codex 异常退出，请检查本机登录及 CLI 版本。不会自动重发").into())
                        };
                    }
                    thread::park_timeout(Duration::from_millis(80));
                } else {
                    match rx.recv_timeout(Duration::from_millis(120)) {
                        Ok(event) => {
                            let first = stream.sid.is_none();
                            stream.event(event)?;
                            if first && stream.sid.is_some() {
                                tick(stream.sid.as_deref())?;
                            }
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => (),
                        Err(mpsc::RecvTimeoutError::Disconnected) => eof = true,
                    }
                }
            }
        })();
        if outcome.is_err() {
            if matches!(child.try_wait(), Ok(None)) {
                // process_group(0) creates a new process group for this job only.
                unsafe {
                    libc::killpg(child.id() as i32, libc::SIGKILL);
                }
                let _ = child.kill();
            }
            let _ = child.wait();
        }
        drop(job);
        drop(rx);
        outcome?;
        reader.join().map_err(|_| msg_bad())?;
        writer.join().map_err(|_| msg_bad())?.map_err(|_| msg_bad())?;
        Ok(stream)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_one_turn_receipt_is_required() {
        let thread = json!({"type":"thread.started","thread_id":uid()});
        let start = json!({"type":"turn.started"});
        let item = json!({"type":"item.completed","item":{"type":"agent_message","text":
            json!({"status":"delivered","summary":"ok","verification":"unit"}).to_string()}});
        let done = json!({"type":"turn.completed"});
        let parse = |v: Vec<Value>, review| {
            let mut stream = Stream::default();
            for e in v {
                stream.event(e)?;
            }
            stream.receipt(review)
        };
        assert!(parse(vec![thread.clone(), start.clone(), item.clone(), done.clone()], false).is_ok());
        let warning = json!({"type":"item.completed","item":{"type":"error","severity":"warning"}});
        assert!(parse(
            vec![thread.clone(), warning, start.clone(), item.clone(), done.clone()],
            false
        )
        .is_ok());
        for v in [
            vec![start.clone(), item.clone(), done.clone()],
            vec![thread.clone(), start.clone(), item.clone()],
            vec![thread.clone(), start.clone(), item.clone(), done.clone(), done.clone()],
            vec![thread.clone(), start.clone(), json!({"type":"turn.failed"})],
            vec![thread.clone(), start.clone(), json!({"type":"Stop"})],
            vec![thread.clone(), start.clone(), done.clone()],
        ] {
            assert!(parse(v, false).is_err());
        }
        assert!(parse(vec![thread, start, item, done], true).is_err());
    }
}
