use super::*;
use serde_json::json;
use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf};

struct Tmp(PathBuf);
impl Tmp {
    fn new() -> Self {
        let home = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&home).unwrap();
        Self(home)
    }
    fn file(&self, entries: Vec<serde_json::Value>) -> PathBuf {
        let path = self.0.join("session.jsonl");
        fs::write(
            &path,
            entries.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n"),
        )
        .unwrap();
        path
    }
}
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn prefix() -> Vec<Turn> {
    let mut turns: Vec<_> = (1..=3)
        .map(|n| Turn {
            id: format!("t{n}"),
            messages: vec![
                transcript::Message::new(true, format!("提问 {n}")),
                transcript::Message::new(false, format!("答复 {n}\n  代码")),
            ],
            complete: n != 3,
            ..Default::default()
        })
        .collect();
    transcript::seal(&mut turns).unwrap();
    turns
}

fn choice() -> Choice {
    serde_json::from_value(json!({"through":"t2","seal":prefix()[1].seal,"scope":"full",
        "targets":[{"agent":"pi","method":"replay"}]}))
    .unwrap()
}

#[test]
fn grok_only_forks_visible_messages_up_to_a_completed_turn() {
    crate::language::set(Some("zh-CN"));
    let tmp = Tmp::new();
    let entry = |kind: &str, body: &str| json!({
        "method":"session/update","params":{"sessionId":"sid","update":{
            "sessionUpdate":kind, "content":{"type":"text","text":body}, "stop_reason":body
        }}
    });
    let path = tmp.file(vec![
        entry("user_message_chunk", "检查页面"),
        entry("agent_thought_chunk", "private"),
        entry("tool_call", "private"),
        entry("agent_message_chunk", "已检查"),
        entry("turn_completed", "end_turn"),
        entry("user_message_chunk", "下一条"),
        entry("agent_message_chunk", "部分结果"),
        entry("turn_completed", "error"),
        entry("user_message_chunk", "还没结束"),
    ]);
    let mut turns = transcript::local(&path, "grok", "sid", false).unwrap();
    assert!(transcript::local(&path, "grok", "other", false).is_err());
    assert_eq!(turns.len(), 3);
    assert_eq!(turns[0].tools, 1);
    assert!(turns[0].complete && !turns[1].complete && !turns[2].complete);
    transcript::seal(&mut turns).unwrap();
    let mut c = choice();
    c.through = turns[0].id.clone();
    c.seal = turns[0].seal.clone();
    c.select(&mut turns).unwrap();
    assert_eq!(transcript::render(&turns, "grok"), "── 你 ──\n检查页面\n\n── grok ──\n已检查");
    c.targets[0].agent = "grok".into();
    assert!(c.validate(false, None).unwrap_err().contains("不支持"));
}

#[test]
fn pin_checks_entire_prefix_and_ignores_newer_turns() {
    let mut turns = prefix();
    turns[2].messages[1].text = "迟到的新消息".into();
    transcript::seal(&mut turns).unwrap();
    assert_eq!(choice().select(&mut turns).unwrap(), 2);
    assert_eq!(turns.len(), 2);
    turns[0].messages[1].text = "以前的约束已变".into();
    transcript::seal(&mut turns).unwrap();
    assert!(choice().select(&mut turns).is_err());
    let mut stale = choice();
    stale.through = "t3".into();
    stale.seal = prefix()[2].seal.clone();
    assert!(stale.select(&mut prefix()).is_err());
}

#[test]
fn scope_is_enforced_in_the_host() {
    let mut c = choice();
    c.scope = Scope::Selected;
    c.selected = vec![2, 1];
    assert!(c.select(&mut prefix()).is_err());
    c.selected = vec![1];
    let mut turns = prefix();
    c.select(&mut turns).unwrap();
    assert_eq!(turns.len(), 1);
    assert_eq!(turns[0].id, "t2");
    c.scope = Scope::Summary;
    assert!(c.select(&mut prefix()).is_err());
    c.summary = "只需回归。".into();
    let mut t = prefix();
    c.select(&mut t).unwrap();
    let s = transcript::render(&t, "pi");
    assert!(s.contains("只需回归") && !s.contains("提问"));
    c.targets[0].method = Method::Native;
    c.targets[0].agent = "codex".into();
    assert!(c.validate(true, None).is_err());
    c.scope = Scope::Full;
    assert!(c.validate(false, None).is_err());
    c.base = Some("old".into());
    assert!(c.validate(true, Some("new")).is_err());
}

#[test]
fn pi_follows_current_leaf_and_filters_hidden_and_non_text() {
    crate::language::set(Some("zh-CN"));
    let dir = Tmp::new();
    let path=dir.file(vec![
        json!({"type":"session","id":"s","version":3}),
        json!({"type":"message","id":"1","parentId":null,"message":{"role":"user","content":"最初的问题"}}),
        json!({"type":"message","id":"2","parentId":"1","message":{"role":"assistant","content":"放弃的回答"}}),
        json!({"type":"message","id":"3","parentId":"1","message":{"role":"system","content":"内部"}}),
        json!({"type":"message","id":"4","parentId":"3","message":{"role":"toolResult","content":"秘密"}}),
        json!({"type":"message","id":"5","parentId":"4","message":{"role":"assistant","content":[
            {"type":"thinking","thinking":"内部"},{"type":"text","text":"OK 👋"},{"type":"text","text":"秘密","isVisible":false}
        ]}}),
        json!({"type":"compaction","id":"6","parentId":"5","summary":"内部摘要"}),
        json!({"type":"message","id":"7","parentId":"6","message":{"role":"user","content":"还没答"}}),
    ]);
    let t = transcript::local(&path, "pi", "s", false).unwrap();
    assert_eq!(t.len(), 2);
    assert!(t[0].complete && !t[1].complete && t[1].compacted);
    assert_eq!(t[0].tools, 1);
    assert_eq!(
        transcript::render(&t[..1], "pi"),
        "── 你 ──\n最初的问题\n\n── pi ──\nOK 👋"
    );
    fs::write(
        &path,
        r#"{"type":"message","id":"7","parentId":"6","message":{"role":"user","content":"缺少前文"}}"#,
    )
    .unwrap();
    assert!(transcript::local(&path, "pi", "s", false).is_err());
    fs::write(&path, b"{").unwrap();
    assert!(transcript::local(&path, "pi", "s", false).is_err());
}

#[test]
fn claude_rewind_and_import_marker_do_not_pollute_the_next_fork() {
    let dir = Tmp::new();
    let message = |id: &str, p: Option<&str>, role: &str, text: &str| json!({"uuid":id,"parentUuid":p,"type":role,"sessionId":"s","message":{"role":role,"content":text}});
    let path = dir.file(vec![
        message("1", None, "user", "任务"),
        message("2", Some("1"), "assistant", "旧方案"),
        message("3", Some("1"), "assistant", "保留方案"),
        message("4", Some("3"), "user", transcript::MARKER),
        message("5", Some("4"), "assistant", "No response requested."),
        message("6", Some("5"), "user", "新问题"),
        message("7", Some("6"), "assistant", "完成"),
    ]);
    let t = transcript::local(&path, "claude", "s", true).unwrap();
    assert_eq!(t.len(), 2);
    assert_eq!(t[0].messages[1].text, "保留方案");
    assert_eq!(t[1].messages[0].text, "新问题");
    assert!(transcript::MARKER.starts_with("【Vimber ·"));
    let legacy = fs::read_to_string(&path).unwrap().replace("【Vimber ·", "【vim-canvas ·");
    fs::write(&path, legacy).unwrap();
    let old = transcript::local(&path, "claude", "s", true).unwrap();
    assert_eq!(transcript::render(&old, "claude"), transcript::render(&t, "claude"));
}

#[test]
fn immutable_snapshot_does_not_follow_source_or_misbind_a_failed_child() {
    let home = Tmp::new();
    let plan = Plan {
        nonce: "id".into(),
        agent: "pi".into(),
        cwd: "/tmp".into(),
        fork: Origin {
            parent: "source".into(),
            parent_agent: "codex".into(),
            parent_sid: None,
            through: "t2".into(),
            number: 2,
            scope: Scope::Full,
            method: Method::Replay,
            count: 2,
            messages: 4,
            bytes: 40,
            base: None,
            branch: None,
        },
        turns: prefix()[..2].to_owned(),
    };
    let id = store::save(&home.0, &plan).unwrap();
    let path = home.0.join(format!("forks/{id}.json"));
    assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    assert!(store::load(&home.0, &id).unwrap().check("pi", "/other").is_err());
    assert!(store::load(&home.0, "../source").is_err());
    assert!(store::bound(&home.0, &id).unwrap().is_none());
    let sid = Uuid::new_v4().to_string();
    let seed = home.file(vec![json!({"id":sid, "text":"initial history"})]);
    store::bind(&home.0, &id, &sid, &seed).unwrap();
    assert!(store::bind(&home.0, &id, &Uuid::new_v4().to_string(), &seed).is_err());
    let receipt = store::bound(&home.0, &id).unwrap().unwrap();
    assert_eq!(receipt.sid, sid);
    receipt.verify(&seed).unwrap();
    fs::write(&seed, "changed history").unwrap();
    assert!(receipt.verify(&seed).is_err());
    let moved = "fork-other";
    fs::copy(
        home.0.join(format!("forks/{id}.sid")),
        home.0.join(format!("forks/{moved}.sid")),
    )
    .unwrap();
    assert!(store::bound(&home.0, moved).is_err());
    fs::write(path, "{}").unwrap();
    assert!(store::load(&home.0, &id).is_err());
    store::discard(&home.0, &id).unwrap();
    assert!(store::load(&home.0, &id).is_err());
}

#[test]
fn compacted_interrupted_and_hidden_messages_do_not_become_user_instructions() {
    crate::language::set(Some("zh-CN"));
    let home = Tmp::new();
    let log=home.file(vec![
        json!({"type":"user","uuid":"u","parentUuid":null,"sessionId":"s","isCompactSummary":true,
            "message":{"role":"user","content":"private generated summary"}}),
        json!({"type":"user","uuid":"v","parentUuid":"u","sessionId":"s",
            "message":{"role":"user","content":[{"type":"text","text":"only visible user"},{"type":"image","source":"omit"}]}}),
        json!({"type":"assistant","uuid":"w","parentUuid":"v","sessionId":"s","isApiErrorMessage":true,
            "message":{"role":"assistant","content":"do not forward diagnostics"}}),
        json!({"type":"assistant","uuid":"x","parentUuid":"w","sessionId":"s",
            "message":{"role":"assistant","content":"part","stop_reason":"max_tokens"}}),
        json!({"type":"assistant","uuid":"y","parentUuid":"w","sessionId":"s","isSidechain":true,
            "message":{"role":"assistant","content":"subagent"}})
    ]);
    let t = transcript::local(&log, "claude", "s", false).unwrap();
    assert_eq!(t.len(), 1);
    assert!(t[0].compacted && !t[0].complete);
    assert_eq!(t[0].attachments, 1);
    assert_eq!(
        transcript::render(&t, "claude"),
        "── 你 ──\nonly visible user\n\n── claude ──\npart"
    );
}

#[test]
fn oversize_duplicate_and_disconnected_turns_cannot_be_marked_complete() {
    let mut t = prefix();
    t[0].id = t[1].id.clone();
    assert!(transcript::seal(&mut t).is_err());
    t = prefix();
    t[0].messages[0].text = "X".repeat(transcript::MAX_TEXT);
    assert!(transcript::seal(&mut t).is_err());
    let home = Tmp::new();
    let log = home.file(vec![
        json!({"type":"message","id":"same","parentId":null,"message":{"role":"user","content":"request"}}),
        json!({"type":"message","id":"same","parentId":"same","message":{"role":"assistant","content":"answer"}}),
    ]);
    assert!(transcript::local(&log, "pi", "s", false).is_err());
}
