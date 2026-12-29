//! A branch is local until the user starts the card or confirms its first
//! prompt. Pin the reviewed prefix independently of the source CLI's storage.
mod codex;
mod import;
mod pipe;
mod store;
#[cfg(test)]
mod tests;
mod transcript;

use crate::{agents, env, history, poll, run, station::git, App, Core};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path, sync::Mutex};
use tauri::State;
use transcript::{messages, Turn, msg_invalid};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Method {
    Native,
    Replay,
    Draft,
}
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Scope {
    Full,
    Selected,
    Summary,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Origin {
    parent: String,
    parent_agent: String,
    parent_sid: Option<String>,
    through: String,
    number: usize,
    scope: Scope,
    method: Method,
    count: usize,
    messages: usize,
    bytes: usize,
    base: Option<String>,
    branch: Option<String>,
}
#[derive(Serialize, Deserialize)]
struct Plan {
    nonce: String,
    agent: String,
    cwd: String,
    fork: Origin,
    turns: Vec<Turn>,
}
impl Plan {
    fn check(&self, agent: &str, cwd: &str) -> Result<(), String> {
        if self.agent != agent || self.cwd != cwd {
            return Err(crate::language::text("Fork target or working folder changed. History and draft kept.", "分叉目标或工作目录已改变，保留历史和草稿").into());
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub(crate) struct Preview {
    turns: Vec<Turn>,
    native: bool,
    base: Option<String>,
    dirty: bool,
}

fn source(home: &Path, item: &poll::Item) -> Result<(Vec<Turn>, bool), String> {
    let previous = run::Run::load(&home.join("status"), &item.id)?;
    if previous.as_ref().is_some_and(|p| !p.agrees(item)) {
        return Err(crate::language::text("Original card differs from the session record. Reconnect to verify first.", "原卡与会话记录不符，请先接回核对").into());
    }
    let plan = if item.id.starts_with("fork-") {
        let p = store::load(home, &item.id)?;
        p.check(&item.agent, &item.cwd)?;
        Some(p)
    } else {
        None
    };
    let Some(sid) = item.sid.as_deref() else {
        if previous.is_none() {
            if let Some(p) = plan {
                return Ok((p.turns, false));
            }
        }
        return Err(crate::language::text("No verifiable session on this card yet. Complete a turn first.", "这张卡尚无可核实的会话，请先完成一轮对话").into());
    };
    let root = history::root(&item.agent).ok_or(crate::language::text("Only built-in agents with local history are supported", "仅支持有本地历史的内置 Agent"))?;
    let path = history::locate(&root, &item.agent, sid, Path::new(&item.cwd))?;
    if item.agent == "codex" {
        let mut turns = codex::read(sid, &item.cwd)?;
        if let Some(mut p) = plan.filter(|p| p.fork.method == Method::Replay) {
            p.turns.append(&mut turns);
            return Ok((p.turns, false));
        }
        return Ok((turns, true));
    }
    let imported = plan.as_ref().is_some_and(|p| p.fork.method == Method::Replay);
    let turns = transcript::local(&path, &item.agent, sid, imported)?;
    Ok((turns, false))
}

fn preview(home: &Path, item: &poll::Item) -> Result<Preview, String> {
    let (mut turns, native) = source(home, item)?;
    if turns.is_empty() {
        return Err(crate::language::text("No visible conversation to fork. Complete a turn first.", "没有可分叉的可见对话，请先完成一轮").into());
    }
    transcript::seal(&mut turns)?;
    let base = git::prepare(&item.cwd, true).ok().map(|e| e.base);
    let dirty = base.is_some() && git::prepare(&item.cwd, false).is_err();
    Ok(Preview {
        turns,
        native,
        base,
        dirty,
    })
}

#[tauri::command(async)]
pub(crate) fn fork_history(app: State<'_, App>, item: poll::Item) -> Result<Preview, String> {
    preview(&app.core()?.home, &item)
}

#[derive(Deserialize)]
struct Target {
    agent: String,
    method: Method,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Choice {
    through: String,
    seal: String,
    scope: Scope,
    #[serde(default)]
    selected: Vec<usize>,
    #[serde(default)]
    summary: String,
    base: Option<String>,
    targets: Vec<Target>,
}

impl Choice {
    fn select(&self, turns: &mut Vec<Turn>) -> Result<usize, String> {
        let changed = crate::language::text("The fork point or previous messages changed. Reopen and check.", "分叉点或前文已变化，请重新打开并核对");
        let i = turns.iter().position(|t| t.id == self.through).ok_or(changed)?;
        if self.seal.is_empty() || self.seal != turns[i].seal {
            return Err(changed.into());
        }
        if !turns[i].complete {
            return Err(crate::language::text("Choose a completed turn", "请选择已完成的回合").into());
        }
        turns.truncate(i + 1);
        match self.scope {
            Scope::Full => {}
            Scope::Selected => {
                let indices: HashSet<_> = self.selected.iter().copied().collect();
                if indices.is_empty() || indices.iter().any(|&x| x > i) {
                    return Err(crate::language::text("Choose turns up to and including the fork point", "只可选择分叉点及以前的回合").into());
                }
                let mut n = 0;
                turns.retain(|_| {
                    n += 1;
                    indices.contains(&(n - 1))
                });
            }
            Scope::Summary => {
                if self.summary.trim().is_empty() || self.summary.len() > 65536 {
                    return Err(crate::language::text("Provide a summary up to 64 KiB", "请提供 64 KiB 以内的摘要").into());
                }
                *turns = vec![Turn {
                    id: format!("summary-{}", Uuid::new_v4()),
                    complete: true,
                    messages: vec![transcript::Message::new(
                        true,
                        crate::tr_format!("[Fork summary · Reference only]\n{}", "【分叉摘要 · 仅供参考】\n{}", self.summary.trim()),
                    )],
                    ..Default::default()
                }];
            }
        }
        Ok(i + 1)
    }
    fn validate(&self, native: bool, base: Option<&str>) -> Result<(), String> {
        if self.base.is_some() && self.base.as_deref() != base {
            return Err(crate::language::text("Git baseline changed. Preview again.", "Git 基线已变化，请重新预览").into());
        }
        if self.targets.is_empty() {
            return Err(crate::language::text("Choose a target agent", "请选择目标 Agent").into());
        }
        let mut seen = HashSet::new();
        for t in &self.targets {
            if !agents::BUILTIN.iter().any(|(id, _)| *id == t.agent)
                || !seen.insert(&t.agent)
                || (t.method == Method::Native && (!native || self.scope != Scope::Full || t.agent != "codex"))
                || (matches!(t.agent.as_str(), "droid" | "grok") && t.method != Method::Draft)
            {
                return Err(crate::language::text("Unsupported target or fork mode. Choose again.", "目标或分叉方式不支持，请重新选择").into());
            }
            if env::which(&t.agent).is_none() {
                return Err(crate::tr_format!("{} not found. Check the installation.", "找不到 {}，请检查安装", t.agent));
            }
        }
        Ok(())
    }
}

#[derive(Serialize)]
struct Child {
    id: String,
    agent: String,
    cwd: String,
    fork: Origin,
}
#[derive(Default, Serialize)]
pub(crate) struct Created {
    cards: Vec<Child>,
    errors: Vec<String>,
}

fn create(home: &Path, item: poll::Item, choice: Choice) -> Result<Created, String> {
    let Preview {
        mut turns,
        base,
        native,
        ..
    } = preview(home, &item)?;
    choice.validate(native, base.as_deref())?;
    let number = choice.select(&mut turns)?;
    let count = messages(&turns).count();
    let bytes = messages(&turns).map(|m| m.text.len()).sum::<usize>();
    if count == 0 || bytes > transcript::MAX_TEXT {
        return Err(transcript::msg_too_large().into());
    }

    let one = |target: &Target| -> Result<Child, String> {
        let nonce = Uuid::new_v4().to_string();
        let mut cwd = item.cwd.clone();
        let mut checkout = None;
        let mut branch = None;
        if let Some(base) = &choice.base {
            let mut evidence = git::prepare(&item.cwd, true)?;
            if &evidence.base != base {
                return Err(crate::language::text("Git baseline changed. Preview again.", "Git 基线已改变，请重新预览").into());
            }
            let (dir, name) = git::destination(home, &item.cwd, &nonce)?;
            cwd = dir;
            evidence.branch = name.clone();
            branch = Some(name);
            checkout = Some(evidence);
        }
        let plan = Plan {
            nonce,
            agent: target.agent.clone(),
            cwd,
            turns: turns.clone(),
            fork: Origin {
                parent: item.id.clone(),
                parent_agent: item.agent.clone(),
                parent_sid: item.sid.clone(),
                through: choice.through.clone(),
                number,
                scope: choice.scope,
                method: target.method,
                count: turns.len(),
                messages: count,
                bytes,
                base: choice.base.clone(),
                branch,
            },
        };
        let id = store::save(home, &plan)?;
        if let Some(e) = checkout {
            if let Err(err) = git::create(home, &item.cwd, &plan.nonce, &plan.cwd, &e) {
                let _ = store::discard(home, &id);
                return Err(format!("{err} · {}", plan.cwd));
            }
        }
        Ok(Child {
            id,
            agent: plan.agent,
            cwd: plan.cwd,
            fork: plan.fork,
        })
    };
    let mut out = Created::default();
    for t in &choice.targets {
        match one(t) {
            Ok(c) => out.cards.push(c),
            Err(e) => out.errors.push(format!("{} · {e}", t.agent)),
        }
    }
    if out.cards.is_empty() {
        return Err(out.errors.join(" · "));
    }
    Ok(out)
}

#[tauri::command(async)]
pub(crate) fn create_forks(app: State<'_, App>, item: poll::Item, choice: Choice) -> Result<Created, String> {
    create(&app.core()?.home, item, choice)
}

#[tauri::command(async)]
pub(crate) fn fork_snapshot(app: State<'_, App>, id: String) -> Result<String, String> {
    let p = store::load(&app.core()?.home, &id)?;
    Ok(transcript::render(&p.turns, &p.fork.parent_agent))
}

#[tauri::command(async)]
pub(crate) fn forget_fork(app: State<'_, App>, id: String) -> Result<(), String> {
    store::discard(&app.core()?.home, &id)
}

// Seeding may take seconds. Serialize only concurrent first opens. A failed
// terminal launch can retry the same verified child without re-importing it.
static IMPORT_LOCK: Mutex<()> = Mutex::new(());
pub(crate) fn prepare(core: &Core, id: &str, agent: &str, cwd: &str) -> Result<(), String> {
    if !id.starts_with("fork-") {
        return Ok(());
    }
    let _guard = IMPORT_LOCK.lock().map_err(|_| crate::language::text("History import interrupted", "历史导入中断"))?;
    if run::Run::load(&core.status_dir(), id)?.is_some() {
        return Ok(());
    }
    let home = &core.home;
    let p = store::load(home, id)?;
    p.check(agent, cwd)?;
    if p.fork.method == Method::Draft || store::bound(home, id)?.is_some() {
        return Ok(());
    }
    if !Path::new(cwd).is_dir() {
        return Err(crate::language::text("Fork working folder missing. Snapshot kept.", "分叉工作目录不存在，已保留快照").into());
    }
    let origin = &p.fork;
    let sid = match (agent, origin.method) {
        ("codex", Method::Native) => codex::fork(origin.parent_sid.as_deref().ok_or(msg_invalid())?, cwd, &p.turns)?,
        ("codex", Method::Replay) => codex::inject(cwd, &p.turns)?,
        ("pi", Method::Replay) => import::pi(
            cwd,
            &p.turns,
            &origin.parent_agent,
            origin.parent_sid.as_deref().unwrap_or(&origin.parent),
            &origin.through,
        )?,
        ("claude", Method::Replay) => import::claude(cwd, &p.turns, &origin.parent_agent)?,
        _ => return Err(crate::language::text("Unsupported fork mode", "不支持的分叉方式").into()),
    };
    if Some(&sid) == origin.parent_sid.as_ref() || !history::valid_id(&sid) {
        return Err(msg_invalid().into());
    }
    let root = history::root(agent).ok_or(msg_invalid())?;
    let file = history::locate(&root, agent, &sid, Path::new(cwd))?;
    store::bind(home, id, &sid, &file)
}

pub(crate) fn first_sid(core: &Core, item: &poll::Item) -> Result<Option<String>, String> {
    let p = store::load(&core.home, &item.id)?;
    p.check(&item.agent, &item.cwd)?;
    if p.fork.method == Method::Draft {
        return Ok(None);
    }
    let seed = store::bound(&core.home, &item.id)?.ok_or(crate::language::text("No verified fork session. Nothing started.", "没有通过核对的分叉会话，未启动"))?;
    if Some(&seed.sid) == p.fork.parent_sid.as_ref() {
        return Err(msg_invalid().into());
    }
    let root = history::root(&item.agent).ok_or(msg_invalid())?;
    let file = history::locate(&root, &item.agent, &seed.sid, Path::new(&item.cwd))?;
    seed.verify(&file)?;
    Ok(Some(seed.sid))
}
