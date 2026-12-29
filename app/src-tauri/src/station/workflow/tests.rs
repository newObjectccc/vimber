use super::super::test_dir;
use super::*;
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    time::{Duration, Instant},
};

struct Lab {
    home: PathBuf,
    workspace: PathBuf,
    c: Connection,
    item: Item,
}
impl Drop for Lab {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
        let _ = fs::remove_dir_all(&self.workspace);
    }
}
impl Lab {
    fn new() -> Self {
        let home = test_dir();
        let workspace = git::repo();
        let mut c = db::open(&home).unwrap();
        let item = Item {
            external: "xyz1".into(),
            title: "修复支付回调".into(),
            body: "只能扣一次款".into(),
            project: "PAY".into(),
            ..Item::default()
        }
        .finish("manual", "local")
        .unwrap();
        db::write(&mut c, |c| db::put(c, &item, true)).unwrap();
        store::save(&home,&json!({"workspaces":[{"path":workspace}],"cards":[{"ws":workspace,"agent":"codex","id":"c1","sid":"bound"}]})).unwrap();
        Self {
            home,
            workspace,
            c,
            item,
        }
    }

    fn plan(&self) -> Dispatch {
        Dispatch {
            id: uid(),
            plugin: "work-station".into(),
            items: vec![Ref {
                id: self.item.id.clone(),
                version: self.item.version.clone(),
            }],
            agent: "codex".into(),
            workspace: self.workspace.to_string_lossy().into(),
            card: None,
            sid: None,
            notes: "验证重复事件".into(),
            review: true,
            auto: false,
            isolated: false,
            expected_cwd: None,
            expected_base: None,
            expected_branch: None,
        }
    }

    fn managed(&mut self) -> Run {
        let mut plan = self.plan();
        plan.auto = true;
        let mut r = Run::new(plan, vec![self.item.clone()]);
        r.evidence = git::baseline(&r.workspace).unwrap();
        r.transition(Working, "test");
        db::write(&mut self.c, |c| db::insert(c, &r)).unwrap();
        r
    }

    fn change(&mut self) {
        let item = Item {
            title: "回调还需验证签名".into(),
            ..self.item.clone()
        }
        .finish("manual", "local")
        .unwrap();
        db::write(&mut self.c, |c| db::put(c, &item, true)).unwrap();
    }

    fn get(&self, id: &str) -> Run {
        db::find(&self.c, id).unwrap().unwrap()
    }
    fn wait(&self, id: &str) -> Run {
        let start = Instant::now();
        loop {
            let r = self.get(id);
            if !r.phase.worker() {
                return r;
            }
            assert!(
                start.elapsed() < Duration::from_secs(12),
                "worker did not finish: {:?}",
                r.phase
            );
            std::thread::park_timeout(Duration::from_millis(15));
        }
    }
    fn act(&self, r: &Run, kind: Kind) -> Result<Run, String> {
        action(
            &self.home,
            Action {
                id: r.id.clone(),
                seq: r.seq,
                kind,
                summary: "用户手动交付".into(),
                verification: "集成测试通过".into(),
                review_status: "pass".into(),
            },
        )
    }

    fn fixture(&self, interrupt: bool, same_sid: bool) -> Runtime {
        let file = self.home.join("mock-agent");
        let dev = uid();
        let review = if same_sid { dev.clone() } else { uid() };
        let text = r#"#!/bin/sh
set -eu
test "$1" = exec && test "$2" = --json && test "$3" = --sandbox
here=$(dirname "$0")
cat > "$here/$4.txt"
echo "$4" >> "$here/calls"
if [ "$4" = workspace-write ]; then
  echo '{"type":"thread.started","thread_id":"DEV_ID"}'
  echo '{"type":"turn.started"}'
  INSERT_DELAY
  echo 'after' > tracked.txt
  echo '{"type":"item.completed","item":{"type":"agent_message","text":"{\"status\":\"delivered\",\"summary\":\"development summary is private\",\"verification\":\"42 tests\"}"}}'
else
  test "$4" = read-only
  echo '{"type":"thread.started","thread_id":"REVIEW_ID"}'
  echo '{"type":"turn.started"}'
  echo '{"type":"item.completed","item":{"type":"agent_message","text":"{\"status\":\"pass\",\"summary\":\"looks good\",\"verification\":\"read patch\"}"}}'
fi
echo '{"type":"turn.completed"}'
"#.replace("DEV_ID",&dev).replace("REVIEW_ID",&review)
        .replace("INSERT_DELAY",if interrupt {"sleep 30"} else {":"});
        fs::write(&file, text).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o700)).unwrap();
        Runtime::fixture(file)
    }
}

#[test]
fn guided_drafts_attach_by_id_and_require_confirmation_and_evidence() {
    let lab = Lab::new();
    let mut p = lab.plan();
    p.card = Some("c1".into());
    assert!(dispatch(&lab.home, p.clone()).is_err());
    p.sid = Some("bound".into());
    let r = dispatch(&lab.home, p.clone()).unwrap();
    assert_eq!(r.phase, Draft);
    assert!(r.attached && r.card == "c1");
    assert_eq!(dispatch(&lab.home, p).unwrap().card, r.card);
    assert!(dispatch(&lab.home, lab.plan()).is_err());
    assert!(lab.act(&r, Kind::Deliver).is_err());
    let doing = lab.act(&r, Kind::Sent).unwrap();
    assert!(lab.act(&r, Kind::Sent).is_err());
    assert!(action(
        &lab.home,
        Action {
            id: r.id.clone(),
            seq: doing.seq,
            kind: Kind::Deliver,
            summary: "测试".into(),
            review_status: "pass".into(),
            verification: "".into()
        }
    )
    .is_err());
    lab.act(&doing, Kind::Deliver).unwrap();
    let review = lab.wait(&r.id);
    assert_eq!(review.phase, ReviewDraft);
    assert_ne!(review.review_card.as_deref(), Some(&*r.card));
    assert!(prompt(&lab.c, &r.id, true).unwrap().contains("集成测试通过"));
    let live = lab.act(&review, Kind::Sent).unwrap();
    let verdict = lab.act(&live, Kind::Reviewed).unwrap();
    assert_eq!(lab.act(&verdict, Kind::Accept).unwrap().phase, Accepted);
    assert!(db::item(&lab.c, &lab.item.id).is_err());
}

#[test]
fn managed_child_prompts_are_separate_and_only_one_review_is_created() {
    let mut lab = Lab::new();
    let r = lab.managed();
    let runtime = lab.fixture(false, false);
    work(&lab.home, r.clone(), Some(&runtime));
    let finished = lab.get(&r.id);
    assert_eq!(finished.phase, Verdict, "{}", finished.message);
    assert!(finished.verdict.contains("looks good"));
    assert_ne!(finished.sid, finished.review_sid);
    assert_eq!(finished.evidence.files, vec!["tracked.txt"]);
    let prompt = fs::read_to_string(lab.home.join("read-only.txt")).unwrap();
    assert!(prompt.contains("只能扣一次款") && prompt.contains("+after") && prompt.contains("42 tests"));
    assert!(!prompt.contains("development summary is private"));
    assert!(lab.act(&finished, Kind::Recheck).is_err());
    work(&lab.home, r.clone(), Some(&runtime)); // stale event
    assert_eq!(
        fs::read_to_string(lab.home.join("calls")).unwrap(),
        "workspace-write\nread-only\n"
    );
    assert_eq!(lab.act(&finished, Kind::Accept).unwrap().phase, Accepted);
}

#[test]
fn changed_requirement_stops_review_until_explicit_new_version() {
    let mut lab = Lab::new();
    let r = dispatch(&lab.home, lab.plan()).unwrap();
    let doing = lab.act(&r, Kind::Sent).unwrap();
    lab.change();
    lab.act(&doing, Kind::Deliver).unwrap();
    let paused = lab.wait(&r.id);
    assert_eq!(paused.phase, Paused);
    assert!(paused.review_card.is_none() && !paused.changed.is_empty());
    lab.act(&paused, Kind::UseNew).unwrap();
    let draft = lab.wait(&r.id);
    assert_eq!(draft.phase, ReviewDraft);
    assert!(draft.inputs[0].title.contains("修复"));
    assert!(prompt(&lab.c, &r.id, true).unwrap().contains("验证签名"));
}

#[test]
fn archive_only_hides_the_version_that_was_reviewed() {
    let mut lab = Lab::new();
    let r = dispatch(&lab.home, lab.plan()).unwrap();
    let doing = lab.act(&r, Kind::Sent).unwrap();
    lab.act(&doing, Kind::Deliver).unwrap();
    let draft = lab.wait(&r.id);
    let live = lab.act(&draft, Kind::Sent).unwrap();
    lab.change();
    let verdict = lab.act(&live, Kind::Reviewed).unwrap();
    let accepted = lab.act(&verdict, Kind::Accept).unwrap();
    assert_eq!(accepted.phase, Accepted);
    assert_eq!(accepted.inputs[0].version, lab.item.version);
    let next = db::item(&lab.c, &lab.item.id).unwrap();
    assert_ne!(next.version, lab.item.version);
    assert!(db::hide(&lab.c, &next.id, &lab.item.version, true).is_err());
    db::hide(&lab.c, &next.id, &next.version, true).unwrap();
    let feed = FeedState {
        source: next.source.clone(),
        account: next.account.clone(),
        ..FeedState::default()
    };
    for full in [true, false] {
        db::write(&mut lab.c, |c| db::sync(c, &feed, full, &[(next.clone(), true)])).unwrap();
        assert!(db::item(&lab.c, &next.id).is_err());
    }
    let newer = Item {
        title: "请增加一个退款回调场景".into(),
        ..next.clone()
    }
    .finish("manual", "local")
    .unwrap();
    db::write(&mut lab.c, |c| db::sync(c, &feed, true, &[(newer.clone(), true)])).unwrap();
    assert_eq!(db::item(&lab.c, &next.id).unwrap().version, newer.version);
    assert_eq!(lab.get(&r.id).inputs[0].version, lab.item.version);
}

#[test]
fn accepting_a_live_reread_survives_the_next_sync_of_that_version() {
    let mut lab = Lab::new();
    let r = dispatch(&lab.home, lab.plan()).unwrap();
    let doing = lab.act(&r, Kind::Sent).unwrap();
    lab.change();
    lab.act(&doing, Kind::Deliver).unwrap();
    let paused = lab.wait(&r.id);
    lab.act(&paused, Kind::UseNew).unwrap();
    let draft = lab.wait(&r.id);
    let live = lab.act(&draft, Kind::Sent).unwrap();
    let verdict = lab.act(&live, Kind::Reviewed).unwrap();
    // Model a feed that has not caught up to the direct read yet.
    db::write(&mut lab.c, |c| db::put(c, &lab.item, true)).unwrap();
    let accepted = lab.act(&verdict, Kind::Accept).unwrap();
    assert_ne!(accepted.review_inputs[0].version, lab.item.version);
    db::write(&mut lab.c, |c| db::put(c, &accepted.review_inputs[0], true)).unwrap();
    assert!(db::item(&lab.c, &lab.item.id).is_err());
    db::hide(&lab.c, &lab.item.id, &accepted.review_inputs[0].version, false).unwrap();
    assert_eq!(
        db::item(&lab.c, &lab.item.id).unwrap().version,
        accepted.review_inputs[0].version
    );
}

#[test]
fn interrupted_or_duplicate_workers_do_not_advance_a_run() {
    let mut lab = Lab::new();
    let r = lab.managed();
    let held = files::lock(&lab.home, &r.id).unwrap();
    recover(&lab.home, &mut lab.c).unwrap();
    assert_eq!(lab.get(&r.id).phase, Working);
    drop(held);
    recover(&lab.home, &mut lab.c).unwrap();
    let interrupted = lab.get(&r.id);
    assert_eq!(interrupted.phase, Uncertain);
    assert!(lab.act(&interrupted, Kind::Recheck).is_err());
    let manual = lab.act(&interrupted, Kind::TakeOver).unwrap();
    assert!(!manual.auto && manual.phase == Doing);
    lab.act(&manual, Kind::Cancel).unwrap();
    let r = lab.managed();
    work(&lab.home, r.clone(), Some(&lab.fixture(false, true)));
    assert_eq!(lab.get(&r.id).phase, Uncertain);
}

#[test]
fn cancellation_stops_the_child_and_never_starts_a_review() {
    let mut lab = Lab::new();
    let r = lab.managed();
    let runtime = lab.fixture(true, false);
    launch(
        &lab.home,
        r.clone(),
        files::lock(&lab.home, &r.id).unwrap(),
        Some(runtime),
    )
    .unwrap();
    let start = Instant::now();
    loop {
        let active = lab.get(&r.id);
        if active.sid.is_some() {
            assert_eq!(lab.act(&active, Kind::Cancel).unwrap().phase, Cancelling);
            break;
        }
        assert!(start.elapsed() < Duration::from_secs(6));
        std::thread::park_timeout(Duration::from_millis(25));
    }
    assert_eq!(lab.wait(&r.id).phase, Cancelled);
    assert_eq!(fs::read_to_string(lab.home.join("calls")).unwrap(), "workspace-write\n");
    assert_eq!(
        fs::read_to_string(lab.workspace.join("tracked.txt")).unwrap(),
        "before\n"
    );
}

#[test]
fn stale_items_and_claim_collisions_roll_back_the_whole_plan() {
    let mut lab = Lab::new();
    let p = lab.plan();
    let r = dispatch(&lab.home, p.clone()).unwrap();
    let another = Item {
        external: "different".into(),
        ..lab.item.clone()
    }
    .finish("manual", "local")
    .unwrap();
    db::write(&mut lab.c, |c| db::put(c, &another, true)).unwrap();
    let mut group = lab.plan();
    group.items.insert(
        0,
        Ref {
            id: another.id.clone(),
            version: another.version.clone(),
        },
    );
    assert!(dispatch(&lab.home, group.clone()).is_err());
    assert!(db::find(&lab.c, &group.id).unwrap().is_none());
    lab.act(&r, Kind::Cancel).unwrap();
    lab.change();
    assert!(dispatch(&lab.home, group.clone()).is_err());
    group.items.pop();
    assert!(dispatch(&lab.home, group).is_ok());
}
#[test]
fn preview_is_read_only_and_stale_revisions_cannot_dispatch() {
    crate::language::set(Some("zh-CN"));
    let lab = Lab::new();
    let mut plan = lab.plan();
    plan.auto = true;
    plan.isolated = true;
    let old = git::prepare(&plan.workspace, true).unwrap();
    plan.expected_base = Some(old.base);
    plan.expected_branch = Some("previous".into());
    let (path, _) = git::destination(&lab.home, &plan.workspace, &plan.id).unwrap();
    assert!(dispatch(&lab.home, plan.clone()).unwrap_err().contains("重新预览"));
    plan.expected_branch = Some(old.branch);
    plan.expected_base = Some("0".repeat(40));
    assert!(dispatch(&lab.home, plan.clone()).unwrap_err().contains("重新预览"));
    assert!(!Path::new(&path).exists());
    assert!(db::find(&lab.c, &plan.id).unwrap().is_none());
    assert!(git::destination(&lab.home, &plan.workspace, "../outside").is_err());
    assert!(git::destination(&lab.workspace, &plan.workspace, &plan.id).is_err());
}

#[test]
fn an_isolated_pair_uses_the_same_checkout_without_touching_a_dirty_project() {
    let mut lab = Lab::new();
    let mut p = lab.plan();
    p.isolated = true;
    assert!(dispatch(&lab.home, p.clone()).is_err());
    p.auto = true;
    fs::write(lab.workspace.join("tracked.txt"), "personal\n").unwrap();
    let mut run = Run::new(p, vec![lab.item.clone()]);
    assert!(git::baseline(run.cwd()).is_err());
    run.evidence = git::prepare(&run.workspace, true).unwrap();
    let (path, branch) = git::destination(&lab.home, &run.workspace, &run.id).unwrap();
    run.evidence.branch = branch;
    run.worktree = Some(path.clone());
    run.transition(Working, "test isolated");
    db::write(&mut lab.c, |c| db::insert(c, &run)).unwrap();

    // A second assignment in the logical project stays possible. A writer in
    // the *same checkout* is rejected, including a guided continuation.
    let mut other = Run::new(lab.plan(), vec![]);
    other.worktree = Some(path.clone());
    assert!(db::write(&mut lab.c, |c| db::insert(c, &other)).is_err());
    other.worktree = None;
    db::write(&mut lab.c, |c| db::insert(c, &other)).unwrap();
    work(&lab.home, run.clone(), Some(&lab.fixture(false, false)));
    let result = lab.get(&run.id);
    assert_eq!(result.phase, Verdict, "{}", result.message);
    assert_eq!(result.evidence.files, vec!["tracked.txt"]);
    assert!(result.evidence.branch.starts_with("vim-canvas/"));
    assert_eq!(
        fs::read_to_string(lab.workspace.join("tracked.txt")).unwrap(),
        "personal\n"
    );
    assert_eq!(
        fs::read_to_string(Path::new(&path).join("tracked.txt")).unwrap(),
        "after\n"
    );
    assert!(git::destination(&lab.home, &run.workspace, &run.id).is_err());
    assert_eq!(lab.act(&result, Kind::Accept).unwrap().phase, Accepted);
    assert!(Path::new(&path).is_dir());
}

#[test]
fn attached_checkout_is_verified_against_the_saved_card() {
    let lab = Lab::new();
    let mut plan = lab.plan();
    plan.card = Some("c1".into());
    plan.sid = Some("original".into());
    let path = lab.home.canonicalize().unwrap().display().to_string();
    store::save(
        &lab.home,
        &json!({"workspaces":[{"path":lab.workspace}],
        "cards":[{"ws":lab.workspace,"cwd":path,"agent":"codex","id":"c1","sid":"original"}]}),
    )
    .unwrap();
    assert!(dispatch(&lab.home, plan.clone()).is_err());
    plan.expected_cwd = Some(path.clone());
    assert_eq!(dispatch(&lab.home, plan).unwrap().cwd(), path);
}
#[test]
fn review_changes_require_a_reason_or_an_explicit_unsent_revision() {
    let lab = Lab::new();
    let mut p = lab.plan();
    p.card = Some("c1".into());
    p.sid = Some("bound".into());
    let r = dispatch(&lab.home, p.clone()).unwrap();
    p.notes.push('!');
    assert!(dispatch(&lab.home, p).is_err());
    let doing = lab.act(&r, Kind::Sent).unwrap();
    lab.act(&doing, Kind::Deliver).unwrap();
    let draft = lab.wait(&r.id);
    let reviewing = lab.act(&draft, Kind::Sent).unwrap();
    let act = |r: &Run, kind, summary: &str| {
        action(
            &lab.home,
            Action {
                id: r.id.clone(),
                seq: r.seq,
                kind,
                review_status: "changes".into(),
                summary: summary.into(),
                verification: String::new(),
            },
        )
    };
    let verdict = act(&reviewing, Kind::Reviewed, "missing case #17").unwrap();
    assert!(act(&verdict, Kind::Accept, "  ").is_err());
    let edit = lab.act(&verdict, Kind::SendBack).unwrap();
    assert!(lab.act(&verdict, Kind::SendBack).is_err());
    assert_eq!(lab.get(&r.id).phase, Returned);
    assert_eq!(edit.phase, Draft);
    assert!(edit.attached && !edit.auto && edit.review && edit.review_card.is_none());
    assert_eq!(edit.sid, r.sid);
    assert_eq!(edit.card, r.card);
    assert_ne!(edit.id, r.id);
    assert_eq!(edit.origin.as_deref(), Some(r.id.as_str()));
    assert!(prompt(&lab.c, &edit.id, false).unwrap().contains("missing case #17"));
    assert!(dispatch(&lab.home, lab.plan()).is_err());
    let doing = lab.act(&edit, Kind::Sent).unwrap();
    lab.act(&doing, Kind::Deliver).unwrap();
    let review2 = lab.wait(&edit.id);
    assert_ne!(review2.review_card, verdict.review_card);
    assert!(!prompt(&lab.c, &edit.id, true).unwrap().contains("missing case #17"));
    let live = lab.act(&review2, Kind::Sent).unwrap();
    let v2 = act(&live, Kind::Reviewed, "please check").unwrap();
    let accepted = act(&v2, Kind::Accept, "covered manually").unwrap();
    assert!(accepted.message.contains("covered manually"));
    assert_eq!(accepted.phase, Accepted);
}

#[test]
fn a_missing_original_card_does_not_consume_the_pending_verdict() {
    let lab = Lab::new();
    let r = dispatch(&lab.home, lab.plan()).unwrap();
    let doing = lab.act(&r, Kind::Sent).unwrap();
    lab.act(&doing, Kind::Deliver).unwrap();
    let live = lab.act(&lab.wait(&r.id), Kind::Sent).unwrap();
    let verdict = lab.act(&live, Kind::Reviewed).unwrap();
    assert!(lab.act(&verdict, Kind::SendBack).is_err());
    assert_eq!(lab.get(&r.id).phase, Verdict);
    assert!(dispatch(&lab.home, lab.plan()).is_err());
    assert_eq!(lab.act(&verdict, Kind::Accept).unwrap().phase, Accepted);
}
