use super::*;
use serde_json::json;

fn event() -> Value {
    json!({
        "hook_event_name": "PermissionRequest", "tool_name": "AskUserQuestion",
        "tool_input": { "questions": [
            {"question":"Which targets?", "header":"Build", "multiSelect":true,
            "options":[{"label":"Mac","description":"Desktop"},{"label":"Android"}]},
            {"question":"Which color?", "header":"Color", "multiSelect":false,
            "options":[{"label":"Blue"},{"label":"Green"}]}
        ],"metadata":{"source":"local-only"}}
    })
}

fn picked(picks: &[usize]) -> Answer {
    Answer {
        picks: picks.to_vec(),
        text: String::new(),
    }
}

fn custom(text: &str) -> Answer {
    Answer {
        picks: vec![],
        text: text.into(),
    }
}

#[test]
fn claude_answers_only_the_original_tool_with_local_metadata() {
    let event = event();
    let form = Form::claude(&event, "id".into()).unwrap();
    let public = serde_json::to_string(&form).unwrap();
    assert!(!public.contains("local-only") && !public.contains("PermissionRequest"));
    let output = form
        .claude_reply(&event, &[picked(&[0, 1]), custom("保留浅色主题")])
        .unwrap();
    let response: Value = serde_json::from_str(output.strip_prefix("answer:").unwrap()).unwrap();
    let mut expected = event["tool_input"].clone();
    expected["answers"] = json!({"Which targets?":"Mac, Android","Which color?":"保留浅色主题"});
    assert_eq!(
        response["hookSpecificOutput"]["decision"]["updatedInput"],
        expected
    );
    for invalid in [
        json!({"tool_name":"Bash"}),
        json!({"hook_event_name":"PreToolUse"}),
        json!({"agent_id":"other"}),
        json!({"calling_session_id":"child"}),
    ] {
        let mut other = event.clone();
        other
            .as_object_mut()
            .unwrap()
            .extend(invalid.as_object().unwrap().clone());
        assert!(Form::claude(&other, "id".into()).is_none());
    }
    let mut already_answered = event;
    already_answered["tool_input"]["answers"] = json!({"Which targets?":"Mac"});
    assert!(Form::claude(&already_answered, "id".into()).is_none());
}

#[test]
fn no_implicit_defaults_duplicate_picks_or_injected_fields() {
    let form = Form::claude(&event(), "id".into()).unwrap();
    assert!(form.validate(&[]).is_err());
    assert!(form.validate(&[picked(&[1])]).is_err());
    assert!(form.validate(&[picked(&[0]), picked(&[0, 1])]).is_err());
    for bad in [
        picked(&[]),
        picked(&[0, 0]),
        picked(&[1, 0]),
        picked(&[2]),
        custom(" \t"),
        custom(&"x".repeat(513)),
        custom("x\ny"),
        custom("y\u{1b}[0m"),
        custom("abc\u{202e}xyz"),
        Answer {
            picks: vec![0],
            text: "other".into(),
        },
    ] {
        assert!(form.validate(&[bad, picked(&[0])]).is_err());
    }
    for fields in [
        json!({"picks":[-1]}),
        json!({"picks":[0],"allow":true}),
        json!({"picks":[],"key":"Enter"}),
    ] {
        assert!(serde_json::from_value::<Answer>(fields).is_err());
    }
}

#[test]
fn exclude_sensitive_hidden_misleading_or_ambiguous_forms() {
    let q = json!({"title":"Which build?", "options":["Stable","Preview"]});
    for flag in [
        json!({"is_secret":true}),
        json!({"isSecret":true}),
        json!({"visibility":"internal"}),
        json!({"isSidechain":true}),
        json!({"title":"\u{2066}wrong"}),
        json!({"options":["same","same "]}),
        json!({"options":["yes","no\r"]}),
        json!({"multiSelect":true}),
    ] {
        let mut other = q.clone();
        other
            .as_object_mut()
            .unwrap()
            .extend(flag.as_object().unwrap().clone());
        assert!(group(&json!({"questions":[q,other]}), Agent::Async).is_none());
        assert!(question(&other, Agent::Async).is_none());
    }
    assert!(group(&json!({"questions":[q,q]}), Agent::Async).is_none());
    assert!(group(&json!({"questions":[q],"isMeta":true}), Agent::Async).is_none());
    let mut e = event();
    e["tool_input"]["questions"][0]["options"][0]["isVisible"] = json!(false);
    assert!(Form::claude(&e, "id".into()).is_none());
    assert!(
        question(&json!({"title":"Any constraints?"}), Agent::Async)
            .unwrap()
            .custom
    );
}
