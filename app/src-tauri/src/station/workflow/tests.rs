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
