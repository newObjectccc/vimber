//! Submit to a running CLI through its own steering editor. An unrecognized
//! editor is never a reason to fall back to Escape or submit twice.
use super::{
    changed, ends_at_cursor, inspect, interrupt_key, pocket, poll, prompt_line, running_editor,
    thread, tr, unsafe_ui, Core, DeliveryError, Duration, Pane, Recipient,
};
use unicode_width::UnicodeWidthStr;

fn supports(agent: &str, p: &Pane) -> bool {
    // Enter queues in Claude and Grok. Droid versions differ, so require
    // the exact steering affordance in the active (empty) editor.
    match agent {
        "codex" | "pi" => true,
        "droid" => {
            let rows = p.screen.lines().collect::<Vec<_>>();
            p.hint
                && prompt_line(agent, &rows, p.y)
                    .is_some_and(|s| s.trim() == super::super::DROID_STEER_HINT)
        }
        _ => false,
    }
}

// A CLI may wrap at a word boundary, glyph or explicit newline. A tmux
// capture omits trailing spaces. Consume all visible text in order, including
// indentation after hard line breaks. Never accept a folded-paste label,
// missing row, suffix of a longer draft or cursor in the middle of the input.
const MAX_ROWS: usize = 8;
fn fits(agent: &str, text: &str, cols: usize) -> bool {
    let Some(usable) = cols.checked_sub(6).filter(|n| *n > 0) else {
        return false;
    };
    let mut rows = 0;
    for line in text.split('\n') {
        if line.width() > usable && agent == "droid" {
            return false;
        }
        rows += line.width().max(1).div_ceil(usable);
    }
    // Both Codex and Pi collapse large pastes to an opaque counter.
    rows <= MAX_ROWS && text.chars().count() <= 960
}

fn echo(rows: &[&str], first: &str, indent: usize, mut text: &str) -> bool {
    for (n, line) in rows.iter().enumerate() {
        let visible = if n == 0 {
            first.trim_start()
        } else if line.is_empty() {
            ""
        } else {
            let Some((pad, rest)) = line.split_at_checked(indent) else {
                return false;
            };
            if !pad.bytes().all(|b| b == b' ') {
                return false;
            }
            rest
        };
        let Some(rest) = text.strip_prefix(visible) else {
            return false;
        };
        if n + 1 == rows.len() {
            return rest.is_empty();
        }
        let end = rest.trim_start_matches(' ');
        if visible.is_empty() && !end.starts_with('\n') {
            return false;
        }
        text = end.strip_prefix('\n').unwrap_or(end);
        if text.is_empty() {
            return false;
        }
    }
    false
}

// Ignore changes to the streaming transcript, spinner and clock. Recheck
// the live prompt and the exact editor contents before pressing Enter.
fn matches_input(agent: &str, before: &Pane, p: &Pane, text: &str) -> bool {
    if p.identity != before.identity
        || p.pane != before.pane
        || p.hook != before.hook
        || p.hint
        || !supports(agent, before)
    {
        return false;
    }
    let rows: Vec<_> = p.screen.lines().collect();
    if p.y >= rows.len() || !ends_at_cursor(&rows, p.y) || p.x != rows[p.y].width() {
        return false;
    }
    let below = rows[p.y + 1..].join("\n").to_lowercase();
    if unsafe_ui(&below) || below.contains("enter to queue") || below.contains("enter:queue") {
        return false;
    }
    if agent == "codex" && !below.contains("tab to queue") {
        return false;
    }
    (p.y.saturating_sub(MAX_ROWS - 1).max(1)..=p.y).any(|first| {
        let Some(line) = prompt_line(agent, &rows, first) else {
            return false;
        };
        running_editor(agent, p, &rows, first)
            && !unsafe_ui(
                &rows[first.saturating_sub(12)..first]
                    .join("\n")
                    .to_lowercase(),
            )
            && echo(&rows[first..=p.y], line, before.x, text)
    })
}

pub(super) fn send(
    core: &Core,
    item: &poll::Item,
    r: &Recipient,
    turn: &str,
) -> Result<bool, DeliveryError> {
    let p = inspect(core, r)?;
    if interrupt_key(&r.agent, &p) != Some("Escape") {
        return Err(changed().into());
    }
    let width = || {
        core.tmux
            .run(&["display-message", "-p", "-t", &p.pane, "#{pane_width}"])?
            .trim()
            .parse::<usize>()
            .map_err(|_| changed().to_owned())
    };
    let cols = width()?;
    if !fits(&r.agent, &r.text, cols) {
        return Err(tr(
            "Too long to verify in the live editor. Split this message and try again.",
            "内容过长，无法在当前输入框核对。请拆分后再发。",
        )
        .into());
    }
    if !supports(&r.agent, &p) {
        return Ok(false);
    }
    super::super::stage(core, r, &p.pane, || {
        pocket::current_turn(core, item, turn).is_ok()
            && width() == Ok(cols)
            && inspect(core, r).is_ok_and(|v| {
                v.identity == p.identity
                    && v.pane == p.pane
                    && v.hook == p.hook
                    && v.x == p.x
                    && supports(&r.agent, &v)
                    && interrupt_key(&r.agent, &v) == Some("Escape")
            })
    })?;
    let uncertain = || {
        DeliveryError::uncertain(tr(
            "Couldn’t confirm the live input. Check the original terminal before sending again.",
            "未能确认追加结果，请先核对原终端，避免重复发送。",
        ))
    };
    for _ in 0..8 {
        thread::sleep(Duration::from_millis(75));
        let view = inspect(core, r).map_err(|_| uncertain())?;
        if view.identity != p.identity || view.hook != p.hook {
            break;
        }
        if !matches_input(&r.agent, &p, &view, &r.text) {
            continue;
        }
        pocket::current_turn(core, item, turn).map_err(|_| uncertain())?;
        let check = inspect(core, r).map_err(|_| uncertain())?;
        if !matches_input(&r.agent, &p, &check, &r.text) {
            break;
        }
        core.tmux
            .run(&["send-keys", "-t", &p.pane, "Enter"])
            .map_err(|_| uncertain())?;
        return Ok(true);
    }
    Err(uncertain())
}

#[cfg(test)]
mod tests;
