//! Durable binding for a single card. The saved webview state can lag behind
//! the process (e.g. the app quit while the CLI was starting).
use crate::{
    agents, env, history, poll, store,
    tmux::PaneState, Core,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Run {
    pub key: String,
    pub sid: Option<String>,
    pub agent: String,
    pub cwd: String,
    pub started_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code_base: Option<String>,
}

impl Run {
    pub fn load(dir: &Path, card: &str) -> Result<Option<Self>, String> {
        if !history::valid_card(card) {
            return Err(crate::language::text("Invalid card ID", "卡片 ID 无效").into());
        }
        let data = match fs::read(dir.join(format!("{card}.run"))) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.to_string()),
        };
        let invalid = || crate::language::text("Can’t verify session history. Original card kept.", "无法核对会话记录，原卡片已保留").to_string();
        let run = serde_json::from_slice::<Run>(&data).map_err(|_| invalid())?;
        if !run.key.strip_prefix(&format!("{card}-")).is_some_and(history::valid_id)
            || run.sid.as_deref().is_some_and(|id| !history::valid_id(id))
        {
            return Err(invalid());
        }
        Ok(Some(run))
    }

    fn prepare(&self, dir: &Path, card: &str) -> Result<std::path::PathBuf, String> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let tmp = dir.join(format!("{card}.run.tmp"));
        let data = serde_json::to_vec(self).map_err(|e| e.to_string())?;
        fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)
            .and_then(|mut f| f.write_all(&data))
            .map_err(|e| crate::tr_format!("Can’t write session link · {e}", "无法写入会话关联：{e}"))?;
        Ok(tmp)
    }

    pub fn save(&self, dir: &Path, card: &str) -> Result<(), String> {
        let tmp = self.prepare(dir, card)?;
        fs::rename(tmp, dir.join(format!("{card}.run"))).map_err(|e| e.to_string())
    }

    pub fn agrees(&self, item: &poll::Item) -> bool {
        self.agent == item.agent
            && self.cwd == item.cwd
            && self.sid.as_ref().zip(item.sid.as_ref()).is_none_or(|(a, b)| a == b)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spawned {
    pub running: bool,
    pub sid: Option<String>,
    pub started_at: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PromptSource {
    Draft,
    Mobile,
    Station,
}

pub struct Prompt<'a> {
    pub text: &'a str,
    pub source: PromptSource,
    pub images: &'a [std::path::PathBuf],
}

// All launches, including reviewed first prompts, share the same identity,
// restart guard, per-process status files and durable mapping.
pub fn spawn(
    core: &Core,
    item: &poll::Item,
    restart: bool,
    strict: bool,
    prompt: Option<Prompt<'_>>,
) -> Result<Spawned, String> {
    let (home, tmux, hooks) = (&core.home, &core.tmux, &core.hooks);
    let dir = home.join("status");
    let previous = Run::load(&dir, &item.id)?;
    if previous.as_ref().is_some_and(|r| !r.agrees(item)) {
        return Err(crate::language::text("Session ID or working folder differs from the card. Action canceled. Press o to start another.", "会话 ID 或工作目录与卡片不符，已取消操作。按 o 另开").into());
    }
    let name = format!("vc-{}", item.id);
    let sid = item
        .sid
        .clone()
        .or_else(|| previous.as_ref().and_then(|r| r.sid.clone()));
    let state = tmux.state(&name)?;
    let exists = state != PaneState::Missing;
    if prompt.is_some() && (exists || previous.is_some() || sid.is_some() || item.started_at != 0) {
        return Err(crate::language::text("Card already has a session. New draft not submitted.", "卡片已有会话，未提交新草稿").into());
    }
    if state == PaneState::Live && !restart {
        return Ok(Spawned {
            running: true,
            sid,
            started_at: previous.map_or(item.started_at, |r| r.started_at),
        });
    }
    let def = agents::list(home)
        .0
        .into_iter()
        .find(|a| a.id == item.agent)
        .ok_or_else(|| agents::unavailable(&item.agent))?;
    let cwd = store::resolve_dir(&item.cwd)?;
    // Pocket and pipeline launches expect the original canonical project path.
    if prompt.as_ref().is_some_and(|p| p.source != PromptSource::Draft) && cwd != item.cwd {
        return Err(crate::language::text("Project folder changed. Check on your Mac and choose again.", "项目目录已变化，请在 Mac 上核对后重新选择").into());
    }
    if sid.is_none() && (strict || previous.is_some() || item.started_at > 0 || restart || exists) {
        if def.detected.is_some() && state == PaneState::Live {
            return Err(crate::tr_format!("{} cannot resume after restart. Original process still running. Press i to reconnect.", "{} 不支持重启恢复。原进程仍在运行，按 i 接回", item.agent));
        }
        let reason = if def.detected.is_some() {
            crate::language::text("Only running terminals can reconnect. This process exited.", "仅支持接回运行中的终端，进程已退出")
        } else if !def.command.is_empty() && def.resume.is_empty() {
            crate::language::text("No resume command configured", "未配置恢复命令")
        } else {
            crate::language::text("No verifiable session ID", "没有可核实的会话 ID")
        };
        return Err(crate::tr_format!("{} {reason}. No conversation started. Original card kept. Press o to start another.", "{} {reason}，未启动新对话。原卡片保留，按 o 另开", item.agent));
    }
    // Only an unlaunched fork may bind a preloaded CLI session. Never
    // accept a caller-supplied substitute or turn a failed import into a
    // fresh conversation. Subsequent starts use the normal durable Run.
    let sid = if previous.is_none() && item.id.starts_with("fork-") {
        if sid.is_some() { return Err(crate::language::text("Fork session not linked yet. You cannot select another session.", "分叉会话尚未绑定，不能指定其他会话").into()); }
        crate::fork::first_sid(core, item)?
    } else {
        sid
    };
    let variant = agents::variant(&item.agent);
    // A new phone or pipeline card has no linked canvas consensus. Skip
    // only our optional Codex hook. CLI trust and login still apply.
    let context = !(item.agent == "codex" && prompt.as_ref().is_some_and(|p| p.source != PromptSource::Draft));
    let (mut argv, sid) = if context {
        agents::launch(&def, sid.as_deref(), Path::new(&cwd), hooks, variant)?
    } else {
        agents::launch_with_context(&def, None, Path::new(&cwd), hooks, variant, false)?
    };
    let program = env::which(&argv[0]).ok_or_else(|| crate::tr_format!("Executable {} not found. Check PATH.", "找不到可执行的 {}，请检查 PATH", argv[0]))?;
    argv[0] = program.display().to_string();
    // Built-in CLIs already carry their hook. Flags must precede the prompt.
    let extra = agents::attach(&item.agent, &program, home, &item.id);
    let attached = if def.command.is_empty() { context } else { extra.is_some() };
    let extra = extra.unwrap_or_default();
    argv.extend(extra.args);

    if let Some(initial) = prompt {
        if item.agent == "codex" {
            for path in initial.images {
                argv.extend(["--image".into(), path.display().to_string()]);
            }
        }
        let text = initial.text;
        // tmux treats an unescaped trailing semicolon as a separator.
        let flag = if def.command.is_empty() {
            "--"
        } else {
            def.station_prompt.filter(|_| initial.source == PromptSource::Station && def.detected.is_some())
                .ok_or(crate::language::text("This terminal cannot send the initial prompt automatically", "此终端不支持自动发送首条提示"))?
        };
        if flag != agents::MANUAL_PICKUP {
            argv.push(flag.into());
            argv.push(match text.strip_suffix(';') {
                Some(s) => format!("{s}\\;"),
                None => text.into(),
            });
        }
    }

    // Validate the entire restart before stopping a running process.
    let run = Run {
        key: format!("{}-{}", item.id, uuid::Uuid::new_v4()),
        sid: sid.clone(),
        agent: item.agent.clone(),
        cwd: item.cwd.clone(),
        // A resume must not move the beginning of the review range.
        code_base: match previous.as_ref() {
            Some(old) => old.code_base.clone(),
            None if item.sid.is_none() && item.started_at == 0 => crate::station::repository::initial_head(&cwd),
            None => None,
        },
        started_at: poll::now_ms(),
    };
    let mut vars = vec![
        ("VC_SESSION", run.key.clone()),
        ("VC_CONTEXT_VERSION", agents::context_version(&item.agent, attached).to_string()),
        ("VC_CARD_ID", item.id.clone()),
        ("VC_AGENT", item.agent.clone()),
        ("VC_STATUS_DIR", dir.display().to_string()),
    ];
    vars.extend(extra.vars);
    let tmp = run.prepare(&dir, &item.id)?;
    if exists {
        tmux.kill(&name)?;
    }
    if let Err(e) = tmux.spawn(&name, &cwd, &vars, &argv, true) {
        let _ = fs::remove_file(tmp);
        return Err(e);
    }
    if let Err(e) = fs::rename(&tmp, dir.join(format!("{}.run", item.id))) {
        let _ = tmux.kill(&name);
        return Err(crate::tr_format!("Can’t save session link · {e}", "无法保存会话关联：{e}"));
    }
    crate::consensus::reset_delivery(home, &item.id);
    let old = previous.as_ref().map_or(item.id.as_str(), |r| &r.key);
    for suffix in ["", ".prompt", ".notice", ".watch", ".frame", ".turn"] {
        let _ = fs::remove_file(dir.join(format!("{old}{suffix}")));
    }
    Ok(Spawned {
        running: false,
        sid,
        started_at: run.started_at,
    })
}
