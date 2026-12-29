//! Host-owned API v1 for taskList, dailyBrief and repository operations. No raw file, URL, SQL,
//! terminal input or process execution command is exposed to plugin manifests.
pub(crate) mod adapters;
mod briefing;
pub(crate) mod repository;
mod db;
pub(crate) mod duty;
mod files;
pub(crate) mod git;
mod model;
mod pipeline;
pub(crate) use pipeline::watch;
mod runner;
mod sources;
mod workflow;

use model::*;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
pub(crate) struct Request {
    api: u32,
    #[serde(flatten)]
    op: Operation,
}

#[derive(Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Operation {
    Catalog,
    Repository {
        card: String,
        action: repository::Action,
    },
    Install {
        example: String,
    },
    Derive {
        draft: files::View,
        save: bool,
    },
    OpenFolder {
        folder: String,
    },
    Toggle {
        plugin: String,
        enabled: Option<bool>,
    },
    Snapshot {
        since: Option<u64>,
    },
    BriefPreview {
        topics: Vec<briefing::Topic>,
    },
    Brief {
        job: String,
        day: String,
        goal: String,
        topics: Vec<briefing::Topic>,
    },
    CancelBrief {
        job: String,
    },
    Sync {
        config: sources::Sync,
    },
    SourceAccess { source: Option<String>, revision: Option<String>, account: String },
    SourceAttachments { binding: crate::plugin_store::extensions::Binding, id: String, version: String, open: Option<usize> },
    SourceComments { binding: crate::plugin_store::extensions::Binding, id: String, version: String },
    SourceDisconnect { binding: crate::plugin_store::extensions::Binding },
    ConnectLinear { job: String },
    LinearComments {
        id: String,
        version: String,
    },
    LinearDocs { target: pipeline::Target },
    SaveLinearDoc { target: pipeline::Target, doc: pipeline::Doc, body: String, expected: String },
    LaunchLinear { plan: pipeline::Plan },
    DelegateLinear { plan: pipeline::direct::Plan },
    DelegationPrompt { id: String },
    DutyDraft { item: Ref, account: String, team: String },
    StartListener { id: String },
    LinearReport { id: String, ticket: String },
    ControlLinear { id: String, ticket: String, action: pipeline::Control },
    CancelLinear { job: String },
    Disconnect {
        source: String,
    },
    Manual {
        title: String,
        body: String,
        project: String,
        url: String,
        previous: Option<Ref>,
    },
    Hide {
        id: String,
        version: String,
        hidden: bool,
    },
    ArchiveBrief {
        items: Vec<Ref>,
    },
    Original {
        id: String,
        version: Option<String>,
    },
    Patch {
        id: String,
    },
    Preview {
        plan: Dispatch,
    },
    Dispatch {
        plan: Dispatch,
    },
    Action {
        action: workflow::Action,
    },
    Prompt {
        id: String,
        review: bool,
    },
    CopyPrompt {
        id: String,
        review: bool,
    },
    Preflight {
        workspace: String,
        id: String,
        isolated: bool,
    },
    RevealWorktree {
        id: String,
    },
}

fn open(path: &str) -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg(path)
        .status()
        .map_err(|_| crate::language::text("Couldn’t open automatically. Open manually.", "无法打开，请手动打开"))?;
    if !status.success() {
        return Err(crate::language::text("No application found to open this content", "找不到合适的应用打开该内容").into());
    }
    Ok(())
}

// Another window can turn off an entry before this one reloads its UI.
fn require_driver(core: &crate::Core, conn: &rusqlite::Connection, id: &str) -> Result<(), String> {
    core.drivers.require(&core.home, id)?;
    if db::switches(conn)?[id] == false {
        return Err(crate::language::text("Install and enable the official plugin in the plugin manager first", "请先在插件管理中安装并启用对应的官方插件").into());
    }
    Ok(())
}

pub(crate) fn handle(core: &crate::Core, request: Request) -> Result<Value, String> {
    let home = &core.home;
    if request.api != 1 {
        return Err(crate::language::text("Incompatible Work Station API. Update the app.", "工作台接口不兼容，请更新应用").into());
    }
    use Operation::*;
    let mut conn = db::open(home)?;
    match &request.op {
        Repository { .. } => require_driver(core, &conn, "codediff")?,
        SourceComments { .. }
        | SourceAttachments { .. }
        | SourceDisconnect { .. }
        | ConnectLinear { .. }
        | LinearComments { .. }
        | LinearDocs { .. }
        | SaveLinearDoc { .. }
        | DelegateLinear { .. }
        | DutyDraft { .. }
        | DelegationPrompt { .. }
        | LaunchLinear { .. }
        | StartListener { .. }
        | LinearReport { .. }
        | ControlLinear { .. } => require_driver(core, &conn, "work-station")?,
        _ => {}
    }
    match request.op {
        Repository { card, action } => return repository::handle(home, &conn, &core.tmux, &card, action),
        Catalog => return Ok(json!({"files": files::scan(home), "switches":db::switches(&conn)?})),
        Install { example } => files::install(home, &example)?,
        Derive { draft, save } => return files::derive(home, draft, save),
        OpenFolder { folder } => {
            if !matches!(folder.as_str(), "plugins" | "feeds" | "plugin-updates") {
                return Err(crate::language::text("Unknown directory", "未知目录").into());
            }
            open(&files::dir(home, &folder)?.to_string_lossy())?;
        }
        Toggle { plugin, enabled } => {
            db::write(&mut conn, |c| db::toggle(c, &plugin, enabled))?;
            if plugin == "work-station" { let _ = core.relay.try_send(()); }
        }
        Snapshot { since } => {
            if since.is_none() {
                workflow::recover(home, &mut conn)?;
                pipeline::recover(home, &mut conn)?;
                let _ = core.relay.try_send(());
            }
            let mut result = db::snapshot(&mut conn, since)?;
            adapters::filter_snapshot(home, &mut result);
            return Ok(result);
        }
        BriefPreview { topics } => return Ok(json!(briefing::preview(&mut conn, &topics)?)),
        Brief { job, day, goal, topics } => return briefing::plan(&mut conn, job, day, goal, topics),
        CancelBrief { job } => briefing::cancel(&job)?,
        Sync { config } => {
            if config.source == "linear.mine" { crate::plugin_store::extensions::for_source(home, &config.source)?; }
            return sources::sync(home, config);
        }
        SourceAccess {source,revision,account} => {
            adapters::access(core, source.as_deref(), revision.as_deref(), &account)?;
            return Ok(Value::Null);
        }
        SourceAttachments {binding,id,version,open} => return adapters::attachments::handle(core,&conn,&binding,&id,&version,open),
        SourceComments {binding,id,version} => return adapters::comments(core,&conn,&binding,&id,&version),
        SourceDisconnect {binding} => return adapters::disconnect(core,&mut conn,&binding),
        ConnectLinear { job } => {
            crate::plugin_store::extensions::for_source(home, "linear.mine")?;
            return sources::linear::connect(home, &job);
        }
        LinearComments { id, version } => {
            let active = crate::plugin_store::extensions::for_source(home, "linear.mine")?;
            let comments = sources::linear::comments(home, &conn, &id, &version)?;
            active.check(home)?;
            require_driver(core, &conn, "work-station")?;
            return Ok(comments);
        }
        CancelLinear { job } => sources::linear::cancel(&job)?,
        LinearDocs { target } => return Ok(json!(target.read(home)?)),
        SaveLinearDoc { target, doc, body, expected } => return target.save(home, doc, &body, &expected),
        DelegateLinear { plan } => return pipeline::direct::delegate(core, &mut conn, plan),
        DutyDraft { item, account, team } => {
            return duty::draft(core, &mut conn, &item, &account, &team)
        }
        DelegationPrompt { id } => {
            return pipeline::direct::prompt(home, &conn, &id).map(Value::String)
        }
        LaunchLinear { plan } => {
            let result = pipeline::launch(core, &mut conn, plan)?;
            let _ = core.relay.try_send(());
            return Ok(result);
        }
        StartListener { id } => {
            let result = pipeline::listener(core, &mut conn, &id)?;
            let _ = core.relay.try_send(());
            return Ok(result);
        }
        LinearReport { id, ticket } => return pipeline::report(home, &conn, &id, &ticket).map(Value::String),
        ControlLinear { id, ticket, action } => {
            let result = pipeline::control(core, &mut conn, &id, &ticket, action)?;
            let _ = core.relay.try_send(());
            return Ok(result);
        }
        Disconnect { source } => sources::disconnect(home, &source)?,
        Manual {
            title,
            body,
            project,
            url,
            previous,
        } => {
            return db::write(&mut conn, |c| {
                if title.trim().chars().count() > 300 || body.chars().count() > 16000 || project.chars().count() > 100 {
                    return Err(crate::language::text("Shorten the title, task description or project code", "请精简标题、任务正文或项目代号").into());
                }
                let external = if let Some(reference) = previous {
                    let old = db::item(c, &reference.id)?;
                    if old.version != reference.version || old.source != "manual" {
                        return Err(crate::language::text("Only the latest version of a manual task is editable", "仅可编辑最新版本的手动任务").into());
                    }
                    old.external
                } else {
                    uid()
                };
                let has_url = !url.trim().is_empty();
                let item = Item {
                    title,
                    body,
                    project,
                    url: url.trim().to_string(),
                    external,
                    code: crate::language::text("Manual", "手动").into(),
                    updated: crate::poll::now_ms().to_string(),
                    ..Item::default()
                }
                .finish("manual", "local")?;
                if has_url && item.url.is_empty() {
                    return Err(crate::language::text("Source URL must be a valid HTTPS link", "原文地址需要有效的 HTTPS 链接").into());
                }
                db::put(c, &item, true)?;
                Ok(json!(item))
            })
        }
        Hide { id, version, hidden } => db::write(&mut conn, |c| db::hide(c, &id, &version, hidden))?,
        ArchiveBrief { items } => db::archive_brief(&mut conn, &items)?,
        Original { id, version } => {
            let item = db::original(&conn, &id, version.as_deref())?;
            if !item.url.starts_with("https://") {
                return Err(crate::language::text("This task has no source URL to open", "此任务缺少可打开的原文地址").into());
            }
            open(&item.url)?;
        }
        Patch { id } => return Ok(json!(db::patch(&conn, &id)?)),
        Preview { plan } => return workflow::preview(&conn, plan),
        Dispatch { plan } => return Ok(json!(workflow::dispatch(home, plan)?)),
        Action { action } => return Ok(json!(workflow::action(home, action)?)),
        Prompt { id, review } => return Ok(json!(workflow::prompt(&conn, &id, review)?)),
        CopyPrompt { id, review } => {
            use std::io::Write;
            use std::process::{Command, Stdio};
            let text = workflow::prompt(&conn, &id, review)?;
            let err = crate::language::text("Couldn’t copy. Open the draft and copy it manually.", "无法复制，请查看草稿并手动复制");
            let mut child = Command::new("/usr/bin/pbcopy")
                .env("LC_CTYPE", "UTF-8")
                .stdin(Stdio::piped())
                .spawn()
                .map_err(|_| err)?;
            let wrote = child.stdin.take().ok_or(err)?.write_all(text.as_bytes());
            if !child.wait().map_err(|_| err)?.success() || wrote.is_err() {
                return Err(err.into());
            }
        }
        Preflight {
            workspace,
            id,
            isolated,
        } => {
            let mut result = json!(git::prepare(&workspace, isolated)?);
            if isolated {
                let (path, branch) = git::destination(home, &workspace, &id)?;
                result["worktree"] = json!(path);
                result["targetBranch"] = json!(branch);
            }
            return Ok(result);
        }
        RevealWorktree { id } => {
            let path = db::find(&conn, &id)?
                .and_then(|r| r.worktree)
                .ok_or(crate::language::text("No linked worktree", "没有关联的工作树"))?;
            if crate::store::resolve_dir(&path).as_deref() != Ok(path.as_str()) {
                return Err(crate::language::text("Worktree removed. Check the original folder.", "工作树已移除，请核对原目录").into());
            }
            open(&path)?;
        }
    }
    Ok(Value::Null)
}

#[cfg(test)]
fn test_dir() -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!("vc-station-{}", uid()));
    std::fs::create_dir(&path).unwrap();
    path
}
