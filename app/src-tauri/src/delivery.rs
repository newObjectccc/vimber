//! Ordinary delivery requires the original idle editor. Only the dedicated
//! turn controls can target a verified running editor. Never type into a
//! shell, permission menu or unknown UI.
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::process::Stdio;
use std::thread;
use std::time::Duration;

pub mod questions;
pub mod turn;

use crate::{agents, env, history, poll, run, store, tmux::{PaneState, Tmux}, App, Core};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Deserialize)]
pub struct Recipient {
    id: String,
    agent: String,
    cwd: String,
    sid: Option<String>,
    fresh: bool,
    text: String,
}

#[derive(Serialize)]
pub struct Receipt {
    pub sid: Option<String>,
    pub launched: bool,
    #[serde(rename = "startedAt")]
    pub started_at: Option<u64>,
}

fn valid(r: &Recipient) -> Result<(), String> {
    if r.id.len() < 2 || r.id.len() > 80 || !history::valid_card(&r.id) {
        return Err(crate::language::text("Invalid card", "无效卡片").into());
    }
    if !agents::BUILTIN.iter().any(|(name, _)| *name == r.agent) {
        return Err(crate::language::text("Copy the draft and send it manually in this CLI’s terminal", "此 CLI 需复制草稿后在终端手动发送").into());
    }
    let text = r.text.trim();
    if text.is_empty() || r.text.len() > 65536 {
        return Err(crate::language::text("Draft is empty or exceeds 64 KiB", "草稿为空或超过 64 KiB").into());
    }
    // Grok interprets these bare prompts as quit, including Vim aliases.
    if r.agent == "grok" && matches!(text.to_ascii_lowercase().as_str(), "exit" | "quit" | ":q" | ":q!" | ":wq" | ":wq!") {
        return Err(crate::language::text("Grok treats this text as an exit command. Use the original terminal.", "Grok 会把这段文字当成退出命令，请在原终端操作").into());
    }
    if text.starts_with(['/', '!', '@', '>'])
        || (text.starts_with('-') && !text.starts_with("- "))
        || r.text.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
    {
        return Err(crate::language::text("Command prefix or control character detected. Confirm in the original terminal.", "含命令前缀或控制字符，请在原终端确认").into());
    }
    if r.fresh && r.sid.is_some() {
        return Err(crate::language::text("A session exists on this card. Reconnect first.", "这张卡已有会话，请先接回").into());
    }
    Ok(())
}

#[derive(PartialEq, Eq, Hash, Debug)]
struct Pane {
    identity: String,
    pane: String,
    y: usize,
    x: usize,
    hidden_cursor: bool,
    screen: String,
    hint: bool,
    hook: Option<String>,
}

fn meta(tm: &Tmux, name: &str, cwd: &str) -> Result<(String, String, usize, usize, bool), String> {
    let line = tm.run(&[
        "display-message",
        "-p",
        "-t",
        &format!("={name}:"),
        concat!(
            "#{pane_id}|#{pane_pid}|#{session_created}|#{pane_current_command}|",
            "#{pane_dead}|#{pane_in_mode}|#{bracket_paste_flag}|#{cursor_y}|#{cursor_x}|",
            "#{session_attached}|#{session_windows}|#{window_panes}|#{cursor_flag}|#{pane_start_path}"
        ),
    ])?;
    let v = line.trim_end_matches('\n').splitn(14, '|').collect::<Vec<_>>();
    if v.len() != 14 || v[4..7] != ["0", "0", "1"] || v[9..12] != ["0", "1", "1"] {
        return Err(crate::language::text("Terminal in use, closed or unable to paste safely", "终端正被使用、已退出或不支持安全粘贴").into());
    }
    if v[13] != cwd {
        return Err(crate::language::text("The terminal’s original working folder differs from the card’s", "终端的原始工作目录与卡片不同").into());
    }
    Ok((
        v[..4].join("|"),
        v[0].into(),
        v[7].parse().map_err(|_| crate::language::text("Unknown cursor position", "未知光标位置"))?,
        v[8].parse().map_err(|_| crate::language::text("Unknown cursor position", "未知光标位置"))?,
        v[12] == "0",
    ))
}

fn snapshot(core: &Core, r: &Recipient) -> Result<Pane, String> {
    observe(core, r, |key, identity| idle_event(core, r, key, identity))
}

fn idle_event(core: &Core, r: &Recipient, key: &str, identity: &str) -> Result<Option<String>, String> {
    let hook = if r.agent == "grok" {
        let pid = identity.split('|').nth(1).and_then(|v| v.parse().ok()).ok_or(crate::language::text("Can’t verify the Grok process", "无法核对 Grok 进程"))?;
        let sid = r.sid.as_deref().ok_or(crate::language::text("Missing Grok session ID", "缺少 Grok 会话 ID"))?;
        Some(crate::grok::idle_revision(pid, sid, std::path::Path::new(&r.cwd))?)
    } else {
        std::fs::read_to_string(core.status_dir().join(key)).ok()
    };
    if !matches!(r.agent.as_str(), "codex" | "grok") && !hook.as_deref().is_some_and(|h| h.contains('\n')) {
        return Err(crate::language::text("No trusted idle event yet. Use the original terminal.", "尚无可信的空闲事件，请在原终端操作").into());
    }
    if let Some((event, raw)) = hook.as_deref().and_then(|h| h.split_once('\n')) {
        let data: serde_json::Value = serde_json::from_str(raw).map_err(|_| crate::language::text("Incomplete session event", "会话事件不完整"))?;
        if let (Some(old), Some(new)) = (r.sid.as_deref(), data["session_id"].as_str()) {
            if old != new {
                return Err(crate::language::text("Session ID changed. Skipped.", "会话 ID 已变化，已跳过").into());
            }
        }
        if !(matches!(event, "SessionStart" | "Stop" | "Interrupted")
            || (event == "Notification" && data["notification_type"] == "idle_prompt"))
        {
            return Err(crate::language::text("Skipped because the session is neither idle nor finished replying", "当前事件不是空闲或已回复，已跳过").into());
        }
    }
    if let ("codex", Some(id)) = (r.agent.as_str(), &r.sid) {
        let root = history::root("codex").ok_or(crate::language::text("Missing Codex session folder", "缺少 Codex 会话目录"))?;
        let path = history::locate(&root, "codex", id, std::path::Path::new(&r.cwd))?;
        let mut log = crate::session_log::Log::default();
        let state = log.read_codex(&path).ok_or(crate::language::text("Can’t verify the Codex conversation yet", "暂时无法核对 Codex 对话"))?;
        if state.event.as_deref() == Some("task_started") {
            return Err(crate::language::text("Current Codex task still running", "当前 Codex 任务尚未结束").into());
        }
    }
    Ok(hook)
}

// Both conversation delivery and turn controls require the same unattached
// pane, foreground program, working directory and launch identity.
fn observe(core: &Core, r: &Recipient, check: impl FnOnce(&str, &str) -> Result<Option<String>, String>) -> Result<Pane, String> {
    let tm = &core.tmux;
    let name = format!("vc-{}", r.id);
    let (identity, pane, y, x, hidden_cursor) = meta(tm, &name, &r.cwd)?;
    let command = identity.split('|').next_back().unwrap_or("").to_ascii_lowercase();
    let program = match r.agent.as_str() {
        "pi" => matches!(command.as_str(), "pi" | "node" | "bun"),
        "codex" => crate::codex::executable_name(&command) || command == "node",
        "claude" => command.starts_with("claude") || command == "node",
        "droid" => command == "droid",
        "grok" => matches!(command.as_str(), "grok" | "grok-native") || command.strip_prefix("grok-").is_some_and(|s| {
            s.split('.').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
        }),
        _ => false,
    };
    if !program {
        return Err(crate::language::text("Foreground process doesn’t match the agent. Check the terminal.", "前台进程与 Agent 不符，请进入终端检查").into());
    }
    let env = tm.run(&["show-environment", "-t", &format!("={name}"), "VC_SESSION"])?;
    let binding = run::Run::load(&core.status_dir(), &r.id)?;
    if binding.as_ref().is_some_and(|run| {
        run.agent != r.agent || run.cwd != r.cwd || run.sid.as_ref().is_some_and(|sid| Some(sid) != r.sid.as_ref())
    }) {
        return Err(crate::language::text("The original card’s agent, folder or session changed", "原卡片的 Agent、目录或会话已变化").into());
    }
    let key = binding.as_ref().map_or(r.id.as_str(), |record| record.key.as_str());
    if env.trim() != format!("VC_SESSION={key}") {
        return Err(crate::language::text("Session identity mismatch", "会话身份不符").into());
    }
    if let Ok(agent) = tm.run(&["show-environment", "-t", &format!("={name}"), "VC_AGENT"]) {
        if agent.trim() != format!("VC_AGENT={}", r.agent) {
            return Err(crate::language::text("Session agent changed", "会话 Agent 已变化").into());
        }
    }
    let hook = check(key, &identity)?;
    let screen = tm.run(&["capture-pane", "-p", "-t", &pane])?;
    // The cursor can be at the start of a real, unfinished message. Text
    // alone (e.g. "Implement …") is not evidence of an empty input.
    let hint = if r.agent == "grok" {
        // Grok paints an italic ghost suggestion over an empty composer.
        // A real draft with the cursor at column zero must never qualify.
        x == 6 && screen.lines().skip(y + 2).any(|s| s.contains("Tab/→:accept suggestion"))
            && tm.run(&["capture-pane", "-p", "-e", "-t", &pane]).ok()
                .is_some_and(|styled| styled.lines().nth(y).is_some_and(|s| s.contains("\x1b[3m")))
    } else { prompt_line(&r.agent, &screen.lines().collect::<Vec<_>>(), y)
        .map(str::trim)
        .filter(|text| x <= 5 && placeholder(&r.agent, text))
        .is_some_and(|text| {
            tm.run(&["capture-pane", "-p", "-e", "-t", &pane])
                .ok()
                .is_some_and(|styled| styled.lines().nth(y).is_some_and(|line| dim_hint(line, text)))
        })
    };
    if (identity.clone(), pane.clone(), y, x, hidden_cursor) != meta(tm, &name, &r.cwd)? {
        return Err(crate::language::text("Terminal is changing", "终端正在变化").into());
    }
    Ok(Pane {
        identity,
        pane,
        y,
        x,
        hidden_cursor,
        screen,
        hint,
        hook,
    })
}

pub(crate) fn blocked(screen: &str) -> bool {
    let lower = screen.to_lowercase();
    dialog(&lower) || busy(&lower)
}

fn busy(lower: &str) -> bool {
    ["esc to interrupt", "esc to stop", "press esc to cancel", "esc cancel"]
        .iter().any(|s| lower.contains(s))
}

const QUESTIONS: &[&str] = &["would you like to", "do you want to", "是否允许", "是否确认", "是否继续"];

fn dialog(lower: &str) -> bool {
    QUESTIONS.iter().any(|s| lower.contains(s)) || dialog_controls(lower)
}

fn dialog_controls(lower: &str) -> bool {
    [
        "do you trust",
        "trust this folder",
        "allow command",
        "press enter to confirm",
        "enter to confirm",
        "enter to select",
        "enter:approve",
        "enter:confirm",
        "enter:allow",
        "tab:next option",
        "enter select",
        "enter continue",
        "enter confirm · esc",
        "(y/n)",
        "[y/n]",
        "1. yes",
        "1. allow",
        "permission required",
        "approval required",
        "waiting for approval",
        "sign in to",
        "please log in",
        "按回车确认",
        "回车选择",
        "等待授权",
        "需要批准",
        "信任此目录",
        "确认执行",
        "是否信任",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

// The transcript above a verified editor may itself be discussing a
// confirmation question. Keep controls and active work blocking throughout,
// and the full guard on the editor and its footer, including after a paste.
fn editor_blocked(lines: &[&str], first: usize, last: usize) -> bool {
    let start = lines.len().saturating_sub(14).min(first);
    let before = lines[start..first].join("\n").to_lowercase();
    if busy(&before) || dialog_controls(&before) || blocked(&lines[first..].join("\n")) {
        return true;
    }
    let framed = first > 0 && lines.get(last + 1).is_some_and(|bottom| {
        let top = lines[first - 1].trim();
        let bottom = bottom.trim();
        (top.starts_with("╭─") && bottom.starts_with("╰─"))
            || (top == bottom && (top.starts_with("────────") || top.starts_with("━━━━━━━━")))
    });
    // With no frame, a standalone question immediately above a prompt can
    // be the prompt itself. Only ignore phrases embedded in other prose.
    !framed && before.lines().any(|line| {
        let text = line.trim_start_matches([' ', '\t', '│', '❯', '›', '>']);
        QUESTIONS.iter().any(|q| text.starts_with(q))
    })
}

fn prompt_line<'a>(agent: &str, lines: &[&'a str], y: usize) -> Option<&'a str> {
    let line = lines.get(y)?.trim_start();
    match agent {
        "codex" => line.strip_prefix('›'),
        "claude" => line.strip_prefix('❯').or_else(|| line.strip_prefix('>')),
        "droid" => line.strip_prefix('>').or_else(|| line.strip_prefix('❯')),
        "pi" => {
            if let Some(rest) = line.strip_prefix('>') {
                return Some(rest);
            }
            let prev = lines.get(y.checked_sub(1)?)?.trim_start();
            if prev.starts_with("━━") || prev.starts_with("──") || prev.starts_with("╭─") {
                Some(line)
            } else {
                None
            }
        }
        _ => None,
    }
}

// A cursor at the beginning of a multiline input is not an empty prompt.
// Require a blank row or a known input frame/footer immediately below it.
fn ends_at_cursor(lines: &[&str], y: usize) -> bool {
    let Some(next) = lines.get(y + 1).map(|s| s.trim()) else {
        return true;
    };
    next.is_empty()
        || ["──", "━━", "╰─", "? for shortcuts", "? for help"]
            .iter()
            .any(|prefix| next.starts_with(prefix))
}

const DROID_STEER_HINT: &str = "Enter to steer · Ctrl+Enter to queue";

fn placeholder(agent: &str, text: &str) -> bool {
    if agent == "droid" && text == DROID_STEER_HINT { return true; }
    let hints: &[&str] = match agent {
        "codex" => &[
            "Ask Codex",
            "Explain this codebase",
            "Implement ",
            "Find and fix a bug",
            "Run /review",
            "Write tests ",
            "Use /",
        ],
        "claude" => &["Try \"", "Try “"],
        "droid" => &["Ask Droid", "Type a message"],
        _ => &[],
    };
    hints.iter().any(|h| text.starts_with(h))
}

// Accept only a single visibly muted completion hint. A normal input, split
// style span or unrecognized presentation is left for manual confirmation.
fn dim_hint(line: &str, text: &str) -> bool {
    line.split("\x1b[").skip(1).any(|span| {
        let Some((style, content)) = span.split_once('m') else {
            return false;
        };
        let muted = style == "2" || style.starts_with("2;") || style == "90" || style == "38;5;8";
        // Droid can render its empty editor hint in truecolor. Restrict
        // this exception to the exact hint and never accept normal text.
        let steering = text == DROID_STEER_HINT && style == "38;2;113;118;139";
        (muted || steering) && content.trim() == text
    })
}

// Claude Code 2.0 parks a hidden cursor just below its framed input, even
// halfway down a tall pane. Only accept this exact final frame. Never scan
// backwards for a prompt in the conversation or treat a draft as a hint.
fn classic_claude_input(pane: &Pane, lines: &[&str], expected: Option<&str>) -> bool {
    if !pane.hidden_cursor || pane.x != 0 || pane.y >= lines.len()
        || lines[pane.y..].iter().any(|s| !s.is_empty())
    {
        return false;
    }
    let visible = &lines[..pane.y];
    // Offline Claude Code 2.0 appends a transient marketplace notice on
    // the same status row. No arbitrary suffix or extra row is acceptable.
    const OFFLINE: &str = "Failed to install Anthropic marketplace · Will retry on next startup";
    let status = |line: &str, hint: &str| {
        let tail = line.trim().strip_suffix(OFFLINE);
        line.trim() == hint || tail.is_some_and(|s| s.ends_with(' ') && s.trim_end() == hint)
    };
    let frame = match (expected, visible.split_last()) {
        (None, Some((footer, rest))) if status(footer, "? for shortcuts") => rest,
        (Some(_), Some((footer, rest))) if status(footer, "ctrl+g to edit in Vim") || footer.trim() == OFFLINE => rest,
        (Some(_), _) => visible,
        _ => return false,
    };
    let Some((bottom, body)) = frame.split_last() else { return false };
    let rows = expected.unwrap_or("").split('\n');
    let Some(first) = body.len().checked_sub(rows.clone().count()) else { return false };
    if first == 0 || body[first - 1] != *bottom || bottom.chars().count() < 12
        || !bottom.chars().all(|c| c == '─')
        || editor_blocked(visible, first, body.len() - 1)
    {
        return false;
    }
    if expected.is_none() {
        // 2.0.76 alternates between the naked prompt and the single
        // non-breaking separator used before the first pasted character.
        // Don't trim arbitrary whitespace or match a prefix of a draft.
        return matches!(body[first], ">" | ">\u{a0}");
    }
    rows.enumerate().all(|(i, row)| {
        let prefix = if i == 0 { ">\u{a0}" } else { "  " };
        body[first + i].strip_prefix(prefix) == Some(row)
    })
}

// Grok frames every line (including continuation lines) and can restore
// interrupted prompts. Check the entire frame, footer and paste echo, not
// a matching line of old conversation higher up in the terminal.
fn grok_input(pane: &Pane, lines: &[&str], expected: Option<&str>) -> bool {
    let y = pane.y;
    if pane.hidden_cursor || y >= lines.len() || y + 12 < lines.len()
        || !lines.get(y + 1).is_some_and(|l| l.trim().starts_with("╰─") && l.trim().ends_with("─╯")) {
        return false;
    }
    let footer = lines[y + 2..].join("\n");
    if !(footer.contains("Ctrl+x:shortcuts") || footer.contains("Ctrl+.:shortcuts"))
        || footer.contains("Ctrl+c:cancel") {
        return false;
    }
    let rows = expected.unwrap_or("").split('\n').collect::<Vec<_>>();
    let Some(top) = y.checked_sub(rows.len()) else { return false };
    if !lines[top].trim().starts_with("╭─") || !lines[top].trim().ends_with("─╮")
        || editor_blocked(lines, top + 1, y) { return false; }
    if expected.is_none() {
        if pane.x != 6 || footer.contains("Enter:send") { return false; }
    } else if pane.hint || !footer.contains("Enter:send") {
        return false;
    }
    rows.iter().enumerate().all(|(i, text)| {
        let prefix = if i == 0 { "│ ❯ " } else { "│   " };
        let Some(input) = lines[top + i + 1].trim().strip_prefix(prefix).and_then(|s| s.strip_suffix('│'))
            else { return false };
        (expected.is_none() && pane.hint) || input.trim_end() == text.trim_end()
    })
}

// On the first few Codex turns the footer can be far above the bottom
// of the terminal. Ignore only unused rows below the real cursor.
fn editor_rows<'a>(agent: &str, pane: &'a Pane) -> Vec<&'a str> {
    let mut lines: Vec<_> = pane.screen.lines().collect();
    if agent == "codex" {
        while lines.len() > pane.y + 1 && lines.last() == Some(&"") { lines.pop(); }
    }
    lines
}

fn empty_input(agent: &str, pane: &Pane) -> bool {
    let lines = editor_rows(agent, pane);
    if agent == "grok" { return grok_input(pane, &lines, None); }
    if agent == "claude" && classic_claude_input(pane, &lines, None) {
        return true;
    }
    if pane.y >= lines.len() || !ends_at_cursor(&lines, pane.y)
        || pane.y + 12 < lines.len()
        || editor_blocked(&lines, pane.y, pane.y)
    {
        return false;
    }
    let Some(line) = prompt_line(agent, &lines, pane.y) else {
        return false;
    };
    pane.x <= 5 && (line.trim().is_empty() || pane.hint)
}

// Match the complete, visible input through the cursor. When a CLI compresses
// a paste, masks the input or wraps it ambiguously, leave Enter to the user.
fn echo_matches(agent: &str, pane: &Pane, text: &str) -> bool {
    let lines = editor_rows(agent, pane);
    if agent == "grok" { return grok_input(pane, &lines, Some(text)); }
    if agent == "claude" && classic_claude_input(pane, &lines, Some(text)) {
        return true;
    }
    if pane.hint
        || pane.y + 12 < lines.len()
        || pane.y >= lines.len()
        || !ends_at_cursor(&lines, pane.y)
    {
        return false;
    }
    let rows: Vec<_> = text.split('\n').collect();
    let Some(first) = (pane.y + 1).checked_sub(rows.len()) else {
        return false;
    };
    let Some(echo) = prompt_line(agent, &lines, first) else {
        return false;
    };
    !editor_blocked(&lines, first, pane.y)
        && echo.trim() == rows[0].trim()
        && rows
            .iter()
            .enumerate()
            .skip(1)
            .all(|(i, s)| lines[first + i].trim() == s.trim())
}

fn prepare(core: &Core, r: &Recipient) -> Result<(String, Option<Pane>), String> {
    valid(r)?;
    let mut sum = DefaultHasher::new();
    (&r.id, &r.agent, &r.sid, &r.text, &r.cwd, r.fresh).hash(&mut sum);
    let snap = if r.fresh {
        if core.tmux.state(&format!("vc-{}", r.id))? != PaneState::Missing
            || run::Run::load(&core.status_dir(), &r.id)?.is_some() {
            return Err(crate::language::text("Process already running. Preview again.", "已有进程，请重新预览").into());
        }
        store::resolve_dir(&r.cwd)?;
        env::which(&r.agent)
            .ok_or_else(|| crate::tr_format!("{} not found", "找不到 {}", r.agent))?
            .hash(&mut sum);
        None
    } else {
        let p = snapshot(core, r)?;
        if !empty_input(&r.agent, &p) {
            return Err(crate::language::text("No empty input detected. A draft or confirmation may be pending.", "未识别到空输入框，可能有草稿或正在等待确认").into());
        }
        p.hash(&mut sum);
        Some(p)
    };
    Ok((format!("{:x}", sum.finish()), snap))
}

#[tauri::command(async)]
pub fn review_delivery(app: State<'_, App>, target: Recipient) -> Result<String, String> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    Ok(prepare(core, &target)?.0)
}

// After bytes have left the process, a missing acknowledgement is not proof
// of failure. Make that distinction explicit, independent of translated text.
#[derive(Debug, Serialize)]
pub struct DeliveryError {
    pub(crate) message: String,
    pub(crate) uncertain: bool,
}

impl DeliveryError {
    fn uncertain(message: &str) -> Self {
        Self {
            message: message.into(),
            uncertain: true,
        }
    }
}

impl From<String> for DeliveryError {
    fn from(message: String) -> Self {
        Self {
            message,
            uncertain: false,
        }
    }
}

impl From<&str> for DeliveryError {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}

// Pipeline follow-ups only go to existing sessions. Persist the pending send
// after the idle check, before the first byte can leave the app. The caller
// holds the same lifecycle lock as a normal draft submission.
pub(crate) fn relay(
    core: &Core, id: &str, binding: &run::Run, text: String,
    before_send: impl FnOnce() -> Result<(), String>,
) -> Result<(), DeliveryError> {
    let r = Recipient {
        id: id.into(), agent: binding.agent.clone(), cwd: binding.cwd.clone(),
        sid: Some(binding.sid.clone().ok_or(crate::language::text("Waiting for original session ID", "正在等待原会话 ID"))?), fresh: false, text,
    };
    let (token, _) = prepare(core, &r)?;
    before_send()?;
    submit(core, &r, &token, run::PromptSource::Station, &[]).map(|_| ())
}

fn stage(core: &Core, r: &Recipient, pane: &str, ready: impl FnOnce() -> bool) -> Result<(), DeliveryError> {
    let tm = &core.tmux;
    let text = &r.text;
    let buffer = format!("vc-{}", uuid::Uuid::new_v4());
    let mut proc = tm
        .command()?
        .args(["load-buffer", "-b", &buffer, "-"])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let written = proc.stdin.take().ok_or(crate::language::text("Paste unavailable", "粘贴不可用"))?.write_all(text.as_bytes());
    if !proc.wait().map_err(|e| e.to_string())?.success() || written.is_err() {
        let _ = tm.run(&["delete-buffer", "-b", &buffer]);
        return Err(crate::language::text("Couldn’t prepare text", "准备文本失败").into());
    }
    if !ready() {
        let _ = tm.run(&["delete-buffer", "-b", &buffer]);
        return Err(crate::language::text("Terminal changed before paste. Nothing sent.", "粘贴前终端已变化，未发送").into());
    }
    let pasted = tm.run(&["paste-buffer", "-p", "-r", "-d", "-b", &buffer, "-t", pane]);
    if pasted.is_err() {
        let _ = tm.run(&["delete-buffer", "-b", &buffer]);
    }
    pasted
        .map(|_| ())
        .map_err(|_| DeliveryError::uncertain(crate::language::text("Paste result unknown. Check the original terminal.", "粘贴结果未知，请在原终端核对")))
}

pub(crate) fn submit(core: &Core, r: &Recipient, expected: &str, source: run::PromptSource, images: &[std::path::PathBuf]) -> Result<Receipt, DeliveryError> {
    let (token, pane) = prepare(core, r)?;
    if token != expected {
        return Err(crate::language::text("State changed after preview. Nothing sent.", "预览后状态有变化，未发送").into());
    }
    let name = format!("vc-{}", r.id);
    let Some(pane) = pane else {
        let item = poll::Item {
            id: r.id.clone(),
            cwd: r.cwd.clone(),
            agent: r.agent.clone(),
            sid: None,
            started_at: 0,
        };
        if source == run::PromptSource::Station && r.id.starts_with("fork-") {
            return Err(crate::language::text("Can’t send on-call tasks to a forked card", "不能向分叉卡片派发值班任务").into());
        }
        let launched = run::spawn(core, &item, false, false, Some(run::Prompt { text: &r.text, source, images }))
            .map_err(|e| DeliveryError::uncertain(&crate::tr_format!("{}. Check whether the session started.", "{}，请核对启动结果", e)))?;
        thread::sleep(Duration::from_millis(180));
        if !matches!(core.tmux.state(&name), Ok(PaneState::Live)) {
            return Err(DeliveryError::uncertain(crate::language::text("Process exited after launch. Outcome unknown. Check the original terminal.", "进程启动后已退出，结果未知，请核对原终端")));
        }
        return Ok(Receipt { sid: launched.sid, launched: true, started_at: Some(launched.started_at) });
    };
    submit_input(core, r, pane, || snapshot(core, r))
}

fn submit_input(core: &Core, r: &Recipient, pane: Pane, read: impl Fn() -> Result<Pane, String>) -> Result<Receipt, DeliveryError> {
    let tm = &core.tmux;
    stage(core, r, &pane.pane, || read().as_ref() == Ok(&pane))?;
    // Check the echo. If a TUI folded a large paste, or changed mode, the user
    // can inspect the input in the original pane. Never retry or hit Enter blindly.
    for _ in 0..8 {
        thread::sleep(Duration::from_millis(90));
        let Ok(current) = read() else { break };
        if current.identity != pane.identity || current.hook != pane.hook {
            break;
        }
        if !echo_matches(&r.agent, &current, &r.text) {
            continue;
        }
        let second = read().map_err(|_| DeliveryError::uncertain(crate::language::text("Pasted without pressing Enter. Check the original terminal.", "已粘贴未回车，请核对原终端")))?;
        if second != current {
            // A status row can disappear while the composer repaints.
            // Only observe again, never paste a second time.
            if second.identity == pane.identity && second.hook == pane.hook && r.agent == "claude" {
                continue;
            }
            break;
        }
        tm.run(&["send-keys", "-t", &pane.pane, "Enter"])
            .map_err(|_| DeliveryError::uncertain(crate::language::text("Enter result unknown. Check the original terminal.", "回车结果未知，请核对原终端")))?;
        return Ok(Receipt {
            sid: r.sid.clone(),
            launched: false,
            started_at: None,
        });
    }
    Err(DeliveryError::uncertain(crate::language::text("Pasted without pressing Enter. Check and submit in the original terminal.", "已粘贴未回车，请在原终端核对后提交")))
}

#[tauri::command(async)]
pub fn deliver_draft(app: State<'_, App>, target: Recipient, token: String) -> Result<Receipt, DeliveryError> {
    let core = app.core()?;
    if target.fresh && target.id.starts_with("fork-") {
        // Only a confirmed, still-current preview may materialize the
        // snapshot. submit rechecks it under the monitor after import.
        {
            let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
            if prepare(core, &target)?.0 != token {
                return Err(crate::language::text("State changed after preview. Nothing sent.", "预览后状态有变化，未发送").into());
            }
        }
        crate::fork::prepare(core, &target.id, &target.agent, &target.cwd)?;
    }
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    submit(core, &target, &token, run::PromptSource::Draft, &[])
}

/// A reply must still be tied to the displayed revision. Only the separate
/// creation command can launch a new, unbound card in the paired workspace.
#[tauri::command(async)]
pub fn pocket_reply(app: State<'_, App>, item: poll::Item, revision: String, text: String, upload: Option<String>) -> Result<Receipt, DeliveryError> {
    mobile_send(&app, item, Some(revision), text, upload)
}

#[tauri::command(async)]
pub fn pocket_create(app: State<'_, App>, item: poll::Item, text: String, upload: Option<String>) -> Result<Receipt, DeliveryError> {
    if item.sid.is_some() || item.started_at != 0 || item.id.len() != 33 || !item.id.starts_with('c')
        || !item.id[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(crate::language::text("Only a new standard session can be created", "只能创建新的普通会话").into());
    }
    mobile_send(&app, item, None, text, upload)
}

fn mobile_send(app: &App, item: poll::Item, revision: Option<String>, text: String, upload: Option<String>) -> Result<Receipt, DeliveryError> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    let mut files = upload.map(|handle| app.uploads.take(&handle)).transpose()?;
    if text.len() > 8192 || text.contains(['\r', '\t']) {
        return Err(crate::language::text("Message must fit within 8 KiB. Remove tabs.", "正文最多 8 KiB，请移除制表符").into());
    }
    let fresh = revision.is_none();
    if let Some(expected) = &revision {
        if crate::pocket::source(core, &item)?.1 != *expected {
            return Err(crate::language::text("New messages arrived. Check the latest conversation before sending.", "有新消息，请核对最新对话后再发送").into());
        }
    }
    let mut target = Recipient { id: item.id.clone(), agent: item.agent.clone(), cwd: item.cwd.clone(), sid: item.sid.clone(), fresh, text };
    // Validate the original text separately. Appending a path must not turn a
    // forbidden command prefix into a normal message.
    if !target.text.is_empty() { valid(&target)?; }
    let images = files.as_ref().map(|v| v.add_to(&mut target.text)).unwrap_or_default();
    let result = if let Some(proof) = app.pauses.take(&item.id, revision.as_deref())? {
        valid(&target)?;
        proof.send(core, &item, &target)
    } else {
        let (token, _) = prepare(core, &target)?;
        submit(core, &target, &token, run::PromptSource::Mobile, &images)
    };
    if !result.as_ref().is_err_and(|e| !e.uncertain) {
        if let Some(v) = &mut files { v.keep(); }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(text: &str) -> Pane {
        Pane {
            screen: format!("output\n{text}\n"),
            x: 2,
            y: 1,
            hidden_cursor: false,
            pane: "%1".into(),
            identity: "x".into(),
            hint: false,
            hook: None,
        }
    }
    #[test]
    fn grok_checks_the_whole_input_and_rejects_stale_or_ambiguous_controls() {
        let frame = |lines: &str, footer: &str| {
            let mut p = sample(&format!("  ╭───────╮\n{lines}\n  ╰── Grok ──╯\n\n{footer}"));
            p.x = 6;
            p.y = 1 + lines.lines().count();
            p
        };
        for ctrl in ["Ctrl+x:shortcuts", "Ctrl+.:shortcuts"] {
            let empty = "  │ ❯         │";
            let mut p = frame(empty, ctrl);
            assert!(empty_input("grok", &p));
            p.hidden_cursor = true;
            assert!(!empty_input("grok", &p));
            p.hidden_cursor = false;
            p.x += 1;
            assert!(!empty_input("grok", &p));
            for bad in ["Ctrl+c:cancel", "Enter:send", "Do you trust this folder?"] {
                assert!(!empty_input("grok", &frame(empty, &format!("{bad} │ {ctrl}"))));
            }
            let mut suggestion = frame("  │ ❯ ghost   │", &format!("Tab/→:accept suggestion │ {ctrl}"));
            assert!(!empty_input("grok", &suggestion));
            suggestion.hint = true;
            assert!(empty_input("grok", &suggestion));
            let draft = frame("  │ ❯ 好      │\n  │   next    │", &format!("Enter:send │ {ctrl}"));
            assert!(!empty_input("grok", &draft));
            assert!(echo_matches("grok", &draft, "好\nnext"));
            assert!(!echo_matches("grok", &draft, "好"));
            assert!(!echo_matches("grok", &draft, "好\nother"));
            assert!(!echo_matches("grok", &draft, "next"));
        }
    }

    #[test]
    fn ambiguous_or_busy_never_receives_text() {
        assert!(empty_input("codex", &sample("› ")));
        assert!(empty_input("claude", &sample("❯ ")));
        assert!(empty_input("droid", &sample("> ")));
        assert!(empty_input("pi", &sample("> ")));
        for s in [
            "› 1. Yes",
            "› existing draft",
            "› Implement the previous discussion",
            "› Ask Codex if this will work",
            "› \n  unsent second line",
            "› \nWould you like to run this?",
            "› \n是否允许执行？",
            "› \nesc to interrupt",
            "$",
            "",
        ] {
            assert!(!empty_input("codex", &sample(s)), "{s}");
        }
    }

    #[test]
    fn confirmation_copy_above_the_editor_is_not_a_live_dialog() {
        let framed = |answer: &str, input: &str| {
            let mut p = sample("");
            p.screen = format!("{answer}\n────────────\n{input}\n────────────\n? for shortcuts");
            p.y = answer.lines().count() + 1;
            p
        };
        for (agent, prompt) in [("codex", "› "), ("claude", "❯ "), ("pi", ""), ("droid", "> ")] {
            for text in ["The example text is Do you want to proceed?", "Do you want to proceed?",
                "按钮文案为「是否继续？」", "Would you like to run this command?"] {
                assert!(empty_input(agent, &framed(text, prompt)), "{agent} {text}");
                assert!(echo_matches(agent, &framed(text, &format!("{prompt}hello")), "hello"));
            }
            for control in ["Do you want to proceed?\n❯ 1. Yes", "enter select · esc back", "enter confirm · esc skip",
                "按回车确认 · Esc 取消", "esc to interrupt", "Allow command? (y/n)", "Enter to confirm"] {
                assert!(!empty_input(agent, &framed(control, prompt)), "{agent} {control}");
                assert!(!echo_matches(agent, &framed(control, &format!("{prompt}hello")), "hello"));
            }
        }
        // Unframed prompts must still fail closed when the line itself is a question.
        let mut p = sample("❯ ");
        p.screen = "Do you want to proceed?\n❯ ".into();
        assert!(!empty_input("droid", &p));
        p.screen = "The example text is Do you want to proceed?\n❯ ".into();
        assert!(empty_input("droid", &p));
        let mut grok = sample("");
        grok.screen = "Do you want to proceed?\n╭───────╮\n│ ❯     │\n╰── Grok ──╯\nCtrl+x:shortcuts".into();
        grok.y = 2;
        grok.x = 6;
        assert!(empty_input("grok", &grok));
        grok.screen.push_str(" │ Enter:approve");
        assert!(!empty_input("grok", &grok));
    }
    #[test]
    fn classic_claude_uses_only_the_complete_frame_above_the_parked_cursor() {
        let framed = |input: &str, footer: &str| {
            let border = "─".repeat(60);
            let mut p = sample("");
            p.screen = format!("answer\n{border}\n{input}\n{border}\n{footer}");
            p.y = p.screen.lines().count();
            p.screen.push_str(&"\n".repeat(24));
            p.x = 0;
            p.hidden_cursor = true;
            p
        };
        let footer = "  ? for shortcuts\n";
        let mut p = framed(">", footer);
        assert!(empty_input("claude", &p));
        assert!(empty_input("claude", &framed(">\u{a0}", footer)));
        let offline = "  ? for shortcuts       Failed to install Anthropic marketplace · Will retry on next startup\n";
        assert!(empty_input("claude", &framed(">", offline)));
        let echo = framed(">\u{a0}Vimber", "    Failed to install Anthropic marketplace · Will retry on next startup\n");
        assert!(echo_matches("claude", &echo, "Vimber"));
        assert!(!echo_matches("claude", &echo, "other"));
        assert!(!empty_input("claude", &framed(">draft", offline)));
        assert!(!empty_input("claude", &framed(">", "? for shortcuts  Press enter to confirm\n")));
        assert!(!empty_input("droid", &p));
        p.hidden_cursor = false;
        assert!(!empty_input("claude", &p));
        p.hidden_cursor = true;
        p.screen.push_str("continued input\n");
        assert!(!empty_input("claude", &p));
        for input in [">\u{a0}draft", ">\u{a0}\u{a0}", "> ", ">\n  second line", "> Try \"hint\"", "1. Yes"] {
            assert!(!empty_input("claude", &framed(input, footer)));
        }
        for menu in ["", "  enter to confirm\n", "  ? for shortcuts\nother\n"] {
            assert!(!empty_input("claude", &framed(">", menu)));
        }
        let p = framed(">\u{a0}Pocket claude", "");
        assert!(!empty_input("claude", &p));
        assert!(echo_matches("claude", &p, "Pocket claude"));
        assert!(!echo_matches("claude", &p, "Pocket"));
        let multi = framed(">\u{a0}hello\n  next", "  ctrl+g to edit in Vim\n");
        assert!(echo_matches("claude", &multi, "hello\nnext"));
        assert!(!echo_matches("claude", &multi, "hello"));
    }
    #[test]
    fn a_placeholder_requires_both_muted_styling_and_a_known_hint() {
        let text = "Implement {feature}";
        assert!(placeholder("codex", text));
        assert!(!placeholder("pi", text));
        assert!(dim_hint("› \x1b[2mImplement {feature}\x1b[0m", text));
        assert!(!dim_hint("› Implement {feature}", text));
        assert!(!dim_hint("\x1b[2m› \x1b[0mImplement {feature}", text));
        assert!(dim_hint(&format!("> \x1b[38;2;113;118;139m{DROID_STEER_HINT}\x1b[0m"), DROID_STEER_HINT));
        assert!(!dim_hint(&format!("> {DROID_STEER_HINT}"), DROID_STEER_HINT));
        assert!(!placeholder("droid", &format!("{DROID_STEER_HINT} later")));
        let mut p = sample("› Implement {feature}");
        assert!(!empty_input("codex", &p));
        p.hint = true;
        assert!(empty_input("codex", &p));
        assert!(!echo_matches("codex", &p, text));
    }
    #[test]
    fn echo_requires_every_line_and_stays_out_of_menus() {
        let mut p = sample("❯ 一段说明\n  继续验证");
        p.y = 2;
        assert!(echo_matches("claude", &p, "一段说明\n继续验证"));
        assert!(!echo_matches("claude", &p, "一段说明"));
        assert!(!echo_matches("claude", &p, "一段说明\n其他"));
        p.screen.push_str("Enter to confirm\n");
        assert!(!echo_matches("claude", &p, "一段说明\n继续验证"));
        assert!(!echo_matches("codex", &sample("› [Pasted 50 lines]"), "提问"));
    }
    #[test]
    fn terminal_only_agents_require_manual_delivery() {
        crate::language::set(Some("zh-CN"));
        for agent in ["kimi", "zcode", "dsh", "mimo", "devin"] {
            let recipient = Recipient {
                id: "c123".into(),
                agent: agent.into(),
                sid: None,
                cwd: "/tmp".into(),
                fresh: true,
                text: "a draft".into(),
            };
            assert!(valid(&recipient).unwrap_err().contains("手动发送"));
        }
    }

    #[test]
    fn text_does_not_double_as_commands_or_keys() {
        let mut r = Recipient {
            id: "c123".into(),
            agent: "pi".into(),
            sid: None,
            cwd: "/tmp".into(),
            fresh: true,
            text: "一个\n问题".into(),
        };
        assert!(valid(&r).is_ok());
        for s in ["", " /exit", "!pwd", "-x", "@test", "test\r", "a\u{1b}[201~", "ok\u{0}"] {
            r.text = s.to_string();
            assert!(valid(&r).is_err());
        }
        r.agent = "grok".into();
        for s in ["exit", "quit", ":q", " :q! ", ":wq"] {
            r.text = s.to_string();
            assert!(valid(&r).is_err());
        }
        r.text = "解释 :wq 的作用".into();
        assert!(valid(&r).is_ok());
    }
}
