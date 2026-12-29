//! The host supplies a single read-only transport to a headless guest. Only
//! complete, validated snapshots are published. The guest never owns a token,
//! filesystem path, source namespace, local task ID, or dispatch capability.
pub(super) mod attachments;
use super::{db, files, model::*, require_driver, sources};
use crate::{
    plugin_store::extensions::{self, Active, Binding},
    Core,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
pub(crate) use sources::account::Credentials;
use std::{
    collections::{HashMap, HashSet},
    sync::{mpsc, LazyLock, Mutex},
    time::Duration,
};
use tauri::ipc::Channel;

fn msg_invalid() -> &'static str {
    crate::language::text("Invalid source response. Kept previous results.", "来源返回格式有误，已保留上次结果")
}
fn msg_timeout() -> &'static str {
    crate::language::text("Source closed or timed out. Kept previous results.", "来源已关闭或响应超时，已保留上次结果")
}
fn msg_limit() -> &'static str {
    crate::language::text("Source data exceeds the limit. Kept previous results.", "来源数据超过限制，已保留上次结果")
}
fn msg_mismatch() -> &'static str {
    crate::language::text("Source or account changed. Disconnect and reconnect.", "来源或账号已变化，请断开后再连接")
}
type Pending = HashMap<String, mpsc::Sender<Value>>;
static WAITERS: LazyLock<Mutex<Pending>> = LazyLock::new(Default::default);

pub(crate) fn reply(ticket: &str, result: Value) -> Result<(), String> {
    WAITERS
        .lock()
        .map_err(|_| msg_timeout())?
        .remove(ticket)
        .ok_or(msg_timeout())?
        .send(result)
        .map_err(|_| msg_timeout().into())
}

fn turn(channel: &Channel<Value>, start: bool, data: Value) -> Result<Value, String> {
    let ticket = uid();
    let (tx, rx) = mpsc::channel();
    WAITERS
        .lock()
        .map_err(|_| msg_timeout())?
        .insert(ticket.clone(), tx);
    let response = channel
        .send(json!({"ticket":ticket,"start":start,"data":data}))
        .map_err(|_| msg_timeout())
        .and_then(|_| {
            rx.recv_timeout(Duration::from_secs(12))
                .map_err(|_| msg_timeout())
        });
    WAITERS.lock().map_err(|_| msg_timeout())?.remove(&ticket);
    response.map_err(str::to_owned)
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
struct Comment {
    id: String,
    parent_id: String,
    author: String,
    created_at: String,
    body: String,
    quoted_text: String,
    resolved: bool,
    url: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
struct Entry {
    external: String,
    code: String,
    title: String,
    body: String,
    url: String,
    priority: u8,
    stage: String,
    due: String,
    updated: String,
    project: String,
    group: Option<LinearProject>,
    comments: Option<u64>,
    last_comment: String,
    comment_id: String,
    discussion: Option<Vec<Comment>>,
    attachments: Option<Vec<attachments::Link>>,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Step {
    Error {
        error: String,
    },
    Read {
        call: String,
        args: Value,
    },
    Batch {
        account: Option<String>,
        items: Vec<Entry>,
    },
    Done {
        done: bool,
    },
}

#[derive(Default)]
struct Batch {
    account: String,
    items: Vec<(Item, bool)>,
    threads: Vec<(String, String, String)>,
    links: Vec<(String, String, String)>,
    seen: HashSet<String>,
}

fn valid(s: &str, max: usize) -> bool {
    !s.trim().is_empty()
        && s.len() <= max
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}

// External replies may arrive before their parent. Resolve every path to a
// visible root once and reject orphaned/cyclic trees before touching storage.
fn prepare_discussion(discussion: &mut [Comment]) -> Result<(), String> {
    let mut parents = HashMap::new();
    let mut times = HashMap::new();
    for post in discussion.iter_mut() {
        if !valid(&post.id, 128)
            || parents
                .insert(post.id.clone(), post.parent_id.clone())
                .is_some()
            || post.body.len() > 131072
            || !valid(&post.created_at, 128)
        {
            return Err(msg_invalid().into());
        }
        let time = time::OffsetDateTime::parse(
            &post.created_at,
            &time::format_description::well_known::Rfc3339,
        )
        .map_err(|_| msg_invalid())?;
        times.insert(post.id.clone(), time);
        post.author = clean(&post.author, 128);
        post.url.clear();
    }
    for post in discussion.iter_mut().filter(|c| !c.parent_id.is_empty()) {
        let mut branch = Vec::new();
        let mut root = post.parent_id.clone();
        loop {
            let parent = parents.get(&root).ok_or(msg_invalid())?;
            if parent.is_empty() {
                break;
            }
            if branch.len() >= parents.len() {
                return Err(msg_invalid().into());
            }
            branch.push(root);
            root = parent.clone();
        }
        for id in branch {
            parents.insert(id, root.clone());
        }
        post.parent_id = root;
    }
    // Text order disagrees with instant order for different UTC offsets.
    discussion.sort_by(|a, b| {
        times[&a.id]
            .cmp(&times[&b.id])
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(())
}

impl Batch {
    fn push(&mut self, source: &Active, e: Entry) -> Result<(), String> {
        if self.items.len() >= 2000 {
            return Err(msg_limit().into());
        }
        if !valid(&e.external, 2048)
            || !self.seen.insert(e.external.clone())
            || e.priority > 4
            || !valid(&e.title, 8192)
            || !valid(&e.code, 256)
        {
            return Err(msg_invalid().into());
        }
        // A team is a permission boundary. Never let display cleanup collapse
        // two distinct grants into the same key or the ungrouped range.
        if !e.project.is_empty() && (!valid(&e.project, 400) || clean(&e.project, 100) != e.project)
        {
            return Err(crate::language::text("Source permission groups require 1–100 characters without leading or trailing spaces or control characters", "来源的权限分组需为 1 到 100 字且不含首尾空白或控制字符").into());
        }
        let linear = source.source == "linear.mine";
        let mut item = Item {
            external: e.external,
            code: e.code,
            title: e.title,
            body: e.body,
            url: e.url,
            priority: e.priority,
            stage: e.stage,
            due: e.due,
            updated: e.updated,
            project: e.project,
            comments: e.comments,
            last_comment: e.last_comment,
            comment_id: e.comment_id,
            ..Item::default()
        };
        if let Some(group) = e.group {
            if !source.capabilities.iter().any(|c| c == "projects") {
                return Err(msg_invalid().into());
            }
            let group = LinearProject {
                id: clean(&group.id, 128).replace(['\n', '\t'], " "),
                name: clean(&group.name, 300).replace(['\n', '\t'], " "),
            };
            if linear {
                item.linear_project = Some(group)
            } else {
                item.group = Some(group)
            }
        }
        if linear
            && (!url::Url::parse(&item.url).is_ok_and(|u| {
                u.scheme() == "https"
                    && u.host_str() == Some("linear.app")
                    && u.username().is_empty()
                    && u.password().is_none()
            }) || item.linear_project.is_none())
        {
            return Err(msg_invalid().into());
        }
        // Third-party comment counters are derived from the validated thread.
        if !linear {
            item.comments = source
                .capabilities
                .iter()
                .any(|s| s == "comments")
                .then_some(0);
            item.last_comment.clear();
            item.comment_id.clear();
        }
        let mut thread = None;
        if let Some(mut discussion) = e.discussion {
            if linear
                || !source.capabilities.iter().any(|c| c == "comments")
                || discussion.len() > 1000
            {
                return Err(msg_invalid().into());
            }
            prepare_discussion(&mut discussion)?;
            item.comments = Some(discussion.len() as u64);
            if let Some(last) = discussion.last() {
                item.comment_id = last.id.clone();
                item.last_comment = last.body.clone();
            }
            let raw = serde_json::to_string(&discussion).map_err(|_| msg_invalid())?;
            item.discussion_version = digest(&raw);
            thread = Some(raw);
        }
        let links = if let Some(links) = e.attachments {
            attachments::prepare(source, &mut item, links)?
        } else {
            None
        };
        let item = item.finish(&source.source, &self.account)?;
        if let Some(data) = links {
            self.links
                .push((item.id.clone(), item.version.clone(), data));
        }
        if let Some(raw) = thread {
            self.threads
                .push((item.id.clone(), item.version.clone(), raw))
        }
        self.items.push((item, true));
        Ok(())
    }

    fn publish(
        &self,
        conn: &mut Connection,
        source: &Active,
        has_input: bool,
    ) -> Result<Value, String> {
        let previous = db::feed(conn, &source.source)?;
        let replacing = previous
            .as_ref()
            .is_some_and(|p| p.source_instance != source.instance);
        if !replacing && previous.as_ref().is_some_and(|p| p.account != self.account) {
            return Err(msg_mismatch().into());
        }
        let state = FeedState {
            source: source.source.clone(),
            source_instance: source.instance.clone(),
            access_id: previous
                .filter(|p| !replacing && !p.access_id.is_empty())
                .map(|p| p.access_id)
                .unwrap_or_else(uid),
            account: self.account.clone(),
            folder: if has_input {
                "snapshot".into()
            } else {
                String::new()
            },
            at: crate::poll::now_ms(),
            ..Default::default()
        };
        db::write(conn, |c| {
            if replacing {
                db::disconnect(c, &source.source)?;
            }
            c.execute(
                "DELETE FROM source_threads WHERE item IN (SELECT id FROM items WHERE source=?1)",
                [&source.source],
            )
            .map_err(|_| msg_invalid())?;
            c.execute(
                "DELETE FROM source_links WHERE item IN (SELECT id FROM items WHERE source=?1)",
                [&source.source],
            )
            .map_err(|_| msg_invalid())?;
            db::sync(c, &state, true, &self.items)?;
            for (id, version, data) in &self.links {
                c.execute(
                    "INSERT INTO source_links(item,version,data) VALUES (?1,?2,?3)",
                    params![id, version, data],
                )
                .map_err(|_| msg_invalid())?;
            }
            for (id, version, text) in &self.threads {
                c.execute(
                    "INSERT INTO source_threads(item,version,data) VALUES (?1,?2,?3)",
                    params![id, version, text],
                )
                .map_err(|_| msg_invalid())?;
            }
            Ok(json!({"count":self.items.len()}))
        })
    }
}

fn collect(
    source: &Active,
    initial: Value,
    account: Option<&str>,
    mut exchange: impl FnMut(bool, Value) -> Result<Value, String>,
    mut read: impl FnMut(&str, Value) -> Result<Value, String>,
) -> Result<Batch, String> {
    let mut batch = Batch {
        account: account.unwrap_or_default().into(),
        ..Default::default()
    };
    let mut emitted = false;
    let mut data = initial;
    let mut bytes = 0;
    for i in 0..512 {
        let result = exchange(i == 0, data)?;
        bytes += result.to_string().len();
        if bytes > 32 * 1024 * 1024 {
            return Err(msg_limit().into());
        }
        match serde_json::from_value::<Step>(result).map_err(|_| msg_invalid())? {
            Step::Error { error } => return Err(crate::tr_format!("Source script · {}", "来源脚本 · {}", clean(&error, 200))),
            Step::Read { call, args } => {
                if account.is_none() || !args.is_object() {
                    return Err(msg_invalid().into());
                }
                data = read(&call, args)?;
            }
            Step::Batch {
                account: claimed,
                items,
            } => {
                if let Some(id) = claimed {
                    if account.is_some()
                        || !valid(&id, 512)
                        || (!batch.account.is_empty() && id != batch.account)
                    {
                        return Err(msg_mismatch().into());
                    }
                    batch.account = id;
                }
                if batch.account.is_empty() {
                    return Err(msg_invalid().into());
                }
                for item in items {
                    batch.push(source, item)?
                }
                emitted = true;
                data = Value::Null;
            }
            Step::Done { done: true } if emitted => return Ok(batch),
            _ => return Err(msg_invalid().into()),
        }
    }
    Err(msg_limit().into())
}

// Graph can report several changes to a message within one delta window.
// Only the last state counts. Preserve native removals, dates, URLs, thread
// identifiers and content. A mapping cannot invent or drop a single row.
fn map_headers(
    source: &Active,
    account: &str,
    mut rows: Vec<(Item, bool)>,
    exchange: impl FnMut(bool, Value) -> Result<Value, String>,
) -> Result<Vec<(Item, bool)>, String> {
    let mut seen = HashSet::new();
    rows.reverse();
    rows.retain(|(i, _)| seen.insert(i.external.clone()));
    rows.reverse();
    let headers:Vec<_> = rows.iter().filter(|(_,present)| *present).map(|(i,_)| {
        json!({"external":i.external,"code":i.code,"title":i.title,"priority":i.priority})
    }).collect();
    if headers.len() > 2000 {
        return Err(msg_limit().into());
    }
    let batch = collect(
        source,
        json!({"items":headers}),
        Some(account),
        exchange,
        |_, _| Err(msg_invalid().into()),
    )?;
    let mut mapped: HashMap<_, _> = batch
        .items
        .into_iter()
        .map(|(i, _)| (i.external.clone(), i))
        .collect();
    if mapped.len() != headers.len() {
        return Err(msg_invalid().into());
    }
    rows.into_iter()
        .map(|(mut item, present)| {
            if present {
                let m = mapped.remove(&item.external).ok_or(msg_invalid())?;
                item.code = m.code;
                item.stage = m.stage;
                item.project = m.project;
                item.priority = m.priority;
            }
            Ok((item.finish(&source.source, account)?, present))
        })
        .collect()
}

pub(crate) fn run(
    core: &Core,
    binding: &Binding,
    job: Option<&str>,
    connect: bool,
    credentials: Option<Credentials>,
    channel: Channel<Value>,
) -> Result<Value, String> {
    let home = &core.home;
    let source = extensions::require(home, binding)?;
    let mut conn = db::open(home)?;
    require_driver(core, &conn, "work-station")?;
    core.drivers.require_source(home, source.minimum)?;
    let exchange = |start, data| {
        source.check(home)?;
        core.drivers.require(home, "work-station")?;
        let result = turn(&channel, start, data)?;
        source.check(home)?;
        core.drivers.require(home, "work-station")?;
        Ok(result)
    };
    let account = sources::account::accepts(&source.input);
    if credentials.is_some() != (account && connect)
        || (job.is_some() && source.input != "linear.mcp")
    {
        return Err(msg_invalid().into());
    }
    if source.input == "linear.mcp" {
        return sources::linear::adapter(core, &source, job, |identity, ctx, call| {
            Ok(collect(&source, ctx, Some(identity), exchange, call)?.items)
        });
    }
    let _lease = files::lock(home, &source.source)?;
    if account {
        return sources::account::sync(core, &mut conn, &source, credentials, |id, rows| {
            map_headers(&source, id, rows, exchange)
        });
    }
    let previous =
        db::feed(&conn, &source.source)?.filter(|f| f.source_instance == source.instance);
    if previous.is_none() && !connect {
        return Err(crate::language::text("Connect the source manually first", "请先手动连接来源").into());
    }
    let snapshot = if source.input == "snapshot" {
        let dir = files::dir(home, "feeds")?;
        let path = dir.join(format!("{}.json", binding.id));
        if path.try_exists().map_err(|_| msg_invalid())? {
            let raw = files::read(&path, 4 * 1024 * 1024)?;
            let value: Value =
                serde_json::from_str(&raw).map_err(|_| crate::language::text("Invalid source JSON. Kept previous results.", "来源文件 JSON 格式有误，已保留上次结果"))?;
            if value.is_null() {
                return Err(msg_invalid().into());
            }
            value
        } else if previous.is_some_and(|f| f.folder == "snapshot") {
            return Err(crate::language::text("Source file unavailable. Check the file. Previous tasks kept.", "来源文件暂不可用，请检查文件。上次任务已保留").into());
        } else {
            Value::Null
        }
    } else {
        Value::Null
    };
    let batch = collect(
        &source,
        json!({"snapshot":snapshot}),
        None,
        exchange,
        |_, _| Err(msg_invalid().into()),
    )?;
    require_driver(core, &conn, "work-station")?;
    source.commit(home, || {
        batch.publish(&mut conn, &source, !snapshot.is_null())
    })
}

// Never lend an old package's tasks to a new package with the same public ID.
// Launch history is intentionally independent of an adapter's lifecycle.
pub(super) fn filter_snapshot(home: &std::path::Path, snapshot: &mut Value) {
    let Some(feeds) = snapshot.get_mut("feeds").and_then(Value::as_array_mut) else {
        return;
    };
    let mut visible = HashSet::new();
    feeds.retain_mut(|feed| {
        let key = feed["source"].as_str().unwrap_or_default().to_owned();
        if key.starts_with("ext.") {
            let Ok(s) = extensions::for_source(home, &key) else {
                return false;
            };
            if s.source != key || feed["sourceInstance"] != s.instance {
                return false;
            }
            feed["connected"] = json!(
                !sources::account::accepts(&s.input)
                    || feed["remembered"] == true
                    || sources::has(home, &key, false)
            );
            visible.insert(key);
            feed.as_object_mut().unwrap().remove("sourceInstance");
        } else {
            let available = key != "linear.mine" || extensions::for_source(home, &key).is_ok();
            feed["connected"] = json!(
                available
                    && (feed["remembered"] == true
                        || sources::has(home, &key, feed["oauth"] == true))
            );
        }
        true
    });
    for group in ["items", "hidden"] {
        if let Some(items) = snapshot.get_mut(group).and_then(Value::as_array_mut) {
            items.retain(|i| {
                i["source"]
                    .as_str()
                    .is_some_and(|key| !key.starts_with("ext.") || visible.contains(key))
            });
        }
    }
}

pub(super) fn require_connected(conn: &Connection, source: &Active) -> Result<(), String> {
    if source.source != "linear.mine"
        && !db::feed(conn, &source.source)?.is_some_and(|f| f.source_instance == source.instance)
    {
        return Err(msg_mismatch().into());
    }
    Ok(())
}

// Validate the origin of a scoped reader or delivery in native storage too.
// A grant made before source packages existed always means Linear only.
pub(crate) fn access(
    core: &Core,
    key: Option<&str>,
    revision: Option<&str>,
    account: &str,
) -> Result<Active, String> {
    let home = &core.home;
    let conn = db::open(home)?;
    require_driver(core, &conn, "work-station")?;
    let active = match (key, revision) {
        (None, None) => extensions::for_source(home, "linear.mine")?,
        (Some(k), Some(_)) if k.starts_with("ext.") => {
            let source = extensions::for_source(home, k)?;
            core.drivers.require_source(home, source.minimum)?;
            source
        }
        _ => return Err(msg_mismatch().into()),
    };
    let feed = check_scope(&conn, &active, revision, account)?;
    if matches!(
        active.input.as_str(),
        "linear.mcp" | "outlook.flagged" | "feishu.my_tasks"
    ) && !feed.remembered
        && !sources::has(home, &active.source, feed.oauth)
    {
        return Err(msg_mismatch().into());
    }
    Ok(active)
}

pub(super) fn check_scope(
    conn: &Connection,
    active: &Active,
    revision: Option<&str>,
    account: &str,
) -> Result<FeedState, String> {
    let feed = db::feed(conn, &active.source)?.ok_or(msg_mismatch())?;
    if feed.account != account
        || (active.source != "linear.mine"
            && (feed.source_instance != active.instance
                || feed.access_id.is_empty()
                || revision.and_then(|v| v.split_once(':'))
                    != Some((active.binding.revision.as_str(), feed.access_id.as_str()))))
    {
        return Err(msg_mismatch().into());
    }
    Ok(feed)
}

pub(super) fn comments(
    core: &Core,
    conn: &Connection,
    b: &Binding,
    id: &str,
    version: &str,
) -> Result<Value, String> {
    let home = &core.home;
    let source = extensions::require(home, b)?;
    core.drivers.require_source(home, source.minimum)?;
    let item = db::original(conn, id, Some(version))?;
    if item.source != source.source || !source.capabilities.iter().any(|c| c == "comments") {
        return Err(msg_mismatch().into());
    }
    require_connected(conn, &source)?;
    let data = if source.input == "linear.mcp" {
        sources::linear::comments(home, conn, id, version)?
    } else {
        let raw = conn
            .query_row(
                "SELECT data FROM source_threads WHERE item=?1 AND version=?2",
                [id, version],
                |r| r.get::<_, String>(0),
            )
            .map_err(|_| crate::language::text("Discussion changed. Refresh to continue.", "讨论已变化，请刷新"))?;
        serde_json::from_str(&raw).map_err(|_| msg_invalid())?
    };
    require_driver(core, conn, "work-station")?;
    source.check(home)?;
    db::original(conn, id, Some(version))?;
    Ok(data)
}

pub(super) fn disconnect(core: &Core, conn: &mut Connection, b: &Binding) -> Result<Value, String> {
    let home = &core.home;
    let source = extensions::require(home, b)?;
    if source.input == "linear.mcp" {
        source.commit(home, || sources::disconnect(home, &source.source))?;
    } else {
        let _lease = files::lock(home, &source.source)?;
        source.commit(home, || {
            sources::account::forget(home, conn, &source)?;
            db::write(conn, |c| db::disconnect(c, &source.source))
        })?;
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    fn company() -> Active {
        Active {
            binding: Binding {
                id: "source-company".into(),
                revision: "1".into(),
            },
            instance: "example-instance".into(),
            source: "ext.source-company".into(),
            minimum: [1, 4, 0],
            input: "snapshot".into(),
            capabilities: vec!["comments".into(), "projects".into()],
        }
    }
    fn collect_pages(steps: Vec<Value>) -> Result<Batch, String> {
        let mut steps = VecDeque::from(steps);
        collect(
            &company(),
            Value::Null,
            None,
            |_, _| steps.pop_front().ok_or("missing".into()),
            |_, _| panic!("unexpected read"),
        )
    }
    #[test]
    fn guest_cannot_impersonate_an_account_or_request_network() {
        let item = json!({"external":"id","title":"Bug","code":"A-1"});
        for steps in [
            vec![json!({"call":"ListIssues","args":{}})],
            vec![json!({"done":true})],
            vec![json!({"account":"company","items":[item,item]})],
            vec![
                json!({"account":"company","items":[{"external":"k","title":"x","code":"T","source":"linear.mine"}]}),
            ],
            vec![
                json!({"account":"company","items":[item]}),
                json!({"account":"other","items":[]}),
            ],
            vec![
                json!({"account":"company","items":[item]}),
                json!({"error":"page failed"}),
            ],
        ] {
            assert!(collect_pages(steps).is_err());
        }
    }
    #[test]
    fn mail_deltas_keep_only_current_headers_and_preserve_native_details() {
        let source = Active {
            input: "outlook.flagged".into(),
            source: "ext.source-outlook".into(),
            capabilities: vec![],
            ..company()
        };
        let row = |id: &str, title: &str| Item {
            external: id.into(),
            title: title.into(),
            body: "private preview".into(),
            due_zone: "Beijing".into(),
            received: "yesterday".into(),
            thread: "private thread".into(),
            priority: 2,
            ..Default::default()
        };
        let rows = vec![
            (row("gone", "old"), true),
            (row("keep", "current"), true),
            (row("gone", "not flagged"), false),
        ];
        let current = json!({"external":"keep","code":"","title":"current","priority":2});
        let mapped = map_headers(&source,"real-account",rows.clone(),|start,data| {
            if !start {return Ok(json!({"done":true}))}
            assert_eq!(data,json!({"items":[current]}));
            Ok(json!({"items":[{"external":"keep","code":"重要","title":"spoof","body":"spoof","project":"flagged"}]}))
        }).unwrap();
        assert_eq!(mapped.len(), 2);
        assert_eq!(mapped[0].0.body, "private preview");
        assert_eq!(mapped[0].0.due_zone, "Beijing");
        assert_eq!(mapped[0].0.received, "yesterday");
        assert_eq!(mapped[0].0.thread, "private thread");
        assert_eq!(mapped[0].0.title, "current");
        assert_eq!(mapped[0].0.code, "重要");
        assert_eq!(mapped[0].0.source, "ext.source-outlook");
        assert_eq!(mapped[0].0.account, "real-account");
        assert!(!mapped[1].1);
        for bad in [
            json!({"items":[]}),
            json!({"items":[{"external":"gone","code":"F","title":"x"}]}),
            json!({"call":"peek","args":{}}),
            json!({"account":"other","items":[]}),
        ] {
            assert!(
                map_headers(&source, "real-account", rows.clone(), |first, _| {
                    Ok(if first {
                        bad.clone()
                    } else {
                        json!({"done":true})
                    })
                })
                .is_err()
            );
        }
    }
    #[test]
    fn authorization_groups_must_be_stable_without_display_normalization() {
        for project in [" ".into(), " OPS".into(), "OPS\nX".into(), "a".repeat(101)] {
            assert!(collect_pages(vec![
                json!({"account":"me","items":[{"external":"id","title":"t","code":"k","project":project}]}),
                json!({"done":true})
            ]).is_err());
        }
    }

    #[test]
    fn comments_are_rooted_in_time_order_and_optional_fields_require_declared_capabilities() {
        let collect_one = |discussion: Value| {
            collect_pages(vec![
                json!({"account":"x","items":[{"external":"T","title":"t","code":"T",
                "comments":55,"commentId":"wrong","lastComment":"spoof","discussion":discussion}]}),
                json!({"done":true}),
            ])
        };
        let top = json!({"id":"a","createdAt":"2026-02-02T07:00:00+08:00","body":"top"});
        let reply =
            json!({"id":"b","parentId":"a","createdAt":"2026-02-02T07:01:00+08:00","body":"reply"});
        let child =
            json!({"id":"c","parentId":"b","createdAt":"2026-02-01T23:02:00Z","body":"latest"});
        let batch = collect_one(json!([child, top, reply])).unwrap();
        let item = &batch.items[0].0;
        assert_eq!(item.comment_id, "c");
        assert_eq!(item.comments, Some(3));
        assert_eq!(item.last_comment, "latest");
        let posts: Value = serde_json::from_str(&batch.threads[0].2).unwrap();
        assert_eq!(posts[2]["parentId"], "a");
        let mut cycle = top.clone();
        cycle["parentId"] = json!("c");
        for invalid in [
            json!([cycle, reply, child]),
            json!([reply]),
            json!([top, top]),
            json!([{"id":"new","createdAt":"yesterday"}]),
        ] {
            assert!(collect_one(invalid).is_err());
        }
        assert!(collect_pages(vec![
            json!({"account":"x","items":[{"external":"T","title":"t","code":"T",
            "attachments":[{"name":"file","url":"https://example.com"}]}]}),
            json!({"done":true})
        ])
        .is_err());
    }

    #[test]
    fn refresh_keeps_grants_but_reconnecting_the_same_account_invalidates_them() {
        let dir = std::env::temp_dir().join(uid());
        std::fs::create_dir(&dir).unwrap();
        let mut conn = db::open(&dir).unwrap();
        let source = company();
        let batch = collect_pages(vec![
            json!({"account":"company","items":[]}),
            json!({"done":true}),
        ])
        .unwrap();
        batch.publish(&mut conn, &source, true).unwrap();
        let state = db::feed(&conn, &source.source).unwrap().unwrap();
        let grant = format!("{}:{}", source.binding.revision, state.access_id);
        assert!(check_scope(&conn, &source, Some(&grant), "other").is_err());
        assert!(check_scope(&conn, &source, Some(&source.binding.revision), "company").is_err());
        batch.publish(&mut conn, &source, true).unwrap();
        check_scope(&conn, &source, Some(&grant), "company").unwrap();
        db::write(&mut conn, |c| db::disconnect(c, &source.source)).unwrap();
        batch.publish(&mut conn, &source, true).unwrap();
        assert!(check_scope(&conn, &source, Some(&grant), "company").is_err());
        drop(conn);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn normalized_dispatch_ids_and_private_comments_survive_source_refresh() {
        let dir = std::env::temp_dir().join(uid());
        std::fs::create_dir(&dir).unwrap();
        let mut conn = db::open(&dir).unwrap();
        let item = json!({"external":"a","title":"编写文档","code":"OPS-1","discussion":[
            {"id":"c","author":"A","body":"**private**","createdAt":"2026-01-01T08:00:00+08:00"},
            {"id":"c2","author":"B","body":"summary","createdAt":"2026-01-02T00:00:00Z"}]});
        let sync = |acct: &str| {
            collect_pages(vec![
                json!({"account":acct,"items":[item]}),
                json!({"done":true}),
            ])
            .unwrap()
        };
        let batch = sync("company");
        let first = &batch.items[0].0;
        assert_ne!(
            first.id,
            first.clone().finish("linear.mine", "company").unwrap().id
        );
        assert_eq!(first.id, sync("company").items[0].0.id);
        batch.publish(&mut conn, &company(), true).unwrap();
        assert!(sync("other").publish(&mut conn, &company(), true).is_err());
        assert_eq!(
            db::original(&conn, &first.id, Some(&first.version))
                .unwrap()
                .comments,
            Some(2)
        );
        let snapshot = db::snapshot(&mut conn, None).unwrap().to_string();
        assert!(!snapshot.contains("private") && snapshot.contains("summary"));
        assert_eq!(
            db::list::<Value>(&conn, "SELECT data FROM source_threads").unwrap()[0][0]["id"],
            "c"
        );
        drop(conn);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
