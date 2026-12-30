//! A Pocket operation identifies a user turn, never a key or signal.
//! Steering never sends an interrupt. Stopping never kills the CLI or pane.
use super::{
    dialog, echo_matches, editor_rows, empty_input, ends_at_cursor, observe, prompt_line,
    submit_input, valid, DeliveryError, Pane, Receipt, Recipient,
};
use crate::{history, language::text as tr, pocket, poll, App, Core};
use serde::Deserialize;
use std::{
    collections::HashMap,
    path::Path,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::State;

mod steer;

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Intent {
    Queue,
    Pause,
    Now,
    Steer,
}

fn changed() -> &'static str {
    tr(
        "Can’t verify the active turn. Check the terminal on your Mac.",
        "无法核对当前轮次，请检查 Mac 上的终端。",
    )
}

fn event(core: &Core, r: &Recipient, key: &str, identity: &str) -> Result<Option<String>, String> {
    let sid = r.sid.as_deref().ok_or(changed())?;
    let cwd = Path::new(&r.cwd);
    let (name, at) = match r.agent.as_str() {
        "codex" => {
            let path =
                history::locate(&history::root("codex").ok_or(changed())?, "codex", sid, cwd)?;
            let mut log = crate::session_log::Log::default();
            let state = log.read_codex(&path).ok_or(changed())?;
            (state.event.clone(), state.event_at)
        }
        "grok" => {
            let pid = identity
                .split('|')
                .nth(1)
                .and_then(|v| v.parse().ok())
                .ok_or(changed())?;
            crate::grok::live_event(pid, sid, cwd)?
        }
        "pi" | "claude" | "droid" => {
            let mut snap = poll::Snapshot::default();
            if poll::hook_state(&core.status_dir(), key, &mut snap).as_deref() != Some(sid) {
                return Err(changed().into());
            }
            (snap.event, snap.event_at)
        }
        _ => return Err(changed().into()),
    };
    Ok(Some(format!("{}:{at}", name.ok_or(changed())?)))
}

fn inspect(core: &Core, r: &Recipient) -> Result<Pane, String> {
    observe(core, r, |key, identity| event(core, r, key, identity))
}

fn kind(p: &Pane) -> &str {
    p.hook
        .as_deref()
        .and_then(|s| s.split_once(':'))
        .map_or("", |v| v.0)
}

fn footer(p: &Pane) -> String {
    p.screen
        .lines()
        .skip(p.y.saturating_sub(12))
        .collect::<Vec<_>>()
        .join("\n")
        .to_lowercase()
}

fn unsafe_ui(tail: &str) -> bool {
    dialog(tail)
        || tail.lines().any(|s| {
            let Some((count, label)) = s
                .trim()
                .strip_prefix('?')
                .and_then(|s| s.trim().split_once(' '))
            else {
                return false;
            };
            count.parse::<u16>().is_ok() && matches!(label.trim(), "question" | "questions")
        })
        || [
            "enter:confirm",
            "enter:allow",
            "enter:approve",
            "tab:next option",
            "enter:submit",
            "enter submit",
            "waiting for answers",
            "tab:next answer",
            "shift+x:dismiss",
            "enter to select",
            "hooks need review",
            "esc to cancel",
            "enter:send now",
            "ctrl+s to send now",
            "to edit queued",
            "to edit all queued",
            "steering:",
            "follow-up:",
            "messages to be submitted",
            "queued messages",
            "queued follow-up inputs",
            "⇧← to answer",
            "shift+left to answer",
            "sign in with",
        ]
        .iter()
        .any(|s| tail.contains(s))
}

// Match the current editor and the agent’s actual interrupt affordance as
// well as the session event. Never use Ctrl+C for a shell, dialog or idle TUI.
fn interrupt_key(agent: &str, p: &Pane) -> Option<&'static str> {
    let rows = editor_rows(agent, p);
    let y = p.y;
    if y == 0 || y >= rows.len() || y + 12 < rows.len() || unsafe_ui(&footer(p)) {
        return None;
    }
    let below = rows[y + 1..].join("\n").to_lowercase();
    let above = rows[y.saturating_sub(8)..y].join("\n").to_lowercase();
    if agent == "grok" {
        let line = rows[y].trim();
        return (kind(p) == "task_started"
            && !p.hidden_cursor
            && p.x == 6
            && rows[y - 1].trim().starts_with("╭─")
            && rows.get(y + 1)?.trim().starts_with("╰─")
            && line
                .strip_prefix("│ ❯ ")?
                .strip_suffix('│')?
                .trim()
                .is_empty()
            && above.contains("[stop]")
            && below.contains("ctrl+c:cancel")
            && !below.contains("enter:")
            && below.contains(":shortcuts"))
        .then_some("C-c");
    }
    let input = prompt_line(agent, &rows, y)?.trim();
    if p.x > 5 || !(input.is_empty() || p.hint) || !ends_at_cursor(&rows, y) {
        return None;
    }
    running_editor(agent, p, &rows, y).then_some("Escape")
}

fn running_editor(agent: &str, p: &Pane, rows: &[&str], y: usize) -> bool {
    let above = rows[y.saturating_sub(8)..y].join("\n").to_lowercase();
    match agent {
        "codex" => kind(p) == "task_started" && above.contains("esc to interrupt"),
        "pi" => {
            kind(p) == "Working" && rows[y - 1].contains("Working") && rows[y - 1].contains("──")
        }
        "claude" | "droid"
            if matches!(
                kind(p),
                "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "Working"
            ) =>
        {
            if agent == "claude" {
                rows[y + 1..]
                    .join("\n")
                    .to_lowercase()
                    .contains("esc to interrupt")
            } else {
                above.contains("esc to stop") || above.contains("esc to interrupt")
            }
        }
        _ => false,
    }
}

// Claude and Grok can leave their last working event in place, and can
// restore the just-canceled prompt. A one-use in-memory receipt permits a
// follow-up only in this exact stopped pane and revision. Never trust an
// idle-looking screen on its own or use this path for ordinary delivery.
pub(super) struct Pause {
    at: Instant,
    identity: String,
    hook: Option<String>,
    revision: String,
    restored: Option<String>,
}

#[derive(Default)]
pub(crate) struct Pauses(Mutex<HashMap<String, Pause>>);

impl Pauses {
    pub(super) fn take(&self, id: &str, revision: Option<&str>) -> Result<Option<Pause>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|_| changed())?
            .remove(id)
            .filter(|p| {
                revision == Some(&p.revision) && p.at.elapsed() < Duration::from_secs(6 * 3600)
            }))
    }
}

fn stopped(agent: &str, p: &Pane, before: &Pane) -> bool {
    if p.identity != before.identity || unsafe_ui(&footer(p)) || footer(p).contains("ctrl+c:cancel")
    {
        return false;
    }
    match agent {
        "codex" => kind(p) == "turn_aborted",
        "pi" => kind(p) == "Interrupted",
        "grok" => kind(p) == "turn_aborted" || p.hook == before.hook,
        "claude" | "droid" => matches!(kind(p), "Stop" | "Interrupted") || p.hook == before.hook,
        _ => false,
    }
}

fn restored(agent: &str, p: &Pane, prompt: &str) -> bool {
    // Only an exact, single visible line can be removed with Ctrl+U. No
    // cursor in the middle of a draft, continuation, placeholder or wrap.
    let start = match agent {
        "grok" => 6,
        "claude" => 2,
        _ => return false,
    };
    if prompt.is_empty() || prompt.contains(['\r', '\n', '\t']) || prompt.trim() != prompt || p.hint
    {
        return false;
    }
    let lines: Vec<_> = p.screen.lines().collect();
    let Some(line) = lines.get(p.y) else {
        return false;
    };
    let exact = if agent == "grok" {
        line.trim()
            .strip_prefix("│ ❯ ")
            .and_then(|s| s.strip_suffix('│'))
            .map(str::trim_end)
            == Some(prompt)
    } else {
        line.trim_start()
            .strip_prefix('❯')
            .and_then(|s| s.strip_prefix([' ', '\u{a0}']))
            == Some(prompt)
    };
    exact
        && p.x == start + unicode_width::UnicodeWidthStr::width(prompt)
        && echo_matches(agent, p, prompt)
}

impl Pause {
    pub(super) fn send(
        &self,
        core: &Core,
        item: &poll::Item,
        r: &Recipient,
    ) -> Result<Receipt, DeliveryError> {
        let read = || -> Result<Pane, String> {
            let p = inspect(core, r)?;
            if p.identity != self.identity
                || p.hook != self.hook
                || pocket::source(core, item)?.1 != self.revision
                || footer(&p).contains("ctrl+c:cancel")
            {
                return Err(changed().into());
            }
            Ok(p)
        };
        let mut p = read()?;
        if let Some(prompt) = &self.restored {
            if !empty_input(&r.agent, &p) {
                if !restored(&r.agent, &p, prompt) || read()? != p {
                    return Err(changed().into());
                }
                core.tmux
                    .run(&["send-keys", "-t", &p.pane, "C-u"])
                    .map_err(|_| DeliveryError::uncertain(changed()))?;
                thread::sleep(Duration::from_millis(180));
                p = read()?;
            }
        }
        if !empty_input(&r.agent, &p) || unsafe_ui(&footer(&p)) {
            return Err(changed().into());
        }
        submit_input(core, r, p, read)
    }
}

#[tauri::command(async)]
pub fn pocket_turn(
    app: State<'_, App>,
    item: poll::Item,
    turn: String,
    intent: Intent,
    text: String,
    upload: Option<String>,
) -> Result<Option<String>, DeliveryError> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    let r = Recipient {
        id: item.id.clone(),
        agent: item.agent.clone(),
        cwd: item.cwd.clone(),
        sid: item.sid.clone(),
        fresh: false,
        text,
    };
    if intent == Intent::Pause {
        if upload.is_some() || !r.text.is_empty() {
            return Err(changed().into());
        }
    } else {
        if r.text.len() > 8192 || r.text.contains(['\r', '\t']) {
            return Err(tr(
                "Message must fit within 8 KiB. Remove tabs.",
                "正文最多 8 KiB，请移除制表符",
            )
            .into());
        }
        if upload.is_none() || !r.text.is_empty() {
            valid(&r)?;
        }
    }
    let (revision, prompt) = pocket::current_turn(core, &item, &turn)?;
    if intent == Intent::Steer {
        // No key has been sent when this returns None. A separate, confirmed
        // Now request is required to interrupt, even on an unsupported TUI.
        let mut r = r;
        let mut files = upload.map(|id| app.uploads.take(&id)).transpose()?;
        if let Some(batch) = &files {
            batch.add_to(&mut r.text);
            valid(&r)?;
        }
        let result = steer::send(core, &item, &r, &turn);
        if matches!(&result, Ok(true)) || result.as_ref().is_err_and(|e| e.uncertain) {
            if let Some(batch) = &mut files {
                batch.keep();
            }
        }
        return result.map(|submitted| submitted.then_some(revision));
    }
    if let Some(handle) = upload {
        app.uploads.hold(&handle)?;
    }
    if intent == Intent::Queue {
        return Ok(None);
    }

    let first = inspect(core, &r)?;
    let key = interrupt_key(&r.agent, &first).ok_or(changed())?;
    pocket::current_turn(core, &item, &turn)?;
    let before = inspect(core, &r)?;
    if first.identity != before.identity
        || first.hook != before.hook
        || interrupt_key(&r.agent, &before) != Some(key)
    {
        return Err(changed().into());
    }
    let unknown = || {
        DeliveryError::uncertain(tr(
            "Stop not confirmed. Check the session before trying again.",
            "尚未确认停止，请先检查会话再重试。",
        ))
    };
    core.tmux
        .run(&["send-keys", "-t", &before.pane, key])
        .map_err(|_| unknown())?;
    let mut last = None;
    for _ in 0..12 {
        thread::sleep(Duration::from_millis(140));
        let p = inspect(core, &r).map_err(|_| unknown())?;
        if !stopped(&r.agent, &p, &before) {
            last = None;
            continue;
        }
        let restored = prompt.as_deref().filter(|s| restored(&r.agent, &p, s));
        if restored.is_none() && !empty_input(&r.agent, &p) {
            last = None;
            continue;
        }
        if last.as_ref() != Some(&p) {
            last = Some(p);
            continue;
        }
        let (revision, _) = pocket::current_turn(core, &item, &turn).map_err(|_| unknown())?;
        let mut pauses = app.pauses.0.lock().map_err(|_| unknown())?;
        pauses.retain(|_, v| v.at.elapsed() < Duration::from_secs(6 * 3600));
        pauses.insert(
            item.id,
            Pause {
                identity: p.identity,
                hook: p.hook,
                at: Instant::now(),
                restored: restored.map(str::to_owned),
                revision: revision.clone(),
            },
        );
        return Ok(Some(revision));
    }
    Err(unknown())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pane(event: &str, screen: &str, x: usize) -> Pane {
        Pane {
            identity: "stable".into(),
            pane: "%2".into(),
            x,
            y: 2,
            hidden_cursor: false,
            hint: false,
            hook: Some(format!("{event}:100")),
            screen: screen.into(),
        }
    }

    #[test]
    fn only_recognized_busy_editors_get_an_interrupt_key() {
        for (agent, event, screen, x, key) in [
            (
                "codex",
                "task_started",
                "• Working (3s • esc to interrupt)\n──\n›\n──\n",
                2,
                "Escape",
            ),
            (
                "claude",
                "UserPromptSubmit",
                "…\n──\n❯\n──\nesc to interrupt",
                2,
                "Escape",
            ),
            ("pi", "Working", "…\n── ⠸ Working ──\n\n──\n", 0, "Escape"),
            (
                "droid",
                "PreToolUse",
                "⠸ Streaming... (Press ESC to stop)\n\n❯\n\n",
                2,
                "Escape",
            ),
            (
                "grok",
                "task_started",
                "⠸ Waiting [stop]\n╭──────╮\n│ ❯     │\n╰──────╯\nCtrl+c:cancel │ Ctrl+.:shortcuts",
                6,
                "C-c",
            ),
        ] {
            let good = pane(event, screen, x);
            assert_eq!(interrupt_key(agent, &good), Some(key), "{agent}");
            assert_eq!(interrupt_key("custom", &good), None);
            assert_eq!(interrupt_key(agent, &pane("Stop", screen, x)), None);
            assert_eq!(
                interrupt_key(agent, &pane("PermissionRequest", screen, x)),
                None
            );
            assert_eq!(interrupt_key(agent, &pane(event, screen, 8)), None);
            for extra in [
                "Enter:confirm",
                "Enter:approve",
                "Waiting for answers",
                "1. Yes",
                "需要批准",
                "esc to cancel",
                "Queued messages",
                "Queued follow-up inputs",
                "⇧← to answer",
                "? 1 question",
                "? 4 questions",
                "enter submit  ⌃] skip",
                "Steering: original",
                "Tab:next option",
            ] {
                let bad = pane(event, &format!("{screen}\n{extra}"), x);
                assert_eq!(interrupt_key(agent, &bad), None, "{agent} {extra}");
            }
            let mut rows = screen.lines().map(str::to_string).collect::<Vec<_>>();
            rows[2].push_str("unfinished draft");
            assert_eq!(
                interrupt_key(agent, &pane(event, &rows.join("\n"), x)),
                None
            );
        }
    }

    #[test]
    fn first_codex_turn_can_stop_and_take_a_manual_follow_up_in_a_tall_pane() {
        let blanks = "\n".repeat(32);
        let mut p = pane(
            "turn_aborted",
            &format!("aborted\n──\n›\n──\n? for shortcuts{blanks}"),
            2,
        );
        assert!(empty_input("codex", &p));
        p.screen = p.screen.replace('›', "› continue");
        assert!(echo_matches("codex", &p, "continue"));
        p.screen += "permission required";
        assert!(!echo_matches("codex", &p, "continue"));
    }

    #[test]
    fn restored_prompt_requires_a_complete_exact_single_line_and_end_cursor() {
        let mut p = pane("UserPromptSubmit", "chat\n──\n❯\u{a0}你好\n──\n", 6);
        assert!(restored("claude", &p, "你好"));
        for mismatch in ["你好 ", "你", "你好\n", "你好\nextra", "other"] {
            assert!(!restored("claude", &p, mismatch));
        }
        assert!(!restored("codex", &p, "你好"));
        p.x = 2;
        assert!(!restored("claude", &p, "你好"));
        p.x = 6;
        p.hint = true;
        assert!(!restored("claude", &p, "你好"));
        let g = pane(
            "task_started",
            "chat\n╭──────╮\n│ ❯ hi  │\n╰──────╯\nEnter:send │ Ctrl+.:shortcuts",
            8,
        );
        assert!(restored("grok", &g, "hi"));
        assert!(!restored("grok", &g, "no"));
    }

    #[test]
    fn stopping_requires_a_consistent_event_and_identity() {
        let before = pane("task_started", "active", 2);
        assert!(!stopped("codex", &before, &before));
        assert!(!stopped(
            "codex",
            &pane("task_complete", "done", 2),
            &before
        ));
        let mut after = pane("turn_aborted", "stopped", 2);
        assert!(stopped("codex", &after, &before));
        after.identity = "replaced".into();
        assert!(!stopped("codex", &after, &before));
        assert!(!stopped(
            "grok",
            &pane("task_started", "Ctrl+c:cancel", 6),
            &before
        ));
        assert!(!stopped("pi", &pane("Working", "Working", 0), &before));
        assert!(!stopped(
            "droid",
            &pane("PermissionRequest", "approval", 2),
            &before
        ));
    }
}
