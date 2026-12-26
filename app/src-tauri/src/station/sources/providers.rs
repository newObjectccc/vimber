use super::http::Client;
use super::{files, FeedState, Item, FEISHU, LINEAR, OUTLOOK};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;

pub(super) type Batch = Vec<(Item, bool)>;
const FORMAT: &str = "来源返回的数据格式不完整，本次未覆盖本地列表";
const PAGES: &str = "分页异常或条目过多，请缩小来源范围";

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_owned()
}
fn required(v: &Value) -> Result<&str, String> {
    v.as_str().filter(|v| !v.is_empty()).ok_or(FORMAT.into())
}
fn list(v: &Value) -> Result<&Vec<Value>, String> {
    v.as_array().ok_or(FORMAT.into())
}
fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or(FORMAT.into())
}
fn component(id: &str) -> Result<String, String> {
    if id.is_empty() || id == "." || id == ".." || id.len() > 2048 {
        return Err("来源 ID 无效".into());
    }
    Ok(url::form_urlencoded::byte_serialize(id.as_bytes()).collect())
}

pub(super) fn identity(http: &Client, source: &str) -> Result<String, String> {
    Ok(match source {
        LINEAR => {
            let v = http.graphql("query Owner { viewer { id organization { id } } }", json!({}))?;
            format!(
                "{}/{}",
                required(&v["viewer"]["organization"]["id"])?,
                required(&v["viewer"]["id"])?
            )
        }
        OUTLOOK => required(&http.get("me", &[("$select", "id")])?["id"])?.to_owned(),
        FEISHU => {
            let v = http.feishu("authen/v1/user_info", &[])?;
            format!("{}/{}", required(&v["tenant_key"])?, required(&v["open_id"])?)
        }
        _ => return Err("未知来源".into()),
    })
}

const ISSUE_FIELDS: &str =
    "id identifier title description url priority updatedAt team { key } state { type } assignee { id }";
fn issue(v: &Value, account: &str) -> Result<Item, String> {
    let state = required(&v["state"]["type"])?;
    if matches!(state, "completed" | "canceled") || account.rsplit('/').next() != v["assignee"]["id"].as_str() {
        return Err("Linear 任务已关闭或改派，请重新同步".into());
    }
    Item {
        external: s(&v["id"]),
        code: s(&v["identifier"]),
        title: s(&v["title"]),
        body: s(&v["description"]),
        url: s(&v["url"]),
        priority: v["priority"].as_f64().unwrap_or(0.) as u8,
        updated: s(&v["updatedAt"]),
        project: s(&v["team"]["key"]),
        ..Item::default()
    }
    .finish(LINEAR, account)
}

fn linear(http: &Client, account: &str) -> Result<Batch, String> {
    let query = r#"query Mine($after: String) {
      viewer {
        assignedIssues(first: 100, after: $after, filter: {state: {type: {nin: ["completed", "canceled"]}}}) {
          nodes { FIELDS }
          pageInfo { hasNextPage endCursor }
        }
      }
    }"#
    .replace("FIELDS", ISSUE_FIELDS);
    let mut after = Value::Null;
    let mut seen = HashSet::new();
    let mut out = vec![];
    for _ in 0..30 {
        let data = http.graphql(&query, json!({"after":after}))?;
        let page = &data["viewer"]["assignedIssues"];
        for v in list(&page["nodes"])? {
            out.push((issue(v, account)?, true));
        }
        if !flag(&page["pageInfo"]["hasNextPage"])? {
            return Ok(out);
        }
        after = page["pageInfo"]["endCursor"].clone();
        if !seen.insert(required(&after)?.to_owned()) {
            break;
        }
    }
    Err(PAGES.into())
}

const SELECT: &str = "id,subject,bodyPreview,importance,webLink,conversationId,flag,lastModifiedDateTime";
fn mail(v: &Value, account: &str) -> Result<(Item, bool), String> {
    let active = v.get("@removed").is_none() && v["flag"]["flagStatus"] == "flagged";
    // Never persist bodies or metadata for non-flagged messages.
    let mut item = Item {
        external: s(&v["id"]),
        title: "（无主题）".into(),
        ..Item::default()
    };
    if active {
        if let Some(t) = v["subject"].as_str().filter(|v| !v.trim().is_empty()) {
            item.title = t.into();
        }
        item.body = s(&v["bodyPreview"]);
        item.url = s(&v["webLink"]);
        item.code = "Outlook".into();
        item.priority = if v["importance"] == "high" { 2 } else { 0 };
        item.updated = s(&v["lastModifiedDateTime"]);
        item.thread = s(&v["conversationId"]);
    }
    Ok((item.finish(OUTLOOK, account)?, active))
}

fn outlook(http: &Client, state: &mut FeedState) -> Result<Batch, String> {
    let mut page = if state.cursor.is_empty() {
        http.endpoint(
            &format!("me/mailFolders/{}/messages/delta", component(&state.folder)?),
            &[("$select", SELECT)],
        )?
    } else {
        state.cursor.clone()
    };
    let mut seen = HashSet::new();
    let mut out = vec![];
    for _ in 0..10 {
        if !seen.insert(page.clone()) {
            return Err(PAGES.into());
        }
        let response = http.get(&page, &[])?;
        for message in list(&response["value"])? {
            out.push(mail(message, &state.account)?);
        }
        if let Some(delta) = response.get("@odata.deltaLink") {
            state.cursor = http.endpoint(required(delta)?, &[])?;
            state.more = false;
            return Ok(out);
        }
        page = http.endpoint(required(&response["@odata.nextLink"])?, &[])?;
    }
    // Large mailboxes continue in bounded batches. Advance only after commit.
    state.cursor = page;
    state.more = true;
    Ok(out)
}

fn task(v: &Value, account: &str) -> Result<Item, String> {
    if !matches!(v["completed_at"].as_str(), None | Some("0" | "")) {
        return Err("飞书任务已完成，请重新同步".into());
    }
    Item {
        external: s(&v["guid"]),
        code: s(&v["task_id"]),
        title: s(&v["summary"]),
        body: s(&v["description"]),
        url: s(&v["url"]),
        updated: s(&v["updated_at"]),
        ..Item::default()
    }
    .finish(FEISHU, account)
}

fn feishu(http: &Client, account: &str) -> Result<Batch, String> {
    let mut out = vec![];
    let mut seen = HashSet::new();
    let mut token = String::new();
    for _ in 0..30 {
        let mut params = vec![("type", "my_tasks"), ("completed", "false"), ("page_size", "100")];
        if !token.is_empty() {
            params.push(("page_token", &token));
        }
        let v = http.feishu("task/v2/tasks", &params)?;
        let more = flag(&v["has_more"])?;
        if v["items"].is_null() && !more && out.is_empty() {
            return Ok(out);
        }
        for t in list(&v["items"])? {
            out.push((task(t, account)?, true));
        }
        if !more {
            return Ok(out);
        }
        token = required(&v["page_token"])?.into();
        if !seen.insert(token.clone()) {
            break;
        }
    }
    Err(PAGES.into())
}

pub(super) fn fetch(http: &Client, state: &mut FeedState) -> Result<Batch, String> {
    match state.source.as_str() {
        LINEAR => linear(http, &state.account),
        OUTLOOK => outlook(http, state),
        FEISHU => feishu(http, &state.account),
        _ => Err("未知来源".into()),
    }
}

pub(super) fn one(http: &Client, old: &Item) -> Result<Item, String> {
    let account = identity(http, &old.source)?;
    if account != old.account {
        return Err("来源账号已改变，已暂停".into());
    }
    let id = component(&old.external)?;
    let item = match old.source.as_str() {
        LINEAR => {
            let query = "query Original($id: String!) { issue(id: $id) { FIELDS } }".replace("FIELDS", ISSUE_FIELDS);
            let v = http.graphql(&query, json!({"id":old.external}))?;
            issue(&v["issue"], &account)?
        }
        OUTLOOK => {
            let v = http.get(&format!("me/messages/{id}"), &[("$select", SELECT)])?;
            let (item, active) = mail(&v, &account)?;
            if !active {
                return Err("邮件旗标已取消，请核对原邮件".into());
            }
            item
        }
        FEISHU => {
            let v = http.feishu(&format!("task/v2/tasks/{id}"), &[])?;
            task(&v["task"], &account)?
        }
        _ => return Err("未知来源".into()),
    };
    if item.id != old.id {
        return Err("返回的任务与派发时不符".into());
    }
    Ok(item)
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalFeed {
    api: u32,
    account: String,
    items: Vec<LocalItem>,
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalItem {
    id: String,
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    project: String,
    #[serde(default)]
    priority: u8,
    #[serde(default)]
    url: String,
    #[serde(default)]
    updated: String,
}

pub(super) fn local(home: &Path, source: &str) -> Result<(String, Batch), String> {
    let feed: LocalFeed = serde_json::from_str(&files::feed(home, source)?)
        .map_err(|e| format!("任务文件格式错误，请检查第 {} 行", e.line()))?;
    if feed.api != 1 || feed.account.trim().is_empty() || feed.account.len() > 200 || feed.items.len() > 2000 {
        return Err("任务文件应使用 api 1、非空账号，最多 2000 条".into());
    }
    let mut ids = HashSet::new();
    let mut out = vec![];
    for input in feed.items {
        if !ids.insert(input.id.clone()) || input.priority > 4 {
            return Err("任务文件包含重复 ID 或无效的优先级".into());
        }
        let item = Item {
            external: input.id.clone(),
            code: input.id,
            title: input.title,
            body: input.body,
            project: input.project,
            priority: input.priority,
            url: input.url,
            updated: input.updated,
            ..Item::default()
        }
        .finish(source, &feed.account)?;
        out.push((item, true));
    }
    Ok((feed.account, out))
}
