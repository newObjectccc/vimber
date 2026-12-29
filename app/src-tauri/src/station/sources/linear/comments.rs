//! Discussion is read on demand. Do not put comment bodies or signed image
//! URLs into inbox snapshots, version fingerprints or workflow documents.
use super::{http::Client, issues, mcp::Session, Http, Item};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn msg_invalid() -> &'static str {
    crate::language::text("Incomplete Linear comments. Retry or view the original.", "Linear 评论不完整，请重试或查看原文")
}
fn msg_changed() -> &'static str {
    crate::language::text("Linear account or issue changed. Refresh the list.", "Linear 账号或 Issue 已变化，请刷新列表")
}
fn msg_large() -> &'static str {
    crate::language::text("Discussion too long. View the original in Linear.", "讨论过长，请在 Linear 原文查看")
}
const MAX_PAGES: usize = 80;
const PAGE: usize = 25;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Comment {
    id: String,
    parent_id: String,
    author: String,
    created_at: String,
    body: String,
    quoted_text: String,
    resolved: bool,
    url: String,
}

fn required(value: &Value) -> Result<&str, String> {
    value
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| msg_invalid().into())
}

#[derive(Default)]
struct Thread {
    rows: Vec<Comment>,
    index: HashMap<String, usize>,
    bytes: usize,
}

impl Thread {
    fn push(&mut self, row: &Value, parent: Option<&str>) -> Result<(), String> {
        let id = required(&row["id"])?;
        let parent_id = parent
            .or_else(|| row["parentId"].as_str())
            .unwrap_or_default();
        if id == parent_id {
            return Err(msg_invalid().into());
        }
        // Some providers include replies both in the flat list and under
        // their root. Keep the relationship, regardless of arrival order.
        if let Some(&index) = self.index.get(id) {
            let old = &mut self.rows[index];
            if old.parent_id.is_empty() == parent_id.is_empty() {
                return Err(msg_invalid().into());
            }
            if !parent_id.is_empty() {
                old.parent_id = parent_id.into();
            }
            return Ok(());
        }
        let body = row["body"]
            .as_str()
            .or_else(|| row["body"]["text"].as_str())
            .or_else(|| row["body"]["value"].as_str())
            .ok_or(msg_invalid())?;
        let author = [
            &row["author"]["name"],
            &row["authorName"],
            &row["author"],
            &row["user"]["name"],
            &row["botActor"]["name"],
        ]
        .into_iter()
        .filter_map(Value::as_str)
        .find(|s| !s.trim().is_empty())
        .unwrap_or(crate::language::text("Unknown user", "未知用户"));
        let url = row["url"].as_str().unwrap_or_default();
        let quoted = row["quotedText"].as_str().unwrap_or_default();
        let created = required(&row["createdAt"])?;
        self.bytes += id.len()
            + parent_id.len()
            + body.len()
            + quoted.len()
            + url.len()
            + author.len()
            + created.len();
        if self.bytes > 8 * 1024 * 1024 || self.rows.len() >= 5000 {
            return Err(msg_large().into());
        }
        self.index.insert(id.into(), self.rows.len());
        self.rows.push(Comment {
            id: id.into(),
            parent_id: parent_id.into(),
            author: author.into(),
            created_at: created.into(),
            body: body.into(),
            quoted_text: quoted.into(),
            resolved: row["isResolved"] == true || row["resolvedAt"].is_string(),
            url: if url::Url::parse(url).is_ok_and(|u| {
                u.scheme() == "https"
                    && u.host_str() == Some("linear.app")
                    && u.port().is_none()
                    && u.username().is_empty()
                    && u.password().is_none()
            }) {
                url.into()
            } else {
                String::new()
            },
        });
        Ok(())
    }
}

pub(super) fn read(http: &Http, token: &str, item: &Item) -> Result<Vec<Comment>, String> {
    let mut rpc = Session::connect(http, token)?;
    let tools = rpc.tools()?;
    let (account, user, _) = issues::identity(&mut rpc, &tools)?;
    if account != item.account {
        return Err(msg_changed().into());
    }
    if let Some(tool) = issues::tool(&tools, "RetrieveEntities") {
        return retrieve(item, &user, |args| rpc.call(tool, args));
    }
    let name = issues::tool(&tools, "ListComments")
        .ok_or(crate::language::text("This Linear service can’t retrieve all comments. See the original.", "当前 Linear 服务不支持读取完整评论，请查看原文"))?;
    cursors(item, |cursor| {
        let mut args = json!({"issueId":item.external,"limit":50});
        if let Some(after) = cursor {
            args["cursor"] = json!(after);
        }
        let page = rpc.call(name, args)?;
        let next = if page["hasNextPage"] == true {
            Some(required(&page["cursor"])?.to_owned())
        } else {
            None
        };
        let rows = page
            .get("comments")
            .unwrap_or(&page)
            .as_array()
            .ok_or(msg_invalid())?;
        Ok((rows.clone(), next))
    })
}

// A window must be contiguous. Do not silently present one page as the
// whole discussion if a comment was added or deleted during pagination.
fn window(list: &Value, offset: usize) -> Result<(&[Value], usize), String> {
    if let Some(rows) = list.as_array().filter(|_| offset == 0) {
        return Ok((rows, rows.len()));
    }
    let rows = list["items"].as_array().ok_or(msg_invalid())?;
    let page = &list["page"];
    let total = page["totalCount"].as_u64().ok_or(msg_invalid())? as usize;
    let end = offset + rows.len();
    if page["offset"] != offset
        || page["count"] != rows.len()
        || end > total
        || page["hasMore"] != (end < total)
        || (rows.is_empty() && end < total)
    {
        return Err(msg_invalid().into());
    }
    Ok((rows, total))
}

fn retrieve(
    item: &Item,
    user: &str,
    mut fetch: impl FnMut(Value) -> Result<Value, String>,
) -> Result<Vec<Comment>, String> {
    let mut thread = Thread::default();
    let fields = json!({"id":true, "body":true, "createdAt":true, "author":true, "authorName":true,
                        "quotedText":true, "url":true, "isResolved":true});
    let mut pages = 0;
    let mut page = |offset: usize, limit: usize, reply_offset: usize| {
        pages += 1;
        if pages > MAX_PAGES {
            return Err(msg_large().to_owned());
        }
        let mut select = fields.clone();
        select["replies"] = json!({"select":fields});
        if reply_offset != 0 {
            select["replies"]["offset"] = json!(reply_offset);
            select["replies"]["limit"] = json!(PAGE);
        }
        let mut result = fetch(json!({
            "entities":[{"type":"Issue","id":item.external}],
            "selectByType":{"Issue":{"id":true,"identifier":true,"statusType":true,"assignee":{"select":{"id":true}},
                "comments":{"offset":offset,"limit":limit,"select":select}}}
        }))?;
        let issue = result
            .get_mut("entities")
            .and_then(Value::as_array_mut)
            .filter(|items| items.len() == 1)
            .and_then(|items| items.first_mut())
            .ok_or(msg_invalid())?;
        if issue["id"] != item.external
            || issue["identifier"] != item.code
            || issue["assignee"]["id"] != user
            || issue["trashed"] == true
            || matches!(
                issue["statusType"].as_str(),
                Some("completed" | "canceled" | "duplicate")
            )
        {
            return Err(msg_changed().into());
        }
        Ok(issue["comments"].take())
    };
    let mut offset = 0;
    let mut expected = None;
    loop {
        let list = page(offset, PAGE, 0)?;
        let (rows, total) = window(&list, offset)?;
        if expected.replace(total).is_some_and(|n| n != total) {
            return Err(msg_invalid().into());
        }
        for row in rows {
            thread.push(row, None)?;
            let id = required(&row["id"])?;
            let (replies, count) = window(&row["replies"], 0)?;
            for reply in replies {
                thread.push(reply, Some(id))?;
            }
            // A capped nested field is resumed on this one root only.
            let mut at = replies.len();
            while at < count {
                let list = page(offset, 1, at)?;
                let (roots, n) = window(&list, offset)?;
                if n != total || roots.len() != 1 || roots[0]["id"] != id {
                    return Err(msg_invalid().into());
                }
                let (more, current) = window(&roots[0]["replies"], at)?;
                if current != count {
                    return Err(msg_invalid().into());
                }
                for reply in more {
                    thread.push(reply, Some(id))?;
                }
                at += more.len();
            }
            offset += 1;
        }
        if offset == total {
            return Ok(thread.rows);
        }
    }
}

fn cursors(
    item: &Item,
    mut fetch: impl FnMut(Option<&str>) -> Result<(Vec<Value>, Option<String>), String>,
) -> Result<Vec<Comment>, String> {
    let mut thread = Thread::default();
    let mut seen = HashSet::new();
    let mut after = None;
    for _ in 0..MAX_PAGES {
        let (rows, next) = fetch(after.as_deref())?;
        for row in &rows {
            if row["issueId"]
                .as_str()
                .is_some_and(|id| id != item.external)
            {
                return Err(msg_changed().into());
            }
            thread.push(row, None)?;
        }
        let Some(cursor) = next else {
            return Ok(thread.rows);
        };
        if rows.is_empty() || !seen.insert(cursor.clone()) {
            return Err(msg_invalid().into());
        }
        after = Some(cursor);
    }
    Err(msg_large().into())
}

// Existing personal-token feeds have a separate credential and GraphQL path.
pub(super) fn graphql(client: &Client, item: &Item) -> Result<Vec<Comment>, String> {
    const QUERY: &str = r#"query Discussion($id: String!, $after: String) {
      viewer { id organization { id } }
      issue(id:$id) { id assignee { id } state { type }
        comments(first:50,after:$after) {
          nodes { id parentId body createdAt user { name } quotedText resolvedAt url }
          pageInfo { hasNextPage endCursor }
        }
      }
    }"#;
    cursors(item, |after| {
        let data = client.graphql(QUERY, json!({"id":item.external, "after":after}))?;
        let user = required(&data["viewer"]["id"])?;
        let org = required(&data["viewer"]["organization"]["id"])?;
        let issue = &data["issue"];
        if item.account != format!("{org}/{user}")
            || issue["id"] != item.external
            || issue["assignee"]["id"] != user
            || matches!(
                issue["state"]["type"].as_str(),
                Some("completed" | "canceled")
            )
        {
            return Err(msg_changed().into());
        }
        let page = &issue["comments"];
        let next = if page["pageInfo"]["hasNextPage"].as_bool().ok_or(msg_invalid())? {
            Some(required(&page["pageInfo"]["endCursor"])?.to_owned())
        } else {
            None
        };
        Ok((page["nodes"].as_array().ok_or(msg_invalid())?.clone(), next))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn item() -> Item {
        Item {
            account: "org/me".into(),
            external: "id".into(),
            code: "APP-1".into(),
            ..Item::default()
        }
    }
    fn root(id: &str) -> Value {
        json!({"id":id,"body":"全文","createdAt":"2026-12-28T00:00:00Z","author":{"name":"A"},"replies":[]})
    }
    fn part(at: usize, total: usize, rows: Vec<Value>) -> Value {
        json!({"page":{"offset":at,"totalCount":total,"count":rows.len(),"hasMore":at+rows.len()<total},"items":rows})
    }
    fn issue(comments: Value) -> Value {
        json!({"entities":[{"id":"id","identifier":"APP-1","assignee":{"id":"me"},"comments":comments}]})
    }

    #[test]
    fn reads_unclipped_bodies_and_follows_root_and_reply_windows() {
        let body = [
            "完整 **Markdown**".repeat(80),
            "\n![截图](https://uploads.linear.app/fixture)".repeat(6),
        ]
        .concat();
        let mut first = root("root");
        first["body"] = json!(body);
        first["isResolved"] = json!(true);
        first["replies"] = part(0, 2, vec![root("reply1")]);
        let mut calls = 0;
        let rows = retrieve(&item(), "me", |args| {
            assert_eq!(args["entities"], json!([{"type":"Issue","id":"id"}]));
            let comments = &args["selectByType"]["Issue"]["comments"];
            assert_eq!(comments["select"]["body"], true);
            assert_eq!(comments["select"]["replies"]["select"]["body"], true);
            calls += 1;
            Ok(match calls {
                1 => issue(part(0, 2, vec![first.clone()])),
                2 => {
                    assert_eq!(comments["limit"], 1);
                    assert_eq!(comments["select"]["replies"]["offset"], 1);
                    first["replies"] = part(1, 2, vec![root("reply2")]);
                    issue(part(0, 2, vec![first.clone()]))
                }
                3 => {
                    assert_eq!(comments["offset"], 1);
                    issue(part(1, 2, vec![root("second")]))
                }
                _ => unreachable!(),
            })
        })
        .unwrap();
        assert_eq!(calls, 3);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0].body, body);
        assert!(rows[0].resolved);
        assert_eq!(rows[1].parent_id, "root");
        assert_eq!(rows[2].parent_id, "root");
        assert_eq!(rows[3].author, "A");
    }

    #[test]
    fn malformed_pages_and_wrong_or_changed_issues_do_not_masquerade_as_complete() {
        let mut wrong = issue(json!([]));
        wrong["entities"][0]["id"] = json!("other");
        assert!(retrieve(&item(), "me", |_| Ok(wrong.clone())).is_err());
        assert!(retrieve(&item(), "other", |_| Ok(issue(json!([])))).is_err());
        assert!(retrieve(&item(), "me", |_| Ok(json!({"entities":[]}))).is_err());
        for list in [
            part(0, 2, vec![]),
            part(0, 2, vec![root("x")]),
            json!([root("x"), root("x")]),
        ] {
            assert!(retrieve(&item(), "me", |_| Ok(issue(list.clone()))).is_err());
        }
        assert!(retrieve(&item(), "me", |_| Ok(issue(part(0, 0, vec![]))))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn cursor_sources_preserve_reply_links_and_reject_loops_or_foreign_rows() {
        let mut reply = root("reply");
        reply["parentId"] = json!("first");
        reply["url"] = json!("https://example.invalid/#comment-12");
        let rows = cursors(&item(), |after| {
            Ok(match after {
                None => (vec![root("first")], Some("next".into())),
                Some("next") => (vec![reply.clone()], None),
                _ => unreachable!(),
            })
        })
        .unwrap();
        assert_eq!(rows[1].parent_id, "first");
        assert!(rows[1].url.is_empty());
        reply["issueId"] = json!("wrong");
        assert!(cursors(&item(), |_| Ok((vec![reply.clone()], None))).is_err());
        assert!(cursors(&item(), |after| Ok((
            vec![root(after.unwrap_or("a"))],
            Some("x".into())
        )))
        .is_err());
    }
}
