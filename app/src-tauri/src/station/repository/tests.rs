use super::*;
use std::{fs, process::Command};

mod worktrees;

fn git(dir: &Path, args: &[&str]) -> String {
    let r = Command::new("/usr/bin/git")
        .current_dir(dir)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "user.name=Reviewer",
            "-c",
            "user.email=review@example.invalid",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(r.status.success(), "{args:?}: {}", String::from_utf8_lossy(&r.stderr));
    String::from_utf8(r.stdout).unwrap().trim().to_string()
}

struct Fixture {
    dir: PathBuf,
    home: PathBuf,
    repo: PathBuf,
    conn: Connection,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

impl Fixture {
    fn new() -> Self {
        let dir = super::super::test_dir().canonicalize().unwrap();
        let home = dir.join("canvas");
        let repo = dir.join("app");
        fs::create_dir_all(home.join("status")).unwrap();
        fs::create_dir(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        for (k, v) in [
            ("user.name", "Reviewer"),
            ("user.email", "review@example.invalid"),
            ("commit.gpgsign", "false"),
            ("core.hooksPath", "/dev/null"),
        ] {
            git(&repo, &["config", k, v]);
        }
        let conn = db::open(&home).unwrap();
        store::save(
            &home,
            &json!({"workspaces":[{"path":repo}],"cards":[{"id":"a","ws":repo,"agent":"codex"}]}),
        )
        .unwrap();
        Self { dir, home, repo, conn }
    }
    fn seed(&self) -> String {
        fs::write(
            self.repo.join("lines.txt"),
            (0..40).map(|i| format!("line {i}\n")).collect::<String>(),
        )
        .unwrap();
        git(&self.repo, &["add", "lines.txt"]);
        git(&self.repo, &["commit", "-qm", "base"]);
        initial_head(self.repo.to_str().unwrap()).unwrap()
    }
    fn run(&self, request: Value) -> Result<Value, String> {
        let tmux = Tmux { socket: format!("cd-test-{}", std::process::id()), conf: "/dev/null".into() };
        handle(&self.home, &self.conn, &tmux, "a", serde_json::from_value(request).unwrap())
    }
    fn list(&self) -> Value {
        self.run(json!({"kind":"list"})).unwrap()
    }
    fn patch(&self, scope: &str, path: &str) -> Value {
        self.run(json!({"kind":"patch","scope":scope,"token":self.list()["token"],"path":path}))
            .unwrap()
    }
    fn stage(&self, path: &str, undo: bool, hunk: Option<usize>) {
        self.try_stage(path, undo, hunk).unwrap();
    }
    fn try_stage(&self, path: &str, undo: bool, hunk: Option<usize>) -> Result<Value, String> {
        let scope = if undo { "staged" } else { "work" };
        let p = self.patch(scope, path);
        self.run(
            json!({"kind":"stage","token":self.list()["token"],"scope":scope,"path":path,
                    "stamp":p["stamp"],"undo":undo,"hunk":hunk}),
        )
    }
    fn sync(&self, direction: &str) -> Result<Value, String> {
        let token = self.list()["token"].clone();
        let plan = self.run(json!({"kind":"preview","token":token,"direction":direction}))?;
        self.run(json!({"kind":"sync","token":token,"direction":direction,"confirm":plan["confirm"]}))
    }
}

#[test]
fn stage_and_unstage_a_replaced_file_never_recurse_into_the_directory() {
    let f = Fixture::new();
    f.seed();
    let file = "lines.txt";
    let child = "lines.txt/draft";
    fs::remove_file(f.repo.join(file)).unwrap();
    fs::create_dir(f.repo.join(file)).unwrap();
    fs::write(f.repo.join(child), "draft").unwrap();
    fs::write(f.repo.join("lines.txt/other"), "other").unwrap();
    fs::write(f.repo.join("lines.txt.bak"), "unrelated").unwrap();
    f.stage("lines.txt.bak", false, None);
    let staged = || git(&f.repo, &["diff", "--cached", "--name-only"]);
    assert!(f.try_stage(child, false, None).is_err());
    assert_eq!(staged(), "lines.txt.bak");
    f.stage(file, false, None);
    assert_eq!(staged(), "lines.txt\nlines.txt.bak");
    f.stage(child, false, None);
    let before = staged();
    assert_eq!(before, "lines.txt\nlines.txt.bak\nlines.txt/draft");
    assert!(f.try_stage(file, true, None).is_err());
    assert_eq!(staged(), before);
    f.stage(child, true, None);
    f.stage(file, true, None);
    assert_eq!(staged(), "lines.txt.bak");
    assert_eq!(fs::read_to_string(f.repo.join(child)).unwrap(), "draft");
}

#[test]
fn replacing_a_directory_cannot_drop_or_restore_its_children_implicitly() {
    let f = Fixture::new();
    fs::create_dir(f.repo.join("notes")).unwrap();
    fs::write(f.repo.join("notes/one"), "one").unwrap();
    git(&f.repo, &["add", "notes/one"]);
    git(&f.repo, &["commit", "-qm", "base"]);
    fs::remove_dir_all(f.repo.join("notes")).unwrap();
    fs::write(f.repo.join("notes"), "new").unwrap();
    assert!(f.try_stage("notes", false, None).is_err());
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
    f.stage("notes/one", false, None);
    f.stage("notes", false, None);
    assert!(f.try_stage("notes/one", true, None).is_err());
    assert_eq!(git(&f.repo, &["show", ":notes"]), "new");
    f.stage("notes", true, None);
    assert_eq!(git(&f.repo, &["diff", "--cached", "--name-only"]), "notes/one");
    f.stage("notes/one", true, None);
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
    assert_eq!(fs::read_to_string(f.repo.join("notes")).unwrap(), "new");
}

#[test]
fn unstaging_a_rename_checks_the_old_path_for_staged_children() {
    let f = Fixture::new();
    f.seed();
    git(&f.repo, &["mv", "lines.txt", "moved"]);
    fs::create_dir(f.repo.join("lines.txt")).unwrap();
    fs::write(f.repo.join("lines.txt/pending"), "other").unwrap();
    git(&f.repo, &["add", "lines.txt/pending"]);
    let before = git(&f.repo, &["write-tree"]);
    assert!(f.try_stage("moved", true, None).is_err());
    assert_eq!(git(&f.repo, &["write-tree"]), before);
    f.stage("lines.txt/pending", true, None);
    f.stage("moved", true, None);
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
}

#[test]
fn initial_commit_literal_paths_and_unrelated_unstaged_changes() {
    let f = Fixture::new();
    let path = ":(glob)* 中 文.txt";
    fs::write(f.repo.join(path), "first\n").unwrap();
    fs::write(f.repo.join("other.txt"), "leave\n").unwrap();
    let before = git(&f.repo, &["status", "--porcelain"]);
    assert!(f.patch("work", path)["text"].as_str().unwrap().contains("+first"));
    assert_eq!(git(&f.repo, &["status", "--porcelain"]), before);
    f.stage(path, false, None);
    assert_eq!(
        git(
            &f.repo,
            &["-c", "core.quotePath=false", "diff", "--cached", "--name-only"]
        ),
        path
    );
    f.stage(path, true, None);
    assert_eq!(git(&f.repo, &["status", "--porcelain"]), before);
    f.stage(path, false, None);
    let token = f.list()["token"].clone();
    assert!(f.run(json!({"kind":"commit","token":token,"message":"  \n"})).is_err());
    f.run(json!({"kind":"commit","token":token,"message":"初始提交\n\nDetails."}))
        .unwrap();
    assert_eq!(
        git(
            &f.repo,
            &["-c", "core.quotePath=false", "ls-tree", "--name-only", "HEAD"]
        ),
        path
    );
    assert_eq!(git(&f.repo, &["log", "-1", "--format=%B"]), "初始提交\n\nDetails.");
    assert_eq!(git(&f.repo, &["status", "--porcelain"]), "?? other.txt");
}

#[test]
fn two_hunks_stage_and_reverse_independently_and_commit_the_index_only() {
    let f = Fixture::new();
    f.seed();
    let file = f.repo.join("lines.txt");
    let first = fs::read_to_string(&file).unwrap().replace("line 2\n", "AAA\n");
    let both = first.replace("line 35\n", "BBB\n");
    fs::write(&file, &both).unwrap();
    f.stage("lines.txt", false, Some(1));
    assert_eq!(git(&f.repo, &["status", "--porcelain"]), "MM lines.txt");
    assert!(f.patch("work", "lines.txt")["text"].as_str().unwrap().contains("+AAA"));
    assert!(f.patch("staged", "lines.txt")["text"]
        .as_str()
        .unwrap()
        .contains("+BBB"));
    f.stage("lines.txt", false, Some(0));
    f.stage("lines.txt", true, Some(1));
    f.run(json!({"kind":"commit","token":f.list()["token"],"message":"Just AAA"}))
        .unwrap();
    assert_eq!(git(&f.repo, &["show", "HEAD:lines.txt"]), first.trim_end());
    assert_eq!(fs::read_to_string(file).unwrap(), both);
}

#[test]
fn stale_worktree_index_branch_and_duplicate_actions_are_rejected() {
    let f = Fixture::new();
    f.seed();
    let name = "lines.txt";
    fs::write(f.repo.join(name), "reviewed").unwrap();
    let patch = f.patch("work", name);
    let token = f.list()["token"].clone();
    let stage =
        json!({"kind":"stage","scope":"work","token":token,"path":name,"stamp":patch["stamp"],"undo":false});
    fs::write(f.repo.join(name), "changed by agent").unwrap();
    assert_eq!(f.run(stage.clone()).unwrap_err(), msg_stale());
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
    f.stage(name, false, None);
    assert!(f.run(stage).is_err());
    let commit = json!({"kind":"commit","token":f.list()["token"],"message":"wrong"});
    fs::write(f.repo.join(name), "different content").unwrap();
    git(&f.repo, &["add", name]);
    assert_eq!(f.run(commit).unwrap_err(), msg_stale());
    let token = f.list()["token"].clone();
    git(&f.repo, &["switch", "-c", "new-branch"]);
    assert!(f.run(json!({"kind":"commit","token":token,"message":"wrong"})).is_err());
    assert_eq!(git(&f.repo, &["log", "-1", "--format=%s"]), "base");
}

#[test]
fn archived_session_uses_its_own_worktree_and_keeps_committed_range() {
    let f = Fixture::new();
    let base = f.seed();
    let other = f.dir.join("worktree");
    git(&f.repo, &["worktree", "add", "-qb", "task", other.to_str().unwrap()]);
    fs::write(f.repo.join("unrelated"), "not ours").unwrap();
    fs::write(other.join("lines.txt"), "done\n").unwrap();
    git(&other, &["commit", "-qam", "task done"]);
    fs::write(other.join("new"), "here").unwrap();
    store::save(
        &f.home,
        &json!({"workspaces":[{"path":f.repo}],"cards":[],
        "archive":[{"id":"a","agent":"codex","cwd":other,"ws":f.repo,"fork":{"base":base,"branch":"task"}}]}),
    )
    .unwrap();
    let s = f.list();
    assert_eq!(s["branch"], "task");
    assert_eq!(s["private"], true);
    assert_eq!(s["files"]["lines.txt"]["committed"], true);
    assert!(s["files"]["unrelated"].is_null());
    assert!(f.patch("session", "lines.txt")["text"]
        .as_str()
        .unwrap()
        .contains("+done"));
    assert!(f
        .run(json!({"kind":"patch","scope":"work","token":s["token"],"path":"../app/unrelated"}))
        .is_err());
    f.stage("new", false, None);
    assert_eq!(git(&other, &["diff", "--cached", "--name-only"]), "new");
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
    db::toggle(&f.conn, "codediff", Some(false)).unwrap();
    assert!(f.run(json!({"kind":"list"})).is_err());
}

#[test]
fn sensitive_and_special_files_are_not_opened_and_git_actions_are_typed() {
    let f = Fixture::new();
    f.seed();
    let secret = "do-not-preview";
    fs::write(f.repo.join(".env"), secret).unwrap();
    std::os::unix::fs::symlink(".env", f.repo.join("link")).unwrap();
    fs::write(f.repo.join("binary"), [0, 1, 2, 3]).unwrap();
    let p = f.patch("work", ".env");
    assert_eq!(p["kind"], "protected");
    assert!(!p.to_string().contains(secret));
    assert!(f
        .run(json!({"kind":"patch","token":f.list()["token"],"scope":"work","path":"link"}))
        .is_err());
    assert!(f.patch("work", "binary")["text"]
        .as_str()
        .unwrap()
        .contains("Binary files"));
    assert!(serde_json::from_value::<Action>(json!({"kind":"list","cwd":"/tmp"})).is_err());
    assert!(serde_json::from_value::<Action>(json!({"kind":"push","url":"/tmp"})).is_err());
}

#[test]
fn first_push_pull_and_diverged_branches_against_an_offline_remote() {
    let f = Fixture::new();
    f.seed();
    let remote = f.dir.join("origin.git");
    let peer = f.dir.join("peer");
    git(&f.dir, &["init", "--bare", "-qb", "main", remote.to_str().unwrap()]);
    assert!(f.sync("push").is_err());
    git(&f.repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    let token = f.list()["token"].clone();
    let preview = f
        .run(json!({"kind":"preview","token":token,"direction":"push"}))
        .unwrap();
    assert_eq!(preview["publish"], true);
    assert_eq!(preview["dest"], "origin/main");
    assert!(!preview.to_string().contains(remote.to_str().unwrap()));
    assert!(f
        .run(json!({"kind":"sync","token":token,"confirm":"no","direction":"push"}))
        .is_err());
    git(
        &f.repo,
        &["remote", "set-url", "origin", "https://example.invalid/other"],
    );
    assert!(f
        .run(json!({"kind":"sync","token":token,"confirm":preview["confirm"],"direction":"push"}))
        .is_err());
    git(&f.repo, &["remote", "set-url", "origin", remote.to_str().unwrap()]);
    f.sync("push").unwrap();
    assert_eq!(f.list()["upstream"], "origin/main");
    git(
        &f.dir,
        &["clone", "-q", remote.to_str().unwrap(), peer.to_str().unwrap()],
    );
    fs::write(peer.join("lines.txt"), "peer").unwrap();
    git(&peer, &["commit", "-qam", "peer"]);
    git(&peer, &["push", "-q"]);
    fs::write(f.repo.join("other"), "mine").unwrap();
    assert!(f.sync("pull").is_err());
    fs::remove_file(f.repo.join("other")).unwrap();
    f.sync("pull").unwrap();
    assert_eq!(git(&f.repo, &["log", "-1", "--format=%s"]), "peer");
    git(&f.repo, &["commit", "-qm", "ahead", "--allow-empty"]);
    let plan = f
        .run(json!({"kind":"preview","token":f.list()["token"],"direction":"push"}))
        .unwrap();
    assert!(plan["commits"].as_str().unwrap().contains("ahead"));
    f.sync("push").unwrap();
    git(&peer, &["pull", "--ff-only"]);
    git(&peer, &["commit", "-qm", "diverged", "--allow-empty"]);
    git(&peer, &["push", "-q"]);
    git(&f.repo, &["commit", "-qm", "local", "--allow-empty"]);
    assert!(f.sync("pull").is_err());
    assert!(f.sync("push").is_err());
    assert_eq!(git(&remote, &["log", "-1", "--format=%s"]), "diverged");
    assert_eq!(git(&f.repo, &["log", "-1", "--format=%s"]), "local");
}

#[test]
fn review_shows_both_halves_of_partial_stages_including_delete_then_recreate() {
    let f = Fixture::new();
    f.seed();
    let name = "lines.txt";
    fs::write(f.repo.join(name), "draft\n").unwrap();
    git(&f.repo, &["add", name]);
    fs::write(f.repo.join(name), "final\n").unwrap();
    let list = f.run(json!({"kind":"list","preview":"work"})).unwrap();
    assert_eq!(list["preview"]["path"], name);
    let patch = &list["preview"]["patch"];
    assert!(patch["text"].as_str().unwrap().contains("+final"));
    assert!(patch["cached"]["text"].as_str().unwrap().contains("+draft"));
    assert_ne!(patch["stamp"], patch["cached"]["stamp"]);
    // Git emits both D. and ? for the same name. A staged removal must
    // remain visible to the commit dialog, even if the file exists again.
    git(&f.repo, &["rm", "--cached", "-f", name]);
    let list = f.list();
    assert_eq!(list["files"][name]["index"], "D");
    assert_eq!(list["files"][name]["work"], "?");
    let p = f.patch("work", name);
    assert!(p["cached"]["text"].as_str().unwrap().contains("-line 0"));
    assert!(p["text"].as_str().unwrap().contains("+final"));
    f.stage(name, true, None);
    assert_eq!(fs::read_to_string(f.repo.join(name)).unwrap(), "final\n");
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
}

#[test]
fn rename_undo_is_index_only_and_conflicts_block_mutations() {
    let f = Fixture::new();
    f.seed();
    let dest = "renamed file.ts";
    git(&f.repo, &["mv", "lines.txt", dest]);
    let s = f.list();
    assert_eq!(s["files"][dest]["old"], "lines.txt");
    assert!(f.patch("staged", dest)["text"].as_str().unwrap().contains("rename to"));
    f.stage(dest, true, None);
    assert!(f.repo.join(dest).is_file());
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
    git(&f.repo, &["switch", "-c", "peer"]);
    fs::write(f.repo.join("lines.txt"), "theirs\n").unwrap();
    git(&f.repo, &["commit", "-am", "theirs"]);
    git(&f.repo, &["switch", "main"]);
    fs::write(f.repo.join("lines.txt"), "mine\n").unwrap();
    git(&f.repo, &["commit", "-am", "mine"]);
    let r = Command::new("/usr/bin/git")
        .current_dir(&f.repo)
        .args(["merge", "peer"])
        .output()
        .unwrap();
    assert!(!r.status.success());
    let s = f.list();
    assert_eq!(s["busy"], true);
    assert_eq!(s["files"]["lines.txt"]["conflict"], true);
    assert!(f
        .run(json!({"kind":"commit","token":s["token"],"message":"should not commit"}))
        .is_err());
    assert_eq!(git(&f.repo, &["log", "-1", "--format=%s"]), "mine");
}

#[test]
fn triangular_push_only_publishes_the_confirmed_ref_and_leaves_pull_target_alone() {
    crate::language::set(Some("zh-CN"));
    let f = Fixture::new();
    let base = f.seed();
    for name in ["origin", "personal"] {
        let repo = f.dir.join(name);
        git(&f.dir, &["init", "--bare", "-qb", "main", repo.to_str().unwrap()]);
        git(&f.repo, &["remote", "add", name, repo.to_str().unwrap()]);
    }
    f.sync("push").unwrap();
    git(&f.repo, &["switch", "-c", "topic", "--track", "origin/main"]);
    git(&f.repo, &["commit", "--allow-empty", "-qm", "local work"]);
    // Never quietly push the topic branch to the project's main.
    assert!(f.sync("push").unwrap_err().contains("分支名不同"));
    git(&f.repo, &["config", "remote.pushDefault", "personal"]);
    git(&f.repo, &["config", "push.followTags", "true"]);
    git(&f.repo, &["tag", "-a", "keep-local", "-m", "private tag"]);
    let plan = f
        .run(json!({"kind":"preview","token":f.list()["token"],"direction":"push"}))
        .unwrap();
    assert_eq!(plan["dest"], "personal/topic");
    assert_eq!(plan["publish"], false);
    assert_eq!(plan["commits"], "");
    f.sync("push").unwrap();
    assert_eq!(f.list()["upstream"], "origin/main");
    assert_eq!(git(&f.dir.join("origin"), &["rev-parse", "HEAD"]), base);
    assert_eq!(
        git(&f.dir.join("personal"), &["for-each-ref", "--format=%(refname)"]),
        "refs/heads/topic"
    );
    assert_eq!(
        git(&f.dir.join("personal"), &["rev-parse", "refs/heads/topic"]),
        f.list()["head"]
    );
}

#[test]
fn rejected_actions_keep_the_real_index_and_hook_policy_intact() {
    crate::language::set(Some("zh-CN"));
    let f = Fixture::new();
    f.seed();
    fs::write(f.repo.join("lines.txt"), "review\n").unwrap();
    let s = f.run(json!({"kind":"list","preview":"work"})).unwrap();
    assert_eq!(s["preview"]["path"], "lines.txt");
    let patch = &s["preview"]["patch"];
    let token = &s["token"];
    let stage = json!({"kind":"stage","scope":"work","path":"lines.txt","stamp":patch["stamp"],"token":token,"undo":false});
    let mut wrong = stage.clone();
    wrong["scope"] = "session".into();
    assert!(f.run(wrong).is_err());
    let lock = files::lock(&f.home, &format!("codediff:{}", f.repo.join(".git").display())).unwrap();
    assert!(f.run(stage.clone()).unwrap_err().contains("等待"));
    assert!(git(&f.repo, &["diff", "--cached"]).is_empty());
    drop(lock);
    f.run(stage).unwrap();
    let token = &f.list()["token"];
    let hooks = f.repo.join(".git/hooks");
    fs::create_dir_all(&hooks).unwrap();
    let hook = hooks.join("pre-commit");
    fs::write(&hook, "#!/bin/sh\necho 'hook-private-data' >&2\nexit 1\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    git(&f.repo, &["config", "core.hooksPath", hooks.to_str().unwrap()]);
    let err = f
        .run(json!({"kind":"commit","token":token,"message":"blocked"}))
        .unwrap_err();
    assert!(!err.contains("hook-private-data"));
    assert!(err.contains("钩子"));
    assert_eq!(git(&f.repo, &["log", "-1", "--format=%s"]), "base");
    assert_eq!(git(&f.repo, &["diff", "--cached", "--name-only"]), "lines.txt");
}
