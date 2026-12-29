use super::{mcp::Session, Http};
use crate::station::{
    model::{clean, Item, LinearProject},
    sources::{providers::Batch, LINEAR},
};
use serde_json::{json, Value};
use std::collections::HashSet;

fn msg_bad() -> &'static str {
    crate::language::text("Incomplete Linear issues. Kept previous results.", "Linear 返回的 Issue 不完整，已保留上次结果")
}
fn msg_unsupported() -> &'static str {
    crate::language::text("Linear didn’t provide the required read-only tools. Check workspace permissions.", "Linear 未提供所需的只读工具，请检查工作区授权")
}
fn msg_pages() -> &'static str {
    crate::language::text("Linear returned duplicate or excessive pages. Kept the last complete results.", "Linear 返回了重复或过多的分页，已保留上次完整结果")
}

fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str, String> {
    v[key].as_str().filter(|s| !s.is_empty()).ok_or_else(|| msg_bad().to_owned())
}
fn text(v: &Value) -> &str {
    v.as_str()
        .or_else(|| v["text"].as_str())
        .or_else(|| v["value"].as_str())
        .unwrap_or_default()
}
fn priority(v: &Value) -> u8 {
    if let Some(n) = v.as_u64().or_else(|| v["value"].as_u64()) {
        return n.min(4) as u8;
    }
    match text(v).to_ascii_lowercase().as_str() {
        "urgent" => 1,
        "high" => 2,
        "medium" => 3,
        "low" => 4,
        _ => 0,
    }
}
fn parse(v: &Value, account: &str) -> Result<Item, String> {
    let code = field(v, "identifier")?;
    let comments = &v["comments"];
    let list = comments["items"].as_array().or_else(|| comments.as_array());
    let count = comments["page"]["totalCount"]
        .as_u64()
        .or_else(|| list.map(|rows| rows.len() as u64));
    // The nested list is oldest-first. Never present its first page as
    // the latest discussion when Linear has more than this window.
    let newest = list
        .filter(|rows| comments["page"]["hasMore"] != true && count.is_none_or(|total| total <= rows.len() as u64))
        .and_then(|rows| rows.iter().max_by_key(|c| text(&c["createdAt"])));
    let stage = v["status"]
        .as_str()
        .or_else(|| v["status"]["name"].as_str())
        .or_else(|| v["state"]["name"].as_str())
        .ok_or(msg_bad())?;
    let url = field(v, "url")?;
    if !url::Url::parse(url).is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some("linear.app")) {
        return Err(msg_bad().into());
    }
    Ok(Item {
        external: field(v, "id")?.into(),
        code: code.into(),
        title: field(v, "title")?.into(),
        body: text(&v["description"]).into(),
        url: url.into(),
        priority: priority(&v["priority"]),
        due: text(&v["dueDate"]).into(),
        updated: field(v, "updatedAt")?.into(),
        stage: stage.into(),
        linear_project: Some(LinearProject::from_issue(v)),
        project: code.rsplit_once('-').map(|(k, _)| k).unwrap_or_default().into(),
        comments: count,
        comment_id: newest.map(|c| text(&c["id"]).to_owned()).unwrap_or_default(),
        last_comment: newest.map(|c| clean(text(&c["body"]), 500)).unwrap_or_default(),
        ..Item::default()
    }
    .finish(LINEAR, account)?)
}

fn list_args(user: &str, offset: usize) -> Value {
    json!({
        "view":{"type":"User","facet":"assigned","userId":user},
        "filter":{"statusType":{"$not":["completed","canceled","duplicate"]}},
        "orderBy":"updatedAt","limit":25,"skip":offset,
        "select":{"id":true,"identifier":true,"title":true,"url":true,
            "description":{"limit":500},"status":true,"statusType":true,
            "priority":true,"dueDate":true,"updatedAt":true,
            "project":{"select":{"id":true,"name":true}},
            "comments":{"limit":3,"select":{"id":true,"body":{"limit":5},"createdAt":true}}}
    })
}

// QueryIssueActivity returns the newest entries first, up to ten issues per
// call. Match by identifier, since a response may omit or reorder issues.
fn discussions(rpc: &mut Session<'_>, tool: &str, batch: &mut Batch, account: &str) -> Result<(), String> {
    let mut incomplete: Vec<_> = batch
        .iter_mut()
        .map(|(item, _)| item)
        .filter(|i| i.comments.unwrap_or(0) > 0 && i.comment_id.is_empty())
        .collect();
    for chunk in incomplete.chunks_mut(10) {
        let ids: Vec<_> = chunk.iter().map(|i| json!({"id":i.external})).collect();
        let response = rpc.call(tool, json!({"issues":ids,"include":["comments"],"limit":1}))?;
        let results = response["results"].as_array().ok_or(msg_bad())?;
        for issue in chunk {
            let Some(entry) = results
                .iter()
                .find(|entry| entry["issue"]["identifier"] == issue.code)
                .and_then(|r| r["timeline"].as_array())
                .and_then(|rows| rows.first())
            else {
                continue;
            };
            let comment = text(&entry["description"]);
            let author = text(&entry["actor"]);
            if !comment.is_empty() {
                issue.last_comment = if author.is_empty() {
                    comment.into()
                } else {
                    format!("{author} · {comment}")
                };
                issue.comment_id = field(entry, "at")?.into();
                **issue = std::mem::take(*issue).finish(LINEAR, account)?;
            }
        }
    }
    Ok(())
}

pub(super) fn tool<'a>(tools: &'a [String], name: &str) -> Option<&'a str> {
    tools
        .iter()
        .find(|t| t.replace('_', "").eq_ignore_ascii_case(name))
        .map(String::as_str)
}

pub(super) fn identity(
    rpc: &mut Session<'_>,
    tools: &[String],
) -> Result<(String, String, bool), String> {
    // Linear also serves the earlier snake_case tool set to some workspaces.
    if let Some(name) = tool(tools, "GetCurrentUser") {
        let reply = rpc.call(
            name,
            json!({"select":{"id":true,"organization":{"select":{"id":true}}}}),
        )?;
        let viewer = reply.get("user").unwrap_or(&reply);
        let id = field(viewer, "id")?.to_owned();
        Ok((
            format!("{}/{}", field(&viewer["organization"], "id")?, id),
            id,
            false,
        ))
    } else {
        let reply = rpc.call(
            tool(tools, "GetUser").ok_or(msg_unsupported())?,
            json!({"query":"me"}),
        )?;
        let id = field(&reply, "id")?.to_owned();
        Ok((format!("mcp/{id}"), id, true))
    }
}

pub(super) fn read(http: &Http, token: &str) -> Result<(String, Batch), String> {
    let mut rpc = Session::connect(http, token)?;
    let tools = rpc.tools()?;
    let find = |s: &str| tool(&tools, s);
    let list = find("ListIssues").ok_or(msg_unsupported())?;
    let (account, user, legacy) = identity(&mut rpc, &tools)?;
    let mut seen = HashSet::new();
    let mut cursor = Value::Null;
    let mut batch = vec![];
    for _ in 0..40 {
        let args = if legacy {
            let mut arg = json!({"assignee":"me","includeArchived":false,"orderBy":"updatedAt","limit":50});
            if !cursor.is_null() {
                arg["cursor"] = cursor.clone();
            }
            arg
        } else {
            list_args(&user, seen.len())
        };
        let page = rpc.call(list, args)?;
        let rows = page["issues"].as_array().or_else(|| page.as_array()).ok_or(msg_bad())?;
        for v in rows {
            if !seen.insert(field(v, "id")?.to_owned()) {
                return Err(msg_pages().into());
            }
            let kind = text(&v["statusType"]);
            if matches!(kind, "completed" | "canceled" | "duplicate")
                || (legacy
                    && matches!(
                        text(&v["status"]).to_ascii_lowercase().as_str(),
                        "done" | "completed" | "canceled" | "cancelled" | "duplicate"
                    ))
            {
                continue;
            }
            let mut item = parse(v, &account)?;
            if legacy && item.body.contains("(truncated") {
                if let Some(name) = find("GetIssue") {
                    let full = rpc.call(name, json!({"id":item.external}))?;
                    if field(&full, "id")? != item.external {
                        return Err(msg_bad().into());
                    }
                    item.body = text(&full["description"]).into();
                    if full.get("project").is_some() || full.get("projectId").is_some() {
                        item.linear_project = Some(LinearProject::from_issue(&full));
                    }
                    item = item.finish(LINEAR, &account)?;
                }
            }
            batch.push((item, true));
        }
        let more = if legacy {
            page["hasNextPage"].as_bool().unwrap_or(false)
        } else {
            page["page"]["hasMore"].as_bool().ok_or(msg_bad())?
        };
        if !more {
            if let Some(name) = find("QueryIssueActivity") {
                discussions(&mut rpc, name, &mut batch, &account)?;
            }
            return Ok((account, batch));
        }
        if rows.is_empty() {
            return Err(msg_pages().into());
        }
        if legacy {
            cursor = Value::String(field(&page, "cursor")?.to_owned());
        }
    }
    Err(msg_pages().into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recognizes_both_issue_shapes_and_does_not_trust_non_linear_links() {
        let mut v = json!({"id":"id","identifier":"WEB-4","title":"Fix","description":"body",
            "url":"https://linear.app/example/issue/WEB-4","status":"Todo","priority":"High",
            "dueDate":"2026-12-30","updatedAt":"now","comments":{"page":{"totalCount":6},"items":[
            {"id":"b","body":"recent","createdAt":"2"},{"id":"a","body":"earlier","createdAt":"1"}]}});
        let item = parse(&v, "org/u").unwrap();
        assert!(item.last_comment.is_empty());
        v["comments"]["page"]["totalCount"] = json!(2);
        assert_eq!(parse(&v, "org/u").unwrap().last_comment, "recent");
        assert_eq!(item.comments, Some(6));
        assert_eq!(item.project, "WEB");
        assert!(item.linear_project.unwrap().id.is_empty());
        assert_eq!(
            list_args("me", 0)["select"]["project"],
            json!({"select":{"id":true,"name":true}})
        );
        v["project"] = json!({"id":"web-a","name":"前台"});
        let a = parse(&v, "org/u").unwrap();
        assert_eq!(a.project, "WEB");
        assert_eq!(a.linear_project.as_ref().unwrap().name, "前台");
        v["project"] = json!("前台");
        v["projectId"] = json!("web-a");
        let b = parse(&v, "org/u").unwrap();
        assert_eq!(a.linear_project, b.linear_project);
        v["projectId"] = json!("web-b");
        let moved = parse(&v, "org/u").unwrap();
        assert_eq!(moved.id, b.id);
        assert_ne!(moved.version, b.version);
        assert_eq!(item.priority, 2);
        v["priority"] = json!({"value":1,"name":"Urgent"});
        assert_eq!(parse(&v, "org/u").unwrap().priority, 1);
        v["url"] = json!("https://other.invalid/issue");
        assert!(parse(&v, "org/u").is_err());
        assert_eq!(list_args("me", 50)["skip"], 50);
    }
}
