//! A real loopback browser redirect, token exchange, session and paginated
//! read. Test-only addresses never come from the desktop or a manifest.
use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    thread,
};
use url::Url;

fn query(url: &Url) -> HashMap<String, String> {
    url.query_pairs().into_owned().collect()
}

#[test]
fn consent_is_read_only_pkce_and_sync_uses_only_the_selected_account() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let http = Http {
        origin: origin.clone(),
        resource: format!("{origin}/mcp"),
        agent: http::agent(false),
    };
    let app = thread::spawn(move || {
        let mut challenge = String::new();
        for i in 0..15 {
            let (mut stream, _) = listener.accept().unwrap();
            let mut input = BufReader::new(&stream);
            let mut head = String::new();
            let mut len = 0;
            loop {
                let mut line = String::new();
                assert!(input.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    len = n.trim().parse().unwrap();
                }
                head.push_str(&line.to_lowercase());
            }
            let mut buf = vec![0; len];
            input.read_exact(&mut buf).unwrap();
            let body = String::from_utf8(buf).unwrap();
            let v: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let result = match i {
                0 => {
                    assert!(head.starts_with("post /register "));
                    assert_eq!(v["scope"], "read");
                    assert_eq!(v["token_endpoint_auth_method"], "none");
                    assert!(v["redirect_uris"][0].as_str().unwrap().starts_with("http://127.0.0.1:"));
                    json!({"client_id":"desktop"})
                }
                1 | 14 => {
                    let fields: HashMap<String, String> =
                        url::form_urlencoded::parse(body.as_bytes()).into_owned().collect();
                    assert!(head.starts_with("post /token "));
                    assert_eq!(fields["client_id"], "desktop");
                    assert_eq!(fields["resource"], format!("{origin}/mcp"));
                    if i == 1 {
                        assert_eq!(fields["code"], "short+code");
                        challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(fields["code_verifier"].as_bytes()));
                    } else {
                        assert_eq!(fields["refresh_token"], "renew");
                    }
                    json!({"access_token":if i==1{"short"}else{"rotated"},"scope":"read","expires_in":3600,"refresh_token":"renew"})
                }
                _ => {
                    assert!(head.starts_with("post /mcp ") && head.contains("authorization: bearer short"));
                    if i != 2 && i != 9 {
                        assert!(head.contains("mcp-session-id: station-test"));
                    }
                    let args = &v["params"]["arguments"];
                    let result = match i {
                        2 | 9 => {
                            assert_eq!(v["method"], "initialize");
                            json!({"protocolVersion":"2025-06-18"})
                        }
                        3 | 10 => {
                            assert_eq!(v["method"], "notifications/initialized");
                            assert!(v.get("id").is_none());
                            Value::Null
                        }
                        4 | 11 => {
                            assert_eq!(v["method"], "tools/list");
                            json!({"tools":[{"name":"GetCurrentUser"},{"name":"ListIssues"},{"name":"QueryIssueActivity"},{"name":"RetrieveEntities"},{"name":"UpdateIssue"}]})
                        }
                        5 | 12 => {
                            assert_eq!(v["params"]["name"], "GetCurrentUser");
                            json!({"structuredContent":{"user":{"id":"me","organization":{"id":"org"}}}})
                        }
                        13 => {
                            assert_eq!(v["params"]["name"], "RetrieveEntities");
                            assert_eq!(args["entities"], json!([{"type":"Issue","id":"id6"}]));
                            assert_eq!(args["selectByType"]["Issue"]["comments"]["select"]["body"], true);
                            json!({"structuredContent":{"entities":[{
                                "id":"id6","identifier":"WEB-6","assignee":{"id":"me"},
                                "comments":[{"id":"x","createdAt":"recent","body":"full","replies":[]}]
                            }]}})
                        }
                        8 => {
                            assert_eq!(v["params"]["name"], "QueryIssueActivity");
                            assert_eq!(
                                args,
                                &json!({"issues":[{"id":"id6"},{"id":"id7"}],"include":["comments"],"limit":1})
                            );
                            json!({"structuredContent":{"results":[
                                {"issue":{"identifier":"WEB-7"},"timeline":[{"at":"last","actor":"Sam","description":"second"}]},
                                {"issue":{"identifier":"WEB-6"},"timeline":[{"at":"recent","actor":"Alex","description":"first"}]}
                            ]}})
                        }
                        _ => {
                            assert_eq!(v["params"]["name"], "ListIssues");
                            assert_eq!(args["view"], json!({"type":"User","facet":"assigned","userId":"me"}));
                            assert_eq!(args["skip"], i - 6);
                            json!({"structuredContent":{"page":{"hasMore":i==6},"issues":[
                                {"id":format!("id{i}"),"identifier":format!("WEB-{i}"),"title":"Issue","description":"test",
                                 "comments":{"page":{"totalCount":9,"hasMore":true},"items":[{"id":"old","body":"earlier"}]},
                                 "url":"https://linear.app/o/issue/example","status":"Todo","priority":"Urgent","updatedAt":"now"}]}})
                        }
                    };
                    json!({"jsonrpc":"2.0","id":v["id"],"result":result})
                }
            };
            let content = result.to_string();
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: station-test\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{content}",content.len()).unwrap();
        }
        challenge
    });
    let job = Attempt::new(&crate::station::model::uid()).unwrap();
    let mut expected = String::new();
    let mut grant = oauth::authorize(&http, &job, |url| {
        let url = Url::parse(url).unwrap();
        let q = query(&url);
        assert_eq!(url.path(), "/authorize");
        assert_eq!(q["scope"], "read");
        assert_eq!(q["code_challenge_method"], "S256");
        expected = q["code_challenge"].clone();
        let cb = Url::parse(&q["redirect_uri"]).unwrap();
        let mut socket = TcpStream::connect(("127.0.0.1", cb.port().unwrap())).unwrap();
        write!(
            socket,
            "GET /callback?code=short%2Bcode&state={} HTTP/1.1\r\nHost: localhost\r\n\r\n",
            q["state"]
        )
        .unwrap();
        Ok(())
    })
    .unwrap();
    let (account, batch) = issues::read(&http, &grant.access_token).unwrap();
    assert_eq!(account, "org/me");
    assert_eq!(batch.len(), 2);
    assert_eq!(batch[0].0.priority, 1);
    assert_eq!(batch[0].0.last_comment, "Alex · first");
    assert_eq!(batch[1].0.last_comment, "Sam · second");
    assert_eq!(batch[0].0.comments, Some(9));
    let rows = comments::read(&http, &grant.access_token, &batch[0].0).unwrap();
    assert_eq!(json!(rows)[0]["body"], "full");
    grant.refresh(&http).unwrap();
    assert_eq!(grant.access_token, "rotated");
    assert_eq!(app.join().unwrap(), expected);
}

#[test]
fn discussion_requires_a_current_item_in_the_connected_account_before_auth() {
    crate::language::set(Some("zh-CN"));
    let home = crate::station::test_dir();
    let mut conn = db::open(&home).unwrap();
    let item = Item {
        external: "test".into(),
        title: "Issue".into(),
        ..Default::default()
    }
    .finish(LINEAR, "org/old")
    .unwrap();
    let state = FeedState {
        source: LINEAR.into(),
        account: "org/current".into(),
        oauth: true,
        ..Default::default()
    };
    db::write(&mut conn, |c| {
        db::sync(c, &state, true, &[(item.clone(), true)])
    })
    .unwrap();
    assert!(comments(&home, &conn, &item.id, "stale")
        .unwrap_err()
        .contains("任务已失效"));
    assert!(comments(&home, &conn, &item.id, &item.version)
        .unwrap_err()
        .contains("账号或任务已变化"));
    db::disconnect(&conn, LINEAR).unwrap();
    assert!(comments(&home, &conn, &item.id, &item.version)
        .unwrap_err()
        .contains("任务已失效"));
    drop(conn);
    std::fs::remove_dir_all(home).unwrap();
}

#[test]
fn cancellation_belongs_to_one_attempt() {
    let id = crate::station::model::uid();
    let job = Attempt::new(&id).unwrap();
    assert!(Attempt::new(&id).is_err());
    cancel(&crate::station::model::uid()).unwrap();
    assert!(job.check().is_ok());
    cancel(&id).unwrap();
    assert!(job.check().is_err());
}
