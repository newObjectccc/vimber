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

// A visual line break can replace a space, or split a CJK word. Preserve
// every character and every word boundary within each displayed line.
fn same_panel(body: &str, expected: &str) -> bool {
    let expected = compact(expected);
    let mut rest = expected.as_str();
    for line in body.lines() {
        let Some(tail) = rest.trim_start().strip_prefix(&compact(line)) else {
            return false;
        };
        rest = tail;
    }
    rest.is_empty()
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
    // With known terminal colors Codex paints the prompt background and
    // leaves blank padding. With unknown colors it draws horizontal rules.
    // Accept only a matched frame around the actual empty prompt row.
    let rows: Vec<_> = p.screen.lines().map(str::trim).collect();
    if p.y == 0 || p.y + 1 >= rows.len() || !rows[p.y].starts_with('›') {
        return false;
    }
    let (top, bottom) = (rows[p.y - 1], rows[p.y + 1]);
    if top != bottom
        || !(top.is_empty() || top.starts_with("───") && top.trim_matches('─').is_empty())
    {
        return false;
    }
    let above = rows[..p.y - 1].join("\n");
    let Some(body) = queue(&above) else {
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
        && lines.next().is_none()
}

// Numeric shortcuts advance a single-choice page immediately. Multi-select
// stays on the same page and requires Enter. Verify every intermediate state.
fn grok(p: &Pane, req: &Request, page: usize, picks: &[usize], text: Option<&str>) -> bool {
    if p.hidden_cursor == text.is_some() {
        return false;
    }
    let Some((_, body)) = p.screen.rsplit_once("◆ Waiting for answers:") else {
        return false;
    };
    let Some((_, panel)) = body.split_once('\n') else {
        return false;
    };
    let q = &req.form.questions[page];
    let total = req.form.questions.len();
    let mut expected = q.title.clone();
    let empty = if q.multi { "[ ]" } else { "(○)" };
    for (i, c) in q.choices.iter().enumerate() {
        let mark = if picks.contains(&i) { "[x]" } else { empty };
        expected.push_str(&format!(" {} {mark} {} {}", i + 1, c.label, c.description));
    }
    if let Some(value) = text {
        let mark = if q.multi { "[x]" } else { "(●)" };
        expected.push_str(&format!(" z {mark} ❯ {value}"));
        let Some(row) = p.screen.lines().nth(p.y) else {
            return false;
        };
        if p.x != 13 + value.width() || !row.trim_end().ends_with(format!("❯ {value}").trim_end())
        {
            return false;
        }
    } else {
        expected.push_str(&format!(" z {empty} Type your answer here"));
    }
    if total > 1 {
        expected.push_str(&format!(
            " [{}/{}] ↑/↓ navigate · ←/→ question · y copy",
            page + 1,
            total
        ));
    } else {
        expected.push_str(" ↑/↓ navigate · y copy");
    }
    if text.is_some() {
        expected.push_str(" Enter:edit Enter:submit │ Esc:back");
    } else {
        let action = if page + 1 == total {
            "submit"
        } else if picks.is_empty() {
            "select"
        } else {
            "next"
        };
        let escape = if picks.is_empty() {
            "scrollback"
        } else {
            "unselect"
        };
        expected.push_str(&format!(
            " Enter:{action} Tab:next answer │ Esc:{escape} │ Shift+x:dismiss"
        ));
    }
    let panel = panel
        .lines()
        .map(|s| s.trim().strip_prefix('┃').unwrap_or(s))
        .collect::<Vec<_>>()
        .join("\n");
    same_panel(&panel, &expected)
}

// Wait for the exact next state, never repeat a keystroke. A slow CLI
// may still show the previous page or selection while it redraws.
fn wait_for_panel<T>(
    core: &Core,
    item: &Item,
    req: &Request,
    inspect: impl Fn(&Pane) -> Option<T>,
) -> Result<(Pane, T), DeliveryError> {
    let started = std::time::Instant::now();
    loop {
        let p = read(core, item)?;
        if let Some(value) = inspect(&p) {
            if log::request(core, item, &p).is_none_or(|r| r.form.token != req.form.token) {
                return Err(changed().into());
            }
            return Ok((p, value));
        }
        if started.elapsed() >= Duration::from_millis(530) {
            return Err(changed().into());
        }
        thread::sleep(Duration::from_millis(42));
    }
}

fn send_grok(
    core: &Core,
    item: &Item,
    req: &Request,
    sent: &[Answer],
) -> Result<(), DeliveryError> {
    for (page, a) in sent.iter().enumerate() {
        let verified = |picks: &[usize], text: Option<&str>| -> Result<Pane, DeliveryError> {
            wait_for_panel(core, item, req, |p| {
                grok(p, req, page, picks, text).then_some(())
            })
            .map(|(p, _)| p)
        };
        if a.picks.is_empty() {
            let p = verified(&[], None)?;
            key(core, &p, "z", 1)?;
            let r = recipient(item, a.text.clone());
            stage(core, &r, &p.pane, || verified(&[], Some("")).is_ok())?;
            let p = verified(&[], Some(&a.text)).map_err(|_| uncertain())?;
            key(core, &p, "Enter", 1)?;
        } else {
            for (n, i) in a.picks.iter().enumerate() {
                let p = verified(&a.picks[..n], None)?;
                key(core, &p, &(i + 1).to_string(), 1)?;
            }
            // Never follow a single-choice shortcut with Enter.
            if req.form.questions[page].multi {
                let p = verified(&a.picks, None)?;
                key(core, &p, "Enter", 1)?;
            }
        }
    }
    Ok(())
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
        .join("\n");
    if !same_panel(&content, &expected) {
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
        Target::Grok => grok(p, req, 0, &[], None),
        Target::Sync(_) => p.hidden_cursor && editor(p, req, 0, None).is_some(),
        Target::Async { .. } => {
            collapsed(p, req.form.remaining) || editor(p, req, 0, None).is_some()
        }
    }
}

// A draft can spell the placeholder verbatim, with the cursor at its
// first character. Codex draws a *dim* hint only over an empty editor.
fn dim_placeholder(line: &str, hint: &str) -> bool {
    // With a known palette tmux can emit a separate foreground-color
    // sequence between DIM and the hint. Never carry DIM over a reset,
    // other printed text or an unknown attribute.
    let mut dim = false;
    for span in line.split("\x1b[").skip(1) {
        let Some((style, body)) = span.split_once('m') else {
            return false;
        };
        dim = match style {
            "2" | "0;2" => true,
            _ if dim => {
                let mut parts = style.split(';');
                let expected = match (parts.next(), parts.next()) {
                    (Some("38"), Some("2")) => 3,
                    (Some("38"), Some("5")) => 1,
                    _ => 0,
                };
                expected != 0
                    && parts.clone().count() == expected
                    && parts.all(|s| s.parse::<u8>().is_ok())
            }
            _ => false,
        };
        if dim && body.trim() == hint {
            return true;
        }
        dim &= body.is_empty();
    }
    false
}

pub(super) fn untouched(core: &Core, p: &Pane, req: &Request) -> bool {
    if p.hidden_cursor
        || matches!(req.target, Target::Grok)
        || (matches!(req.target, Target::Async { .. }) && collapsed(p, req.form.remaining))
    {
        return true;
    }
    let hint = match &req.target {
        Target::Sync(_) => "Add notes",
        _ if req.form.questions[0].choices.is_empty() => "Type your answer",
        _ => "Other",
    };
    core.tmux
        .run(&["capture-pane", "-p", "-e", "-t", &p.pane])
        .is_ok_and(|styled| {
            styled
                .lines()
                .nth(p.y)
                .is_some_and(|line| dim_placeholder(line, hint))
        })
}

fn key(core: &Core, p: &Pane, key: &str, repeat: usize) -> Result<(), DeliveryError> {
    // Keys are constants chosen below, never supplied by a paired device.
    core.tmux
        .run(&["send-keys", "-t", &p.pane, "-N", &repeat.to_string(), key])
        .map_err(|_| uncertain())?;
    thread::sleep(Duration::from_millis(42));
    Ok(())
}

fn check(
    core: &Core,
    item: &Item,
    req: &Request,
    page: usize,
    text: Option<&str>,
    expected: Option<(usize, bool)>,
) -> Result<(Pane, usize), DeliveryError> {
    wait_for_panel(core, item, req, |p| {
        let selected = editor(p, req, page, text)?;
        if expected.is_some_and(|pair| pair != (selected, p.hidden_cursor))
            || text.is_none() && !untouched(core, p, req)
        {
            return None;
        }
        Some(selected)
    })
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
    let empty = || check(core, item, req, page, None, Some((desired, false)));
    let (p, _) = empty()?;
    stage(core, &r, &p.pane, || {
        empty().is_ok_and(|(now, _)| now.x == p.x && now.y == p.y)
    })
}

pub(super) fn send(
    core: &Core,
    item: &Item,
    p: Pane,
    req: &Request,
    answers: &[Answer],
    values: &[String],
) -> Result<(), DeliveryError> {
    for a in answers.iter().filter(|a| !a.text.is_empty()) {
        super::super::valid(&recipient(item, a.text.clone()))?;
    }
    if matches!(req.target, Target::Grok) {
        send_grok(core, item, req, answers)?;
        return req.confirm(core, item, values, answers);
    }
    if matches!(req.target, Target::Async { .. }) && collapsed(&p, req.form.remaining) {
        key(core, &p, "S-Left", 1)?;
    }
    for (page, a) in answers.iter().enumerate() {
        let (p, idx) = check(core, item, req, page, None, None)?;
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
                let (p, _) = check(core, item, req, page, None, Some((desired, true)))?;
                key(core, &p, "Tab", 1)?;
            }
            paste(core, item, req, page, desired, value)?;
        }
        let (ready, _) = check(core, item, req, page, text, Some((desired, text.is_none())))
            .map_err(|_| {
                if text.is_some() {
                    uncertain()
                } else {
                    changed().into()
                }
            })?;
        key(core, &ready, "Enter", 1)?;
    }
    req.confirm(core, item, values, answers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queued_question_matches_both_codex_prompt_frames_but_never_a_draft() {
        let pane = |top: &str, bottom: &str| {
            Pane {
            identity: String::new(), pane: String::new(), y: 5, x: 2,
            hidden_cursor: false, hint: true, hook: None,
            screen: format!("• {QUEUE}\n  ? 2 questions · 17s\n    ⇧← to answer\n\n{top}\n› Ask Codex to do anything\n{bottom}\n  GPT-6.3 Astra default"),
        }
        };
        for border in ["─────────", ""] {
            let mut p = pane(border, border);
            assert!(collapsed(&p, 2));
            assert!(!collapsed(&p, 1));
            p.hint = false;
            assert!(!collapsed(&p, 2));
            p.hint = true;
            p.y -= 1;
            assert!(!collapsed(&p, 2));
        }
        assert!(!collapsed(&pane("────", ""), 2));
        assert!(!collapsed(&pane("", "unfinished message"), 2));
        assert!(!collapsed(&pane("other", "other"), 2));
    }

    #[test]
    fn wrapped_answers_must_still_match_every_line() {
        assert!(same_panel(
            "› 3. 保留浅\n  色主题\n  Enter   submit",
            "› 3. 保留浅色主题 Enter submit"
        ));
        assert!(!same_panel(
            "› 3. 保留浅\n  色主题\nmy draft\nEnter submit",
            "› 3. 保留浅色主题 Enter submit"
        ));
        assert!(!same_panel("Enter submit more", "Enter submit"));
        assert!(!same_panel("VersionA", "Version A"));
    }

    #[test]
    fn a_draft_that_looks_like_a_hint_is_not_empty() {
        for hint in ["Type your answer", "Other", "Add notes"] {
            assert!(dim_placeholder(&format!("› \x1b[2m{hint}\x1b[0m"), hint));
            assert!(dim_placeholder(
                &format!("\x1b[1m› 4. \x1b[0;2m{hint}\x1b[0m"),
                hint
            ));
            assert!(dim_placeholder(
                &format!("  \x1b[2m\x1b[38;2;221;221;221m{hint}\x1b[0m"),
                hint
            ));
            assert!(dim_placeholder(
                &format!("  \x1b[0;2m\x1b[38;5;240m{hint}"),
                hint
            ));
            assert!(!dim_placeholder(
                &format!("\x1b[2m\x1b[0m\x1b[38;5;240m{hint}"),
                hint
            ));
            assert!(!dim_placeholder(
                &format!("\x1b[2m\x1b[38;5;240;0m{hint}"),
                hint
            ));
            assert!(!dim_placeholder(&format!("› \x1b[0m{hint}"), hint));
            assert!(!dim_placeholder(&format!("\x1b[2m› \x1b[0m{hint}"), hint));
        }
    }
}
