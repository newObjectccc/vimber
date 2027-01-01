//! Strict adapters for the verified interactive CLIs. The display alone
//! cannot authorize an answer. These checks must agree with log::request.
use super::{
    log::{Request, Target},
    *,
};
use unicode_width::UnicodeWidthStr;

const QUEUE: &str = "Queued follow-up inputs";

fn compact(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn queue(screen: &str) -> Option<&str> {
    let (above, body) = screen.rsplit_once(QUEUE)?;
    matches!(above.lines().next_back()?.trim(), "" | "•").then_some(body.trim())
}

pub(super) fn position(screen: &str) -> Option<usize> {
    let (n, total) = queue(screen)?.lines().next()?.split_once(" of ")?;
    let index = n.parse::<usize>().ok()?;
    (index <= total.parse::<usize>().ok()?).then_some(index.checked_sub(1)?)
}

fn collapsed(p: &Pane, count: usize) -> bool {
    if p.hidden_cursor || !p.hint || p.x != 2 {
        return false;
    }
    let Some(body) = queue(&p.screen) else {
        return false;
    };
    let mut lines = body.lines().map(str::trim).filter(|s| !s.is_empty());
    let label = lines.next().unwrap_or_default();
    let (label, timer) = label.split_once(" · ").unwrap_or((label, ""));
    if !timer.is_empty()
        && !timer
            .strip_suffix('s')
            .is_some_and(|s| s.parse::<u8>().is_ok())
    {
        return false;
    }
    label == format!("? {count} question{}", if count == 1 { "" } else { "s" })
        && matches!(lines.next(), Some("⇧← to answer" | "shift+left to answer"))
        && lines.next().is_some_and(|line| line.starts_with("───"))
        && lines.next() == p.screen.lines().nth(p.y).map(str::trim)
        && lines.next().is_some_and(|line| line.starts_with("───"))
}

fn grok(p: &Pane, q: &Question) -> bool {
    if !p.hidden_cursor {
        return false;
    }
    let Some((_, body)) = p.screen.rsplit_once("◆ Waiting for answers:") else {
        return false;
    };
    let Some((_, panel)) = body.split_once('\n') else {
        return false;
    };
    let mut expected = q.title.clone();
    for (i, c) in q.choices.iter().enumerate() {
        expected.push_str(&format!(" {} (○) {} {}", i + 1, c.label, c.description));
    }
    expected.push_str(" z (○) Type your answer here ↑/↓ navigate · y copy Enter:submit Tab:next answer │ Esc:scrollback │ Shift+x:dismiss");
    let panel = panel
        .lines()
        .map(|s| s.trim().strip_prefix('┃').unwrap_or(s))
        .collect::<Vec<_>>()
        .join(" ");
    compact(&panel) == compact(&expected)
}

// Match the entire live question editor, including every choice and footer.
// A pasted transcript, another menu below it, or an existing Mac draft fails.
fn editor(p: &Pane, req: &Request, page: usize, text: Option<&str>) -> Option<usize> {
    let q = req.form.questions.get(page)?;
    let total = req.form.remaining;
    let mut expected = String::new();
    let asynchronous = matches!(req.target, Target::Async { .. });
    let body = if asynchronous {
        if total > 1 {
            let n = position(&p.screen)?;
            expected.push_str(&format!("{} of {} ", n + 1, total));
        }
        queue(&p.screen)?
    } else {
        let heading = format!(
            "Question {}/{} ({} unanswered)",
            page + 1,
            total,
            total - page
        );
        p.screen.rsplit_once(&heading)?.1
    };
    expected.push_str(&q.title);
    let selected = if q.choices.is_empty() {
        0
    } else {
        let mut marks = body.lines().filter_map(|line| {
            line.trim()
                .strip_prefix("› ")?
                .split_once(". ")?
                .0
                .parse::<usize>()
                .ok()
        });
        let index = marks.next()?.checked_sub(1)?;
        if index > q.choices.len() || marks.next().is_some() {
            return None;
        }
        index
    };
    let last = q.choices.len();
    for (i, c) in q.choices.iter().enumerate() {
        expected.push_str(&format!(
            " {}{}. {} {}",
            if i == selected { "› " } else { "" },
            i + 1,
            c.label,
            c.description
        ));
    }
    if asynchronous {
        if last == 0 {
            expected.push_str(&format!(" {}", text.unwrap_or("Type your answer")));
        } else {
            expected.push_str(&format!(
                " {}{}. {}",
                if selected == last { "› " } else { "" },
                last + 1,
                text.unwrap_or("Other")
            ));
        }
        let n = position(&p.screen).unwrap_or(0);
        expected.push_str(" enter submit ⌃] skip ⇧→ ");
        expected.push_str(if n == 0 {
            "main prompt"
        } else {
            "prev question"
        });
        if n + 1 < total {
            expected.push_str(" ⇧← next question");
        }
        if p.hidden_cursor == (selected == last) {
            return None;
        }
    } else {
        expected.push_str(&format!(
            " {}{}. None of the above Optionally, add details in notes (tab)",
            if selected == last { "› " } else { "" },
            last + 1
        ));
        let submit = if total > 1 && page + 1 == total {
            "all"
        } else {
            "answer"
        };
        if !p.hidden_cursor {
            if selected != last {
                return None;
            }
            expected.push_str(&format!(
                " › {} tab or esc to clear notes | enter to submit {submit}",
                text.unwrap_or("Add notes")
            ));
        } else {
            expected.push_str(&format!(" tab to add notes | enter to submit {submit} |"));
            if total > 1 {
                expected.push_str(" ←/→ to navigate questions |");
            }
            expected.push_str(" esc to interrupt");
        }
    }
    let content = body
        .lines()
        .filter(|line| p.hidden_cursor || !line.trim().starts_with("───"))
        .collect::<Vec<_>>()
        .join(" ");
    if compact(&content) != compact(&expected) {
        return None;
    }
    if !p.hidden_cursor {
        let row = p.screen.lines().nth(p.y)?;
        let x = if asynchronous {
            if last == 0 {
                2
            } else {
                7
            }
        } else {
            4
        };
        if let Some(value) = text {
            if value.is_empty()
                || p.x != row.width()
                || !value.ends_with(
                    row.trim()
                        .trim_start_matches("› ")
                        .trim_start_matches(&format!("{}. ", last + 1)[..]),
                )
            {
                return None;
            }
        } else if p.x != x {
            return None;
        }
    }
    Some(selected)
}

pub(super) fn matches(p: &Pane, req: &Request) -> bool {
    match req.target {
        Target::Grok => grok(p, &req.form.questions[0]),
        Target::Sync(_) => p.hidden_cursor && editor(p, req, 0, None).is_some(),
        Target::Async { .. } => {
            collapsed(p, req.form.remaining) || editor(p, req, 0, None).is_some()
        }
    }
}

fn key(core: &Core, p: &Pane, key: &str, repeat: usize) -> Result<(), DeliveryError> {
    // Keys are constants chosen below, never supplied by a paired device.
    core.tmux
        .run(&["send-keys", "-t", &p.pane, "-N", &repeat.to_string(), key])
        .map_err(|_| uncertain())?;
    thread::sleep(Duration::from_millis(95));
    Ok(())
}

fn check(
    core: &Core,
    item: &Item,
    req: &Request,
    page: usize,
    text: Option<&str>,
) -> Result<(Pane, usize), DeliveryError> {
    let p = read(core, item)?;
    let selected = editor(&p, req, page, text).ok_or(changed())?;
    if log::request(core, item, &p).is_none_or(|r| r.form.token != req.form.token) {
        return Err(changed().into());
    }
    Ok((p, selected))
}

fn paste(
    core: &Core,
    item: &Item,
    req: &Request,
    page: usize,
    desired: usize,
    value: &str,
) -> Result<(), DeliveryError> {
    let r = recipient(item, value.into());
    super::super::valid(&r)?;
    let (p, idx) = check(core, item, req, page, None)?;
    if idx != desired || p.hidden_cursor {
        return Err(changed().into());
    }
    stage(core, &r, &p.pane, || {
        check(core, item, req, page, None).is_ok_and(|(now, i)| {
            i == desired && !now.hidden_cursor && now.x == p.x && now.y == p.y
        })
    })?;
    thread::sleep(Duration::from_millis(165));
    Ok(())
}

pub(super) fn send(
    core: &Core,
    item: &Item,
    p: Pane,
    req: &Request,
    answers: &[Answer],
    values: &[String],
) -> Result<(), DeliveryError> {
    if matches!(req.target, Target::Grok) {
        let (now, request) = current(core, item)?;
        if request.form.token != req.form.token {
            return Err(changed().into());
        }
        // A digit submits immediately in Grok. Never follow it with Enter.
        key(core, &now, &(answers[0].picks[0] + 1).to_string(), 1)?;
        return req.confirm(core, item, values);
    }
    for a in answers.iter().filter(|a| !a.text.is_empty()) {
        super::super::valid(&recipient(item, a.text.clone()))?;
    }
    if matches!(req.target, Target::Async { .. }) && collapsed(&p, req.form.remaining) {
        key(core, &p, "S-Left", 1)?;
    }
    for (page, a) in answers.iter().enumerate() {
        let (p, idx) = check(core, item, req, page, None)?;
        let desired = a
            .picks
            .first()
            .copied()
            .unwrap_or(req.form.questions[page].choices.len());
        if idx != desired {
            key(
                core,
                &p,
                if idx < desired { "Down" } else { "Up" },
                idx.abs_diff(desired),
            )?;
        }
        let text = (!a.text.is_empty()).then_some(a.text.as_str());
        if let Some(value) = text {
            if matches!(req.target, Target::Sync(_)) {
                let (p, idx) = check(core, item, req, page, None)?;
                if idx != desired || !p.hidden_cursor {
                    return Err(changed().into());
                }
                key(core, &p, "Tab", 1)?;
            }
            paste(core, item, req, page, desired, value)?;
        }
        let (ready, idx) = check(core, item, req, page, text).map_err(|_| {
            if text.is_some() {
                uncertain()
            } else {
                changed().into()
            }
        })?;
        if idx != desired || ready.hidden_cursor == text.is_some() {
            return Err(changed().into());
        }
        key(core, &ready, "Enter", 1)?;
    }
    req.confirm(core, item, values)
}
