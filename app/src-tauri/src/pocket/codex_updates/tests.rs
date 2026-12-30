use super::*;
use crate::pocket::messages;
use serde_json::json;
use std::{fs, fs::File};

fn send(id: &str, text: &str) -> Value {
    json!({"type":"response_item", "timestamp":"2026-12-01T08:00:00Z", "payload":{
        "type":"function_call", "name":"send_message_to_user_async", "call_id":id,
        "status":"completed", "arguments":json!({"message":text}).to_string(),
        "internal_chat_message_metadata_passthrough":"private"
    }})
}

fn receipt(id: &str) -> Value {
    json!({"type":"response_item","payload":{"type":"function_call_output",
        "call_id":id, "output":r#"{"accepted":true}"#}})
}

fn project(rows: &[Value]) -> Vec<String> {
    let mut updates = Updates::default();
    let mut texts: Vec<_> = rows
        .iter()
        .rev()
        .filter_map(|row| updates.take(row))
        .collect();
    texts.reverse();
    texts
}

#[test]
fn correlate_by_id_in_call_order_without_collapsing_identical_text() {
    let a = send("a", "Checking");
    let b = send("b", "Checking");
    let c = send("c", "All done");
    assert_eq!(
        project(&[
            a.clone(),
            b,
            c,
            receipt("c"),
            receipt("a"),
            receipt("a"),
            receipt("b")
        ]),
        ["Checking", "Checking", "All done"]
    );
    assert_eq!(
        project(&[a.clone(), receipt("a"), a, receipt("a")]),
        ["Checking"]
    );
}

#[test]
fn require_the_visible_builtin_send_and_a_matching_later_positive_receipt() {
    let call = send("a", "private");
    let ok = receipt("a");
    assert!(project(std::slice::from_ref(&call)).is_empty());
    assert!(project(&[ok.clone(), call.clone(), receipt("other")]).is_empty());
    for (pointer, value) in [
        ("/type", json!("event_msg")),
        ("/payload/type", json!("custom_tool_call")),
        ("/payload/name", json!("request_user_input_async")),
        ("/payload/name", json!("exec_command")),
        ("/payload/status", json!("in_progress")),
        ("/payload/arguments", json!("{")),
        (
            "/payload/arguments",
            json!(r#"{"message":"private","hidden":true}"#),
        ),
        ("/payload/arguments", json!(r#"{"message":"  "}"#)),
    ] {
        let mut row = call.clone();
        *row.pointer_mut(pointer).unwrap() = value;
        assert!(project(&[row, ok.clone()]).is_empty(), "{pointer}");
    }
    let mut plugin = call.clone();
    plugin["payload"]["namespace"] = "third_party".into();
    assert!(project(&[plugin, ok.clone()]).is_empty());
    for output in [
        r#"{"accepted":false}"#,
        r#"{"accepted":"true"}"#,
        r#"{"accepted":true,"error":"denied"}"#,
        "true",
        "not JSON",
    ] {
        let mut row = ok.clone();
        row["payload"]["output"] = output.into();
        assert!(project(&[call.clone(), row]).is_empty());
    }
    for i in 0..2 {
        let mut rows = [call.clone(), ok.clone()];
        rows[i]["isSidechain"] = true.into();
        assert!(project(&rows).is_empty());
        let mut rows = [call.clone(), ok.clone()];
        rows[i]["payload"]["visibility"] = "internal".into();
        assert!(project(&rows).is_empty());
    }
}

#[test]
fn phone_history_keeps_the_turn_and_never_offers_files_from_updates() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&root).unwrap();
    fs::write(root.join("test.apk"), b"PK\x03\x04package").unwrap();
    let log = root.join("session.jsonl");
    let read = |agent| {
        messages(
            File::open(&log).unwrap(),
            agent,
            "sid",
            "v".into(),
            &root,
            Some(&root),
        )
        .unwrap()
    };
    let user = json!({"type":"response_item","payload":{"type":"message","role":"user","content":"Monitor"}});
    let text = "**进展**\n[Build](test.apk) · [Details](index.html)";
    let call = send("a", text);
    let ack = receipt("a");
    fs::write(&log, format!("{user}\n{call}\n")).unwrap();
    let before = read("codex");
    let answer = json!({"type":"response_item","payload":{"type":"message","role":"assistant",
        "phase":"final_answer","content":text}});
    fs::write(&log, format!("{user}\n{call}\n{ack}\n{answer}\n")).unwrap();
    let after = read("codex");
    assert!(read("claude").messages.is_empty());
    fs::remove_dir_all(&root).unwrap();
    assert_eq!(before.messages.len(), 1);
    assert!(before.turn.is_some());
    assert_eq!(before.turn, after.turn);
    assert_eq!(after.messages.len(), 3);
    assert_eq!(
        after.messages[1],
        json!({"user":false,"time":call["timestamp"],"text":text})
    );
    assert!(after.messages[2]["apks"].is_array() && after.messages[2]["pages"].is_array());
}
