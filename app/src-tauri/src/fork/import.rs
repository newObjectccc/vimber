use super::{
    pipe::Pipe,
    transcript::{self, Message, Turn, msg_invalid, MARKER},
};
use crate::{env, history};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::Path,
    process::Command,
};
use uuid::Uuid;

fn verify(agent: &str, cwd: &str, sid: &str, turns: &[Turn]) -> Result<(), String> {
    let root = history::root(agent).ok_or(msg_invalid())?;
    let path = history::locate(&root, agent, sid, Path::new(cwd))?;
    let actual = transcript::local(&path, agent, sid, true)?;
    if transcript::messages(&actual).ne(transcript::messages(turns)) {
        return Err(crate::tr_format!(
            "History saved by {agent} differs from the preview. Nothing sent. Check the CLI version or use a summary.", "{agent} 保存的历史与预览不一致，未发送。请检查 CLI 版本或改用摘要"
        ));
    }
    Ok(())
}

// Public Pi JSONL v3. Generate a new linear tree with no provider choices,
// capabilities or previous tool extensions. The CLI opens the exact new path.
pub(super) fn pi(cwd: &str, turns: &[Turn], source: &str, parent: &str, anchor: &str) -> Result<String, String> {
    let mut dir = history::root("pi").ok_or(msg_invalid())?;
    if !env::login_env()
        .get("PI_CODING_AGENT_SESSION_DIR")
        .is_some_and(|p| Path::new(p).is_absolute())
    {
        let slug = cwd.trim_start_matches('/').replace(['/', '\\', ':'], "-");
        dir = dir.join(format!("--{slug}--"));
    }
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir)
        .map_err(|_| crate::language::text("Can’t create Pi session folder", "不能创建 Pi 会话目录"))?;
    if dir.is_symlink() {
        return Err(crate::language::text("Pi session folder can’t be a symbolic link", "Pi 会话目录不能是符号链接").into());
    }
    let now = time::OffsetDateTime::now_utc();
    let stamp = format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        now.year(),
        u8::from(now.month()),
        now.day(),
        now.hour(),
        now.minute(),
        now.second(),
        now.millisecond()
    );
    let sid = Uuid::new_v4().to_string();
    let path = dir.join(format!("{}_{}.jsonl", stamp.replace([':', '.'], "-"), sid));
    let mut buf = Vec::new();
    let millis = now.unix_timestamp_nanos() as i64 / 1_000_000;
    let mut append = |v: Value| -> Result<(), String> {
        serde_json::to_writer(&mut buf, &v).map_err(|_| msg_invalid())?;
        buf.push(b'\n');
        Ok(())
    };
    append(json!({"type":"session","version":3,"id":sid,"timestamp":stamp,"cwd":cwd}))?;
    let mut prev = Uuid::new_v4().to_string();
    append(
        json!({"type":"custom","customType":"vim-canvas.origin","timestamp":stamp,
        "parentId":null,"id":prev,"data":{"agent":source,"session":parent,"through":anchor}}),
    )?;
    for m in transcript::messages(turns) {
        let id = Uuid::new_v4().to_string();
        let mut msg = json!({"role":m.role,"timestamp":millis,"content":[{"type":"text","text":m.text}]});
        if m.role == "assistant" {
            let usage = json!({"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"totalTokens":0,
                "cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}});
            msg["api"] = json!("openai-responses");
            msg["provider"] = json!("vim-canvas");
            msg["model"] = json!(format!("imported-{source}"));
            msg["stopReason"] = json!("stop");
            msg["usage"] = usage;
        }
        append(json!({"type":"message","id":id,"parentId":prev,"timestamp":stamp,"message":msg}))?;
        prev = id;
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .map_err(|_| crate::language::text("Can’t create Pi session", "不能新建 Pi 会话"))?;
    file.write_all(&buf)
        .and_then(|_| file.sync_all())
        .map_err(|_| crate::language::text("Couldn’t save Pi history. Check disk space.", "保存 Pi 历史失败，请检查磁盘空间"))?;
    verify("pi", cwd, &sid, turns)?;
    Ok(sid)
}

fn claude_event(m: &Message, sid: &str, source: &str) -> Value {
    let mut msg = json!({"role":m.role,"content":[{"type":"text","text":m.text}]});
    let user = m.role == "user";
    if !user {
        msg["type"] = json!("message");
        msg["id"] = json!(format!("msg_{}", Uuid::new_v4().simple()));
        msg["model"] = json!(format!("imported-{source}"));
        msg["stop_reason"] = json!("end_turn");
        msg["stop_sequence"] = Value::Null;
        msg["usage"] = json!({"input_tokens":0,"output_tokens":0});
    }
    let mut event = json!({"type":m.role,"message":msg,"uuid":Uuid::new_v4().to_string(),"parent_tool_use_id":null,"session_id":sid});
    if user {
        event["shouldQuery"] = json!(false);
        event["client_composed"] = json!(true);
    }
    event
}

fn compatible(bytes: &[u8]) -> bool {
    let version = String::from_utf8_lossy(bytes);
    let Some(v) = version.split_whitespace().next() else {
        return false;
    };
    let parts: Vec<_> = v
        .trim_start_matches('v')
        .split('.')
        .map(str::parse::<u32>)
        .collect::<Result<_, _>>()
        .unwrap_or_default();
    parts.len() == 3 && parts[..] >= [2, 1, 311][..] && parts[0] == 2
}

pub(super) fn claude(cwd: &str, turns: &[Turn], source: &str) -> Result<String, String> {
    let sid = Uuid::new_v4().to_string();
    let bin = env::which("claude").ok_or(crate::language::text("Claude Code not found", "找不到 Claude Code"))?;
    // History import runs independently of the authenticated, interactive
    // resume. No provider credentials, project settings, MCP, or tools. A CLI
    // regression that tries to query a model must fail locally.
    let command = || {
        let mut cmd = Command::new(&bin);
        cmd.current_dir(cwd).env_clear();
        for k in ["HOME", "PATH", "LANG", "TMPDIR", "USER", "CLAUDE_CONFIG_DIR"] {
            if let Some(s) = env::login_env().get(k) {
                cmd.env(k, s);
            }
        }
        cmd.env("DISABLE_AUTOUPDATER", "1")
            .env("DISABLE_TELEMETRY", "1")
            .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
            .env("ANTHROPIC_BASE_URL", "http://127.0.0.1:1");
        cmd
    };
    if !env::output(command().arg("--version"), 5).is_some_and(|x| compatible(&x)) {
        return Err(crate::language::text("Turn-by-turn import requires Claude Code 2.1.311 or a compatible newer 2.x version. Upgrade or use a text draft.", "逐轮导入需要 Claude Code 2.1.311 或兼容的 2.x 新版，请升级或选择文字草稿").into());
    }
    let pipe = Pipe::start(
        command().args([
            "--bare",
            "--setting-sources",
            "",
            "--strict-mcp-config",
            "--tools",
            "",
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--session-id",
            &sid,
        ]),
        "Claude Code",
    )?;
    // A pipe close after an assistant event can lose that answer. Flush it
    // with one labelled, non-query user boundary, then verify the actual log.
    let marker = Message::new(true, crate::language::text(transcript::EN_MARKER, MARKER).into());
    let end = turns
        .last()
        .and_then(|t| t.messages.last())
        .is_some_and(|m| m.role == "assistant")
        .then_some(&marker);
    for m in transcript::messages(turns).chain(end) {
        pipe.send(claude_event(m, &sid, source))?;
        if m.role == "user" {
            loop {
                let v = pipe.read()?;
                match v["type"].as_str() {
                    Some("result") if v["subtype"] == "success" => break,
                    Some("result" | "assistant" | "control_request") => {
                        return Err(crate::language::text("Import stopped because Claude Code didn’t treat the history as read-only", "Claude Code 未按只读历史处理，已停止导入").into())
                    }
                    _ => {}
                }
            }
        }
    }
    pipe.close()?;
    verify("claude", cwd, &sid, turns)?;
    Ok(sid)
}
