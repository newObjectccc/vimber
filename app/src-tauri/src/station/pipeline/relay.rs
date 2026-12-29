use super::super::require_driver;
use super::{
    db, files, find,
    flow::{valid_ticket, Stage},
    poll, prompts, replies, run, store, Connection, Core, Deserialize, Launch, Leg, Value, msg_error,
    LIMIT,
};
use crate::{codex, delivery, history, session_log, tmux::PaneState};
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        mpsc::{Receiver, RecvTimeoutError},
        Weak,
    },
    time::Duration,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Control {
    Resume,
    Stop,
}

pub(crate) fn control(
    core: &Core,
    conn: &mut Connection,
    id: &str,
    ticket: &str,
    action: Control,
) -> Result<Value, String> {
    let issue = find(conn, id)?.ok_or(crate::language::text("Workflow not found", "找不到流程"))?.issue;
    let _lease = files::lock(&core.home, &issue)?;
    let mut l = find(conn, id)?.ok_or(crate::language::text("Workflow not found", "找不到流程"))?;
    let flow = l.flow.as_mut().ok_or(crate::language::text("Automatic handoff was off for the original workflow", "原流程没有启用自动交接"))?;
    if flow.ticket != ticket || flow.stage.ended() || l.check.started_at == 0 {
        return Err(crate::language::text("This step changed. Check the latest progress.", "这一步已变化，请查看最新进度").into());
    }
    match action {
        Control::Resume => flow.resume()?,
        Control::Stop => {
            flow.stage = Stage::Stopped;
            flow.recovery = None;
            flow.note.clear();
        }
    }
    finish(&l, &core.home)?;
    l.save(conn)
}

fn finish(l: &Launch, home: &Path) -> Result<(), String> {
    if (l.work.inbox() || l.check.inbox()) && l.flow.as_ref().is_some_and(|f| f.stage.ended()) {
        store::save_bytes(
            &l.path(home)?,
            "closed",
            crate::language::text("END · Workflow finished. Stop waiting.\n", "END · 本流程已结束，停止等待。\n").as_bytes(),
        )?;
    }
    Ok(())
}

// A single native worker keeps going while the WebView is hidden. No timer,
// history reads or polling of legacy pairs when there is nothing to route.
pub(crate) fn watch(core: Weak<Core>, events: Receiver<()>) -> Result<(), String> {
    std::thread::Builder::new()
        .name("station-relay".into())
        .spawn(move || {
            let mut tails = HashMap::new();
            let mut active = false;
            loop {
                if active {
                    if matches!(
                        events.recv_timeout(Duration::from_secs(2)),
                        Err(RecvTimeoutError::Disconnected)
                    ) {
                        break;
                    }
                } else if events.recv().is_err() {
                    break;
                }
                let Some(core) = core.upgrade() else { break };
                active = tick(&core, &mut tails).unwrap_or(true);
            }
        })
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn tick(core: &Core, tails: &mut HashMap<String, replies::Tail>) -> Result<bool, String> {
    let mut conn = db::open(&core.home)?;
    let live: Vec<(String, String, String)> = if require_driver(core, &conn, "work-station")
        .is_err()
    {
        vec![]
    } else {
        db::list(&conn,
            "SELECT json_array(id,json_extract(data,'$.issue'),json_extract(data,'$.flow.ticket'))
              FROM linear_launches WHERE json_extract(data,'$.check.startedAt') > 0
              AND json_extract(data,'$.error') = ''
              AND json_extract(data,'$.flow.stage') IN ('waiting','queued','sending','missing','uncertain')")?
    };
    tails.retain(|k, _| live.iter().any(|(_, _, ticket)| ticket == k));
    for (id, issue, _) in &live {
        // The issue lease also serializes user actions and a second app instance.
        let Ok(_lease) = files::lock(&core.home, issue) else {
            continue;
        };
        let Some(mut l) = find(&conn, id)? else {
            continue;
        };
        let Some(flow) = l.flow.as_ref() else {
            continue;
        };
        if flow.stage.ended()
            || flow.stage == Stage::Blocked
            || !valid_ticket(&flow.ticket)
            || !l.error.is_empty()
            || l.check.started_at == 0
        {
            continue;
        }
        let before = l.clone();
        let tail = tails.entry(flow.ticket.clone()).or_default();
        if let Err(message) = step(core, &mut conn, &mut l, tail) {
            l.flow.as_mut().unwrap().note = message;
        }
        if l != before {
            finish(&l, &core.home)?;
            l.save(&mut conn)?;
        }
    }
    Ok(!live.is_empty())
}

fn binding(core: &Core, leg: &mut Leg, cwd: &str) -> Result<run::Run, String> {
    let status = core.status_dir();
    let load = || {
        let r = run::Run::load(&status, &leg.card)?.ok_or(crate::language::text("Original session history not found. Handoff paused.", "未找到原会话记录，交接暂停"))?;
        if !leg.matches(&r, cwd) {
            return Err::<_, String>(crate::language::text("Original session identity changed. Handoff paused.", "原会话身份已变化，交接暂停").into());
        }
        Ok(r)
    };
    let mut r = load()?;
    if !leg.inbox() && r.sid.is_none() {
        // The normal canvas poll binds Codex/Droid asynchronously. Keep that
        // same ownership check available even if JS stopped polling at launch.
        let item = poll::Item {
            id: leg.card.clone(),
            agent: leg.agent.clone(),
            cwd: cwd.into(),
            sid: None,
            started_at: leg.started_at,
        };
        core.monitor.lock().map_err(|_| msg_error())?.poll(
            &core.tmux,
            &core.home,
            vec![item],
            vec![],
            Default::default(),
        )?;
        r = load()?;
        if r.sid.is_none() && poll::now_ms().saturating_sub(r.started_at) > 8000 {
            return Err(crate::tr_format!(
                "Waiting for {} to link the original session. Check sign-in and permissions.", "正在等待 {} 绑定原会话，请检查登录或权限",
                leg.agent
            ));
        }
    }
    leg.sid.clone_from(&r.sid);
    Ok(r)
}

fn check_cards(core: &Core, l: &Launch) -> Result<(), String> {
    let state = store::load(&core.home)?.ok_or(crate::language::text("Can’t verify canvas. Handoff paused.", "无法核对画布，已暂停交接"))?;
    for leg in [&l.work, &l.check] {
        let actual = run::Run::load(&core.status_dir(), &leg.card)?.ok_or(crate::language::text("Can’t verify original card", "无法核对原卡片"))?;
        if !leg.matches(&actual, &l.workspace) {
            return Err(crate::language::text("Original session changed. Handoff paused.", "原会话已变化，交接暂停").into());
        }
        let card = state["cards"]
            .as_array()
            .and_then(|rows| rows.iter().find(|c| c["id"] == leg.card))
            .ok_or(crate::language::text("Waiting for the original card. Restore archived sessions first.", "正在等待原卡片，已归档的会话请先恢复"))?;
        if card["stationRun"] != l.id
            || card["agent"] != leg.agent
            || card["ws"] != l.workspace
            || card["cwd"].as_str().is_some_and(|cwd| cwd != l.workspace)
            || card["sid"]
                .as_str()
                .is_some_and(|id| Some(id) != actual.sid.as_deref())
        {
            return Err(crate::language::text("Card changed. Handoff paused.", "卡片已变化，交接暂停").into());
        }
    }
    if store::resolve_dir(&l.workspace)? != l.workspace {
        return Err(crate::language::text("Project folder changed. Handoff paused.", "项目目录已变化，交接暂停").into());
    }
    Ok(())
}

fn confirm_target(core: &Core, leg: &Leg, run: &run::Run) -> Result<(), String> {
    let name = format!("vc-{}", leg.card);
    if core.tmux.state(&name)? != PaneState::Live {
        return Err(crate::language::text("Original terminal exited. Nothing sent to other sessions.", "原终端已退出，未向其他会话发送").into());
    }
    let key = core
        .tmux
        .run(&["show-environment", "-t", &format!("={name}"), "VC_SESSION"])?;
    if key.trim() != format!("VC_SESSION={}", run.key) {
        return Err(crate::language::text("Original terminal identity changed. Handoff paused.", "原终端身份已变化，交接暂停").into());
    }
    // /new can move Codex to another thread without changing the pane PID.
    if run.agent == "codex" {
        let pid = core.tmux.run(&[
            "display-message",
            "-p",
            "-t",
            &format!("={name}:"),
            "#{pane_pid}",
        ])?;
        let sid = run.sid.as_deref().ok_or(crate::language::text("Missing Codex session ID", "缺少 Codex 会话 ID"))?;
        let pid = pid.trim().parse().map_err(|_| crate::language::text("Can’t verify Codex process", "无法核对 Codex 进程"))?;
        let root = history::root("codex").ok_or(crate::language::text("Can’t verify Codex folder", "无法核对 Codex 目录"))?;
        let logs = session_log::open_files(&[pid], &[pid]);
        let owned = codex::owned(
            &root,
            Path::new(&run.cwd),
            logs.get(&pid).map_or(&[], Vec::as_slice),
            Some(sid),
        );
        if !owned.is_some_and(|(id, _)| id == sid) {
            return Err(crate::language::text("Can’t verify the original Codex conversation yet. Nothing sent.", "暂时无法核对原 Codex 对话，未发送").into());
        }
    }
    Ok(())
}

fn step(
    core: &Core,
    conn: &mut Connection,
    l: &mut Launch,
    tail: &mut replies::Tail,
) -> Result<(), String> {
    let dir = l.path(&core.home)?;
    let flow = l.flow.as_mut().ok_or(msg_error())?;
    if flow.stage == Stage::Sending {
        // A crash between paste and the final SQLite write cannot prove
        // non-delivery. Continue listening, but never automatically resend.
        flow.stage = Stage::Uncertain;
        flow.offer(flow.role, prompts::pointer(&flow.ticket));
        flow.note = crate::language::text("Previous handoff result unknown. Check the original terminal. No automatic retry.", "上次交接结果未知，请核对原终端，不会自动重发").into();
    }
    let r = match flow.role {
        super::Role::Work => binding(core, &mut l.work, &l.workspace)?,
        super::Role::Check => binding(core, &mut l.check, &l.workspace)?,
    };
    let leg = flow.leg(&l.work, &l.check);
    if !leg.inbox() && r.sid.is_none() {
        return Ok(());
    }
    if flow.stage == Stage::Queued {
        let text = prompts::handoff(&dir, flow, leg)?;
        let baseline = if leg.inbox() {
            None
        } else {
            tail.read(&core.status_dir(), &r)
                .map(|(_, position)| position)
        };
        let _guard = core.monitor.lock().map_err(|_| msg_error())?;
        check_cards(core, l)?;
        if require_driver(core, conn, "work-station").is_err() {
            return Ok(());
        }
        let flow = l.flow.as_mut().unwrap();
        confirm_target(core, leg, &r)?;
        if leg.inbox() {
            // Re-publishing the same pointer is idempotent. Each report is
            // keyed by both the unique ticket and the original run key.
            store::save_bytes(
                &dir,
                &format!("{}.current", flow.role.name()),
                flow.ticket.as_bytes(),
            )?;
        } else {
            flow.baseline = baseline;
            let card = leg.card.clone();
            let mut reserved = false;
            let result = delivery::relay(core, &card, &r, text, || {
                let flow = l.flow.as_mut().unwrap();
                flow.stage = Stage::Sending;
                flow.note.clear();
                l.save(conn)?;
                reserved = true;
                Ok(())
            });
            if let Err(e) = result {
                let flow = l.flow.as_mut().unwrap();
                flow.stage = if e.uncertain {
                    Stage::Uncertain
                } else {
                    Stage::Queued
                };
                flow.note = e.message;
                if e.uncertain {
                    flow.offer(flow.role, prompts::pointer(&flow.ticket));
                }
                // Even if the same pre-send error recurs, clear the durable
                // reservation. An interrupted paste stays uncertain.
                if reserved {
                    l.save(conn)?;
                }
                return Ok(());
            }
        }
        let flow = l.flow.as_mut().unwrap();
        flow.stage = Stage::Waiting;
        flow.waiting_since = poll::now_ms();
        prompts::suggest_pickup(&dir, flow, &l.work, &l.check);
        return Ok(());
    }
    if flow.stage == Stage::Waiting {
        prompts::suggest_pickup(&dir, flow, &l.work, &l.check);
    }
    let text = if leg.inbox() {
        replies::mail(&dir, &flow.ticket, &r.key)?.map(|s| (s, 0))
    } else {
        tail.read(&core.status_dir(), &r)
    };
    if let Some((text, position)) = text {
        if let Some((signal, body)) = flow.parse(&text) {
            if body.len() > LIMIT || body.contains('\0') {
                flow.stage = Stage::Missing;
                flow.recovery = None;
                flow.note = crate::language::text("Ask the original agent for a plain-text report up to 128 KiB", "请原 Agent 提供 128 KiB 以内的纯文本报告").into();
                return Ok(());
            }
            store::save_bytes(&dir, &format!("report-{}.md", flow.ticket), body.as_bytes())?;
            flow.receive(signal, body);
        } else {
            flow.incomplete(position);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::{
        agents, digest,
        flow::{Flow, Role},
        report, tmux, uid,
    };
    use super::*;
    use std::{fs, os::unix::fs::symlink, sync::mpsc};

    // Test persistence and the native polling path without starting a process.
    // Only feed a receipt. No test asks tmux to attach or send anything.
    fn fixture() -> (Core, Connection, Launch, run::Run) {
        let home = crate::station::test_dir();
        let mut conn = db::open(&home).unwrap();
        let mut work = Leg::new("opencode".into());
        work.started_at = 1;
        let mut check = Leg::new("mimo".into());
        check.started_at = 2;
        let run = run::Run {
            key: format!("{}-{}", work.card, uid()),
            agent: work.agent.clone(),
            started_at: 1,
            sid: None,
            code_base: None,
            cwd: home.to_string_lossy().into_owned(),
        };
        let launch = Launch {
            id: uid(),
            issue: digest("issue"),
            code: "UI-1".into(),
            title: "test".into(),
            source: "linear.mine".into(),
            linear_project: None,
            version: "1".into(),
            at: 1,
            workspace: run.cwd.clone(),
            work,
            check,
            error: String::new(),
            flow: Some(Flow::new(3).unwrap()),
        };
        let core = Core {
            tmux: tmux::Tmux::new(&home),
            hooks: agents::write_hooks(&home).unwrap(),
            home,
            monitor: Default::default(),
            drivers: crate::driver_store::Access::mounted_for_test("work-station"),
            relay: mpsc::sync_channel(1).0,
        };
        run.save(
            &files::dir(&core.home, "status").unwrap(),
            &launch.work.card,
        )
        .unwrap();
        launch.save(&mut conn).unwrap();
        (core, conn, launch, run)
    }

    #[test]
    fn unmounted_drivers_cannot_advance_even_with_an_enabled_switch() {
        let (mut core, conn, l, _) = fixture();
        let mut tails = HashMap::new();
        assert!(tick(&core, &mut tails).unwrap());
        core.drivers = Default::default();
        assert!(!tick(&core, &mut tails).unwrap());
        assert!(tails.is_empty());
        assert_eq!(find(&conn, &l.id).unwrap().unwrap().flow, l.flow);
        fs::remove_dir_all(core.home).unwrap();
    }

    #[test]
    fn disconnected_legacy_disabled_and_replaced_sessions_never_advance() {
        crate::language::set(Some("zh-CN"));
        let (core, mut conn, mut l, mut run) = fixture();
        let mut tails = HashMap::new();
        let mut flow = l.flow.take().unwrap();
        let ticket = flow.ticket.clone();
        let dir = l.path(&core.home).unwrap();
        let reply = format!("{}\n测试依据\nVIMBER {ticket} READY", run.key);
        store::save_bytes(&dir, &format!("mail-{ticket}"), reply.as_bytes()).unwrap();
        assert!(report(&core.home, &conn, &l.id, &ticket).is_err());
        l.save(&mut conn).unwrap(); // pre-upgrade pair
        assert!(!tick(&core, &mut tails).unwrap());
        assert!(control(&core, &mut conn, &l.id, &ticket, Control::Stop).is_err());
        flow.waiting_since = 0;
        l.flow = Some(flow);
        l.check.started_at = 0;
        l.save(&mut conn).unwrap();
        assert!(!tick(&core, &mut tails).unwrap());
        l.check.started_at = 2;
        l.save(&mut conn).unwrap();
        db::toggle(&conn, "work-station", Some(false)).unwrap();
        assert!(!tick(&core, &mut tails).unwrap());
        db::toggle(&conn, "work-station", Some(true)).unwrap();
        run.started_at = 3;
        run.save(&core.status_dir(), &l.work.card).unwrap();
        assert!(tick(&core, &mut tails).unwrap());
        let latest = || find(&conn, &l.id).unwrap().unwrap().flow.unwrap();
        assert_eq!(latest().ticket, ticket);
        assert!(latest().note.contains("身份"));
        run.started_at = 1;
        run.save(&core.status_dir(), &l.work.card).unwrap();
        {
            let _lease = files::lock(&core.home, &l.issue).unwrap();
            tick(&core, &mut tails).unwrap();
            assert_eq!(latest().ticket, ticket);
        }
        tick(&core, &mut tails).unwrap();
        let next = latest();
        assert_eq!(next.role, Role::Check);
        assert_eq!(next.stage, Stage::Queued);
        assert_eq!(next.reports.len(), 1);
        assert_eq!(
            report(&core.home, &conn, &l.id, &ticket).unwrap(),
            "测试依据"
        );
        assert!(report(&core.home, &conn, &l.id, "../consensus").is_err());
        assert!(report(&core.home, &conn, &l.id, &next.ticket).is_err());
        assert!(control(&core, &mut conn, &l.id, &ticket, Control::Stop).is_err());
        assert!(control(&core, &mut conn, &l.id, &next.ticket, Control::Resume).is_err());
        control(&core, &mut conn, &l.id, &next.ticket, Control::Stop).unwrap();
        assert!(dir.join("closed").is_file());
        assert!(!tick(&core, &mut tails).unwrap() && tails.is_empty());
        assert!(control(&core, &mut conn, &l.id, &next.ticket, Control::Resume).is_err());
        let file = dir.join(format!("report-{ticket}.md"));
        fs::remove_file(&file).unwrap();
        symlink(dir.join("closed"), file).unwrap();
        assert!(report(&core.home, &conn, &l.id, &ticket).is_err());
        fs::remove_dir_all(core.home).unwrap();
    }

    #[test]
    fn unclaimed_terminal_prompts_offer_pickup_without_reinterpreting_it_as_receipt() {
        let (core, mut conn, mut l, _) = fixture();
        let mut tails = HashMap::new();
        let flow = l.flow.as_mut().unwrap();
        flow.waiting_since = 0;
        let ticket = flow.ticket.clone();
        l.save(&mut conn).unwrap();
        tick(&core, &mut tails).unwrap();
        let latest = || find(&conn, &l.id).unwrap().unwrap().flow.unwrap();
        assert!(latest().recovery.unwrap().text.contains("work.sh"));
        assert!(latest().reports.is_empty());
        let dir = l.path(&core.home).unwrap();
        store::save_bytes(&dir, &format!("read-{ticket}"), b"").unwrap();
        tick(&core, &mut tails).unwrap();
        assert_eq!(latest().recovery.unwrap().role, Role::Check);
        store::save_bytes(&dir, "check.online", b"").unwrap();
        tick(&core, &mut tails).unwrap();
        assert_eq!(latest(), l.flow.unwrap());
        fs::remove_dir_all(core.home).unwrap();
    }

    #[test]
    fn interrupted_send_is_never_requeued_and_still_accepts_exact_receipts() {
        let (core, mut conn, mut l, run) = fixture();
        let mut tails = HashMap::new();
        let flow = l.flow.as_mut().unwrap();
        flow.stage = Stage::Sending;
        let ticket = flow.ticket.clone();
        l.save(&mut conn).unwrap();
        for _ in 0..2 {
            tick(&core, &mut tails).unwrap();
            let seen = find(&conn, &l.id).unwrap().unwrap().flow.unwrap();
            assert_eq!(seen.stage, Stage::Uncertain);
            assert_eq!(seen.recovery.unwrap().text, prompts::pointer(&ticket));
            assert!(control(&core, &mut conn, &l.id, &ticket, Control::Resume).is_err());
        }
        let reply = format!("{}\n需授权\nVIMBER {ticket} BLOCKED", run.key);
        store::save_bytes(
            &l.path(&core.home).unwrap(),
            &format!("mail-{ticket}"),
            reply.as_bytes(),
        )
        .unwrap();
        tick(&core, &mut tails).unwrap();
        assert!(!tick(&core, &mut tails).unwrap());
        control(&core, &mut conn, &l.id, &ticket, Control::Resume).unwrap();
        let next = find(&conn, &l.id).unwrap().unwrap().flow.unwrap();
        assert_eq!(
            (next.stage, next.round, next.role),
            (Stage::Queued, 1, Role::Work)
        );
        assert_ne!(ticket, next.ticket);
        assert!(next.recovery.is_none());
        assert!(control(&core, &mut conn, &l.id, &ticket, Control::Resume).is_err());
        fs::remove_dir_all(core.home).unwrap();
    }
}
