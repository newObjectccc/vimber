use super::*;

fn pane(event: &str, screen: &str, x: usize, y: usize) -> Pane {
    Pane {
        identity: "stable".into(),
        pane: "%2".into(),
        x,
        y,
        hidden_cursor: false,
        hint: false,
        hook: Some(format!("{event}:100")),
        screen: screen.into(),
    }
}

#[test]
fn only_a_muted_droid_steering_hint_can_enable_the_live_path() {
    let mut p = pane(
        "Working",
        "Thinking (Press ESC to stop)\n\n> Enter to steer · Ctrl+Enter to queue\n\n",
        2,
        2,
    );
    assert!(!supports("droid", &p));
    p.hint = true;
    assert!(supports("droid", &p));
    assert_eq!(interrupt_key("droid", &p), Some("Escape"));
    for agent in ["claude", "grok", "custom"] {
        assert!(!supports(agent, &p));
    }
    let after = pane(
        "Working",
        "Thinking (Press ESC to stop)\n\n> 中文\n\n",
        6,
        2,
    );
    assert!(matches_input("droid", &p, &after, "中文"));
    p.screen = p.screen.replace("to steer", "to queue");
    assert!(!supports("droid", &p));
    assert!(!matches_input("droid", &p, &after, "中文"));
}

#[test]
fn spinner_and_wrapping_can_change_but_not_the_enter_target_or_editor() {
    let before = pane(
        "task_started",
        "• Working (3s • esc to interrupt)\n──\n›\n──\n",
        2,
        2,
    );
    let mut p = pane("task_started",
        "more output\n• Working (5s • esc to interrupt)\n──\n› check\n  these\n\n  先检查\n  一下\n──\n  tab to queue message", 6, 7);
    let text = "check these\n\n先检查一下";
    assert!(matches_input("codex", &before, &p, text));
    for wrong in [
        "check these\n\n先检查",
        "check these\n\n再检查一下",
        "check these\n先检查一下",
        "先检查一下",
    ] {
        assert!(!matches_input("codex", &before, &p, wrong));
    }
    p.x -= 1;
    assert!(!matches_input("codex", &before, &p, text));
    p.x += 1;
    p.hook = Some("task_started:101".into());
    assert!(!matches_input("codex", &before, &p, text));
    p.hook = before.hook.clone();
    p.identity = "replacement".into();
    assert!(!matches_input("codex", &before, &p, text));
}

#[test]
fn never_confirm_ambiguous_paste_when_a_prompt_or_footer_changes() {
    let before = pane("task_started", "esc to interrupt\n──\n›\n──\n", 2, 2);
    for (extra, footer) in [
        ("Queued follow-up inputs", "tab to queue message"),
        ("? 1 question", "tab to queue message"),
        ("", "Enter to queue"),
        ("", "Enter:approve"),
        ("", "tab to queue\nsign in with"),
        ("", "→ for shortcuts"),
        ("", "tab to queue message\nesc to cancel"),
    ] {
        let p = pane(
            "task_started",
            &format!("Working • esc to interrupt\n{extra}\n› ok\n──\n{footer}"),
            4,
            2,
        );
        assert!(!matches_input("codex", &before, &p, "ok"));
    }
    let mut short = pane("task_started", "esc to interrupt\n──\n›\n──\n", 2, 2);
    short.screen += &"\n".repeat(20);
    assert_eq!(interrupt_key("codex", &short), Some("Escape"));
    short.screen = short.screen.replace("──\n›", "? 1 question\n›");
    assert_eq!(interrupt_key("codex", &short), None);
}

#[test]
fn pi_verifies_the_first_line_and_the_last_cursor_in_its_live_editor() {
    let before = pane("Working", "── ⠸ Working ──\n\n──\n", 0, 1);
    let p = pane("Working", "── ⠢ Working ──\n第一行\n  第二行\n──\n", 8, 2);
    assert!(matches_input("pi", &before, &p, "第一行\n  第二行"));
    assert!(!matches_input("pi", &before, &p, "第二行"));
    assert!(!matches_input("pi", &before, &p, "第一行\n第二行"));
    let folded = pane(
        "Working",
        "── ⠸ Working ──\n[paste #1 1032 chars]\n──\n",
        21,
        1,
    );
    assert!(!matches_input("pi", &before, &folded, &"x".repeat(1032)));
}

#[test]
fn detect_oversize_before_pasting_or_interrupting() {
    assert!(fits("codex", &"中文".repeat(90), 84));
    assert!(fits("pi", "check\n\n手机附件：/path/file.txt", 80));
    assert!(!fits("codex", &"a".repeat(1001), 280));
    assert!(!fits("pi", &"line\n".repeat(12), 160));
    assert!(!fits("droid", &"中文".repeat(30), 80));
    assert!(!fits("pi", "a", 6));
}
