use super::super::test_dir;
use super::*;
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread,
};

// Exercise real HTTP framing and our actual headers against loopback. No
// production endpoint override exists and no real accounts or tokens are used.
fn serve(source: &str, fixtures: Vec<(u16, Value)>) -> (Client, thread::JoinHandle<Vec<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/", listener.local_addr().unwrap());
    let client = Client::local(source, &base);
    let handle = thread::spawn(move || {
        let mut calls = vec![];
        for (status, body) in fixtures {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&stream);
            let mut headers = String::new();
            let mut len = 0;
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    len = n.trim().parse::<usize>().unwrap();
                }
                headers.push_str(&line);
            }
            let mut payload = vec![0; len];
            reader.read_exact(&mut payload).unwrap();
            calls.push(format!(
                "{}{}",
                headers.to_lowercase(),
                String::from_utf8(payload).unwrap()
            ));
            let body = body.to_string().replace("$BASE", &base);
            write!(stream,"HTTP/1.1 {status} response\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len()).unwrap();
        }
        calls
    });
    (client, handle)
}

#[test]
fn linear_pages_exact_id_reread_and_graphql_errors() {
    let owner = json!({"data":{"viewer":{"id":"me","organization":{"id":"org"}}}});
    let issue = json!({"id":"key1","identifier":"PAY-7","title":"按钮","description":"改成返回",
        "priority":2, "team":{"key":"PAY"},"assignee":{"id":"me"},"state":{"type":"started","name":"Blocked"},
        "dueDate":"2026-12-27","updatedAt":"1"});
    let page = |nodes: Value, more: bool| {
        json!({"data":{"viewer":{"assignedIssues":{"nodes":nodes,
        "pageInfo":{"endCursor":"cursor","hasNextPage":more}}}}})
    };
    let (http, calls) = serve(
        LINEAR,
        vec![
            (200, owner.clone()),
            (200, page(json!([issue]), true)),
            (200, page(json!([]), false)),
            (200, owner),
            (200, json!({"data":{"issue":issue}})),
            (
                200,
                json!({"errors":[{"message":"do not display"}],"data":{"viewer":{}}}),
            ),
        ],
    );
    let mut state = FeedState {
        source: LINEAR.into(),
        account: providers::identity(&http, LINEAR).unwrap(),
        ..Default::default()
    };
    let out = providers::fetch(&http, &mut state).unwrap();
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].0.code, "PAY-7");
    assert_eq!(out[0].0.project, "PAY");
    assert_eq!(out[0].0.due, "2026-12-27");
    assert_eq!(out[0].0.stage, "Blocked");
    let reread = providers::one(&http, &out[0].0).unwrap();
    assert_eq!(reread.version, out[0].0.version);
    assert!(!providers::identity(&http, LINEAR)
        .unwrap_err()
        .contains("do not display"));
    let calls = calls.join().unwrap();
    assert!(calls.iter().all(|req| req.contains("authorization: lin_api_test")));
    assert!(calls[1].contains("assignedIssues") && calls[2].contains("cursor"));
    assert!(calls[4].contains("key1") && calls[4].contains("Original"));
    assert!(calls[1].contains("dueDate") && calls[4].contains("dueDate"));
}

#[test]
fn outlook_preserves_opaque_links_flags_account_and_cursor_transaction() {
    crate::language::set(Some("zh-CN"));
    let me = json!({"id":"my-mailbox"});
    let msg = json!({"id":"i/1","subject":"修复回调","bodyPreview":"检查防重","conversationId":"t",
        "receivedDateTime":"2026-12-26T00:45:00Z",
        "flag":{"flagStatus":"flagged","dueDateTime":{"dateTime":"2026-12-26T13:00:00","timeZone":"China Standard Time"}}});
    let (client, calls) = serve(
        OUTLOOK,
        vec![
            (200, me.clone()),
            (
                200,
                json!({"value":[msg,{"id":"i2","subject":"private","flag":{"flagStatus":"notFlagged"}}],
            "@odata.nextLink":"$BASEpage?opaque=Q%2Fx%3D"}),
            ),
            (
                200,
                json!({"value":[{"id":"i3","@removed":{"reason":"deleted"}}],"@odata.deltaLink":"$BASEdelta?opaque=Q%3D"}),
            ),
            (200, me),
            (200, msg),
            (410, json!({})),
        ],
    );
    let account = providers::identity(&client, OUTLOOK).unwrap();
    let mut state = FeedState {
        source: OUTLOOK.into(),
        account,
        folder: "inbox".into(),
        ..Default::default()
    };
    let out = providers::fetch(&client, &mut state).unwrap();
    assert_eq!(
        out.iter().map(|(_, flag)| *flag).collect::<Vec<_>>(),
        vec![true, false, false]
    );
    assert!(!json!(out).to_string().contains("private"));
    assert_eq!(out[0].0.thread, "t");
    assert_eq!(out[0].0.received, "2026-12-26T00:45:00Z");
    assert_eq!(out[0].0.due_zone, "China Standard Time");
    assert_eq!(out[0].0.due, "2026-12-26T13:00:00");
    let reread = providers::one(&client, &out[0].0).unwrap();
    assert_eq!(reread.id, out[0].0.id);
    let home = test_dir();
    let mut conn = db::open(&home).unwrap();
    db::write(&mut conn, |c| db::sync(c, &state, true, &out)).unwrap();
    assert!(providers::fetch(&client, &mut state).unwrap_err().contains("游标"));
    assert!(db::feed(&conn, OUTLOOK).unwrap().unwrap().cursor.contains("opaque"));
    let result = db::snapshot(&mut conn, None).unwrap();
    assert!(!result.to_string().contains("opaque"));
    assert_eq!(result["items"].as_array().unwrap().len(), 1);
    let calls = calls.join().unwrap();
    assert!(calls
        .iter()
        .all(|r| r.contains("authorization: bearer test-token") && r.contains("immutableid")));
    assert!(calls[1].contains("mailfolders/inbox/messages/delta"));
    assert!(calls[2].contains("opaque=q%2fx%3d"));
    assert!(calls[4].contains("me/messages/i%2f1"));
    assert!(calls[5].contains("delta?opaque=q%3d"));
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn feishu_user_tasks_pagination_and_changed_requirement() {
    let me = json!({"code":0,"data":{"open_id":"mine","tenant_key":"org"}});
    let mut item = json!({"guid":"unique","summary":"导入失败","task_id":"t3","completed_at":"0","updated_at":"1",
        "due":{"timestamp":"1798262400000","is_all_day":true}});
    let first = json!({"code":0,"data":{"items":[item],"page_token":"a+b==","has_more":true}});
    item["summary"] = json!("导入失败后保留草稿");
    let (http, calls) = serve(
        FEISHU,
        vec![
            (200, me.clone()),
            (200, first),
            (200, json!({"code":0,"data":{"items":[],"has_more":false}})),
            (200, me),
            (200, json!({"code":0,"data":{"task":item}})),
            (200, json!({"code":99991663,"msg":"error"})),
        ],
    );
    let mut state = FeedState {
        source: FEISHU.into(),
        account: providers::identity(&http, FEISHU).unwrap(),
        ..Default::default()
    };
    let out = providers::fetch(&http, &mut state).unwrap();
    let new = providers::one(&http, &out[0].0).unwrap();
    assert_eq!(new.due, "1798262400000");
    assert!(new.due_all_day);
    assert_eq!(out[0].0.id, new.id);
    assert_ne!(out[0].0.version, new.version);
    assert!(providers::identity(&http, FEISHU).unwrap_err().contains("99991663"));
    let calls = calls.join().unwrap();
    assert!(calls[1].contains("type=my_tasks") && calls[1].contains("completed=false"));
    assert!(calls[2].contains("page_token=a%2bb%3d%3d"));
    assert!(calls[4].contains("/task/v2/tasks/unique"));
}

#[test]
fn transport_does_not_follow_redirects_or_report_tokens() {
    crate::language::set(Some("zh-CN"));
    let (http, calls) = serve(
        OUTLOOK,
        vec![
            (302, json!({})),
            (401, json!({"message":"test-token"})),
            (429, json!({})),
        ],
    );
    assert!(http.get("me", &[]).unwrap_err().contains("重定向"));
    let error = http.get("me", &[]).unwrap_err();
    assert!(error.contains("授权") && !error.contains("test-token"));
    assert!(http.get("me", &[]).unwrap_err().contains("限流"));
    assert_eq!(calls.join().unwrap().len(), 3);
    let remote = Client::new(OUTLOOK, "token").unwrap();
    for url in [
        "https://not-graph.invalid/page",
        "http://graph.microsoft.com/v1.0/x",
        "https://graph.microsoft.com:9999/v1.0/x",
        "https://graph.microsoft.com/beta/x",
    ] {
        assert!(remote.endpoint(url, &[]).is_err());
    }
}

#[test]
fn local_feed_replaces_atomically_and_missing_original_does_not_pass_review() {
    let home = test_dir();
    files::install(&home, "triage").unwrap();
    let request = || Sync {
        source: "file.triage".into(),
        token: None,
        folder: None,
        remember: None,
        full: false,
    };
    sync(&home, request()).unwrap();
    let mut conn = db::open(&home).unwrap();
    let before = db::snapshot(&mut conn, None).unwrap();
    let old: Item = serde_json::from_value(before["items"][0].clone()).unwrap();
    assert_eq!(reread(&home, &old).unwrap().version, old.version);
    fs::write(home.join("feeds/triage.json"), "{").unwrap();
    assert!(sync(&home, request()).is_err());
    assert_eq!(before, db::snapshot(&mut conn, None).unwrap());
    assert!(reread(&home, &old).is_err());
    disconnect(&home, "file.triage").unwrap();
    assert_eq!(db::snapshot(&mut conn, None).unwrap()["items"], json!([]));
    fs::remove_dir_all(home).unwrap();
}
