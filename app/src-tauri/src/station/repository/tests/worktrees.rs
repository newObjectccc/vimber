use super::*;

impl Fixture {
    fn entry(&self, name: &str) -> Value {
        let repo = self.run(json!({"kind":"repository"})).unwrap();
        repo["entries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["name"] == name)
            .unwrap()
            .clone()
    }

    fn tree(&self, name: &str) -> PathBuf {
        let path = self.dir.join(format!("独立 树 {name}"));
        git(
            &self.repo,
            &["worktree", "add", "-qb", name, path.to_str().unwrap()],
        );
        path
    }

    fn plan(&self, change: &Value) -> Result<Value, String> {
        self.run(json!({"kind":"branchPlan","change":change}))
    }

    fn apply(&self, change: &Value, plan: &Value) -> Result<Value, String> {
        self.run(json!({"kind":"branchApply","change":change,"confirm":plan["confirm"]}))
    }
}

#[test]
fn switch_review_without_rebinding_or_writing_either_index() {
    let f = Fixture::new();
    f.seed();
    let other = f.tree("topic");
    fs::write(other.join("lines.txt"), "staged version\n").unwrap();
    git(&other, &["add", "lines.txt"]);
    fs::write(other.join("lines.txt"), "worktree version\n").unwrap();
    fs::write(other.join("未跟踪.txt"), "untracked\n").unwrap();
    fs::write(f.repo.join("lines.txt"), "session version\n").unwrap();
    let before = store::load(&f.home).unwrap();
    let key = f.entry("topic")["key"].clone();
    let stats = f.run(json!({"kind":"stats","keys":[key]})).unwrap();
    assert_eq!(stats["rows"][0]["pending"], 2);
    assert_eq!(stats["rows"][0]["ahead"], 0);
    let status = f
        .run(json!({"kind":"list","target":key,"preview":"work","path":"lines.txt"}))
        .unwrap();
    assert_eq!(status["root"], json!(other));
    assert_eq!(status["location"]["trees"], 2);
    assert_eq!(status["location"]["current"], false);
    assert_eq!(status["readOnly"], true);
    assert_eq!(status["private"], false);
    let patch = &status["preview"]["patch"];
    assert!(patch["text"].as_str().unwrap().contains("+worktree version"));
    assert!(patch["cached"]["text"]
        .as_str()
        .unwrap()
        .contains("+staged version"));
    assert_eq!(patch["hunks"], false);
    let token = &status["token"];
    for req in [
        json!({"kind":"stage","scope":"work","path":"lines.txt","stamp":patch["stamp"],"undo":false,"token":token}),
        json!({"kind":"commit","message":"wrong tree","token":token}),
        json!({"kind":"preview","direction":"push","token":token}),
        json!({"kind":"list","target":key,"preview":"session"}),
        json!({"kind":"list","target":"/tmp","preview":"work"}),
        json!({"kind":"patch","target":key,"scope":"work","path":"../secret","token":token}),
    ] {
        assert!(f.run(req).is_err());
    }
    assert_eq!(git(&other, &["show", ":lines.txt"]), "staged version");
    assert_eq!(git(&f.repo, &["diff", "--cached", "--name-only"]), "");
    assert_eq!(git(&f.repo, &["branch", "--show-current"]), "main");
    assert_eq!(before, store::load(&f.home).unwrap());
}

#[test]
fn compare_only_commits_from_merge_base_including_renames_and_protected_files() {
    let f = Fixture::new();
    let base = f.seed();
    let other = f.tree("review");
    git(&other, &["mv", "lines.txt", "新 名.txt"]);
    fs::write(other.join("feature.txt"), "committed\n").unwrap();
    fs::write(other.join(".env"), "not-for-preview\n").unwrap();
    git(&other, &["add", "."]);
    git(&other, &["commit", "-qm", "review commit"]);
    fs::write(other.join("feature.txt"), "staged\n").unwrap();
    git(&other, &["add", "feature.txt"]);
    fs::write(other.join("feature.txt"), "uncommitted\n").unwrap();
    fs::write(f.repo.join("main-only"), "not in feature\n").unwrap();
    git(&f.repo, &["add", "."]);
    git(&f.repo, &["commit", "-qm", "new main"]);
    let key = f.entry("review")["key"].clone();
    let req = json!({"kind":"list","target":key,"preview":"compare","path":"feature.txt"});
    let s = f.run(req.clone()).unwrap();
    assert_eq!(s["base"], base);
    assert_eq!(s["readOnly"], true);
    assert_eq!(s["comparison"]["count"], 1);
    assert!(s["comparison"]["log"].as_str().unwrap().contains("review commit"));
    assert_eq!(s["files"]["新 名.txt"]["old"], "lines.txt");
    assert_eq!(s["files"]["新 名.txt"]["change"], "R");
    assert!(s["files"]["main-only"].is_null());
    let p = &s["preview"]["patch"];
    assert_eq!(p["kind"], "compare");
    assert!(p["text"].as_str().unwrap().contains("+committed"));
    assert!(!p["text"].as_str().unwrap().contains("staged"));
    assert!(!p["text"].as_str().unwrap().contains("uncommitted"));
    let patch = |name: &str| {
        f.run(json!({"kind":"patch","target":key,"scope":"compare","token":s["token"],"path":name}))
    };
    assert_eq!(patch(".env").unwrap()["kind"], "protected");
    assert!(patch("新 名.txt").unwrap()["text"]
        .as_str()
        .unwrap()
        .contains("rename from lines.txt"));
    assert!(f.run(json!({"kind":"stage","scope":"compare","token":f.list()["token"],"path":"feature.txt","stamp":p["stamp"],"undo":false})).is_err());
    git(&f.repo, &["commit", "--allow-empty", "-qm", "moved again"]);
    assert_eq!(patch("feature.txt").unwrap_err(), msg_stale());
    assert_eq!(f.run(req).unwrap()["comparison"]["count"], 1);
}

#[test]
fn branch_and_worktree_creation_preserve_session_and_exclude_pending_files() {
    let f = Fixture::new();
    let head = f.seed();
    fs::write(f.repo.join("unsaved"), "stay").unwrap();
    let start = f.entry("main")["key"].clone();
    let add = json!({"op":"create","start":start,"name":"feature/分支","worktree":false});
    let plan = f.plan(&add).unwrap();
    assert!(plan["path"].is_null());
    assert_eq!(git(&f.repo, &["branch", "--list", "feature/分支"]), "");
    let result = f.apply(&add, &plan).unwrap();
    assert_eq!(result["entry"]["name"], "feature/分支");
    assert_eq!(result["entry"]["head"], head);
    assert!(result["entry"]["root"].is_null());
    assert!(f.apply(&add, &plan).is_err());
    let attach = json!({"op":"attach","branch":result["entry"]["key"]});
    let create = json!({"op":"create","start":start,"name":"fix/ui","worktree":true});
    for op in [attach, create] {
        let plan = f.plan(&op).unwrap();
        let dest = PathBuf::from(plan["path"].as_str().unwrap());
        assert!(dest.starts_with(f.home.join("worktrees")));
        assert!(!dest.exists());
        let receipt = f.apply(&op, &plan).unwrap();
        assert_eq!(receipt["entry"]["root"], plan["path"]);
        assert_eq!(git(&dest, &["branch", "--show-current"]), plan["name"]);
        assert_eq!(git(&dest, &["rev-parse", "HEAD"]), head);
        assert!(!dest.join("unsaved").exists());
        assert!(f.apply(&op, &plan).is_err());
    }
    assert_eq!(git(&f.repo, &["branch", "--show-current"]), "main");
    assert_eq!(git(&f.repo, &["status", "--porcelain"]), "?? unsaved");
    assert_eq!(f.list()["location"]["trees"], 3);
}

#[test]
fn switch_is_directory_specific_guarded_and_preview_bound() {
    crate::language::set(Some("zh-CN"));
    let f = Fixture::new();
    f.seed();
    let other = f.tree("parallel");
    git(&f.repo, &["branch", "idle"]);
    let current = f.entry("main")["key"].clone();
    let tree = f.entry("parallel")["key"].clone();
    let branch = f.entry("idle")["key"].clone();
    assert!(f
        .plan(&json!({"op":"switch","tree":current,"branch":tree}))
        .is_err());
    let switch = json!({"op":"switch","tree":tree,"branch":branch});
    let plan = f.plan(&switch).unwrap();
    assert_eq!(plan["from"], "parallel");
    assert_eq!(plan["path"], json!(other));
    assert!(f
        .apply(&json!({"op":"switch","tree":current,"branch":branch}), &plan)
        .is_err());
    fs::write(other.join("dirty"), "keep").unwrap();
    assert!(f.apply(&switch, &plan).unwrap_err().contains("未提交"));
    assert_eq!(git(&other, &["branch", "--show-current"]), "parallel");
    fs::remove_file(other.join("dirty")).unwrap();
    git(&f.repo, &["worktree", "lock", other.to_str().unwrap()]);
    assert!(f.apply(&switch, &plan).is_err());
    git(&f.repo, &["worktree", "unlock", other.to_str().unwrap()]);
    git(&f.repo, &["commit", "--allow-empty", "-qm", "new"]);
    git(&f.repo, &["branch", "-f", "idle", "HEAD"]);
    assert!(f.apply(&switch, &plan).unwrap_err().contains("重新核对"));
    let result = f.apply(&switch, &f.plan(&switch).unwrap()).unwrap();
    assert_eq!(result["entry"]["root"], json!(other));
    assert_eq!(git(&other, &["branch", "--show-current"]), "idle");
    assert_eq!(git(&f.repo, &["branch", "--show-current"]), "main");
    let switch = json!({"op":"switch","tree":current,"branch":f.entry("parallel")["key"]});
    assert_eq!(
        f.apply(&switch, &f.plan(&switch).unwrap()).unwrap()["entry"]["current"],
        true
    );
    assert_eq!(git(&f.repo, &["branch", "--show-current"]), "parallel");
}

#[test]
fn reject_arbitrary_locations_invalid_names_and_existing_destinations() {
    let f = Fixture::new();
    f.seed();
    let start = f.entry("main")["key"].clone();
    for name in [
        "",
        "--detach",
        "../test",
        "bad..name",
        "bad name",
        "-b",
        "HEAD",
        "@{-1}",
        "a.lock",
        "main",
        "main/child",
    ] {
        assert!(
            f.plan(&json!({"op":"create","name":name,"start":start,"worktree":false}))
                .is_err(),
            "{name}"
        );
    }
    for request in [
        json!({"kind":"branchPlan","change":{"op":"attach","branch":start,"path":"/tmp"}}),
        json!({"kind":"branchApply","change":{"op":"switch","tree":start,"branch":start},"confirm":"x","root":"/tmp"}),
        json!({"kind":"commit","token":"x","target":start,"message":"not writable"}),
    ] {
        assert!(serde_json::from_value::<Action>(request).is_err());
    }
    let create = json!({"op":"create","name":"safe","start":start,"worktree":true});
    let plan = f.plan(&create).unwrap();
    let path = Path::new(plan["path"].as_str().unwrap());
    fs::create_dir_all(path).unwrap();
    assert!(f.apply(&create, &plan).is_err());
    assert_eq!(git(&f.repo, &["branch", "--list", "safe"]), "");
    assert!(path.is_dir());
}

#[test]
fn detached_missing_locked_unborn_and_no_main_remain_explicit() {
    let f = Fixture::new();
    let initial = f.entry("main");
    assert_eq!(initial["head"], "");
    assert!(f
        .plan(&json!({"op":"create","start":initial["key"],"name":"x","worktree":false}))
        .is_err());
    f.seed();
    let detached = f.dir.join("detached");
    git(
        &f.repo,
        &["worktree", "add", "-q", "--detach", detached.to_str().unwrap()],
    );
    let e = f.entry("");
    assert_eq!(e["root"], json!(detached));
    assert_eq!(
        f.run(json!({"kind":"list","target":e["key"],"preview":"work"}))
            .unwrap()["branch"],
        "(detached)"
    );
    fs::rename(&detached, f.dir.join("moved")).unwrap();
    assert_eq!(f.entry("")["missing"], true);
    assert!(f.run(json!({"kind":"list","target":e["key"]})).is_err());
    git(&f.repo, &["branch", "-m", "trunk"]);
    assert!(f
        .run(json!({"kind":"list","preview":"compare"}))
        .unwrap_err()
        .contains("main"));
    assert_eq!(f.list()["branch"], "trunk");
}

#[test]
fn switch_never_overwrites_an_ignored_local_file_and_checks_operation_state() {
    crate::language::set(Some("zh-CN"));
    let f = Fixture::new();
    f.seed();
    fs::write(f.repo.join(".gitignore"), "cache.txt\n").unwrap();
    git(&f.repo, &["add", ".gitignore"]);
    git(&f.repo, &["commit", "-qm", "ignore local cache"]);
    git(&f.repo, &["switch", "-qc", "with-cache"]);
    fs::write(f.repo.join("cache.txt"), "new tracked file\n").unwrap();
    git(&f.repo, &["add", "-f", "cache.txt"]);
    git(&f.repo, &["commit", "-qm", "track cache"]);
    git(&f.repo, &["switch", "-q", "main"]);
    let change = json!({"op":"switch","tree":f.entry("main")["key"],"branch":f.entry("with-cache")["key"]});
    let plan = f.plan(&change).unwrap();
    let operation = f.repo.join(".git/MERGE_HEAD");
    fs::write(&operation, "in progress\n").unwrap();
    assert!(f.apply(&change, &plan).unwrap_err().contains("未完成"));
    fs::remove_file(operation).unwrap();
    fs::write(f.repo.join("cache.txt"), "local file\n").unwrap();
    assert_eq!(git(&f.repo, &["status", "--porcelain"]), "");
    assert!(f.apply(&change, &plan).unwrap_err().contains("覆盖"));
    assert_eq!(git(&f.repo, &["branch", "--show-current"]), "main");
    assert_eq!(
        fs::read_to_string(f.repo.join("cache.txt")).unwrap(),
        "local file\n"
    );
}

#[test]
fn an_unchecked_branch_is_comparable_only_by_its_own_repository_and_tip() {
    let f = Fixture::new();
    f.seed();
    git(&f.repo, &["switch", "-qc", "topic"]);
    fs::write(f.repo.join("lines.txt"), "topic only\n").unwrap();
    git(&f.repo, &["commit", "-qam", "edit"]);
    git(&f.repo, &["switch", "-q", "main"]);
    let key = f.entry("topic")["key"].clone();
    let compare = json!({"kind":"list","target":key,"preview":"compare"});
    let old = f.run(compare.clone()).unwrap();
    assert_eq!(old["root"], "");
    assert_eq!(old["comparison"]["count"], 1);
    assert!(old["preview"]["patch"]["text"]
        .as_str()
        .unwrap()
        .contains("topic only"));
    assert!(f
        .run(json!({"kind":"list","target":key,"preview":"work"}))
        .is_err());
    let different = Fixture::new();
    different.seed();
    git(&different.repo, &["branch", "topic"]);
    assert!(different.run(compare.clone()).is_err());
    assert!(f
        .run(json!({"kind":"stats","keys":vec![key.clone();17]}))
        .is_err());
    git(&f.repo, &["branch", "-f", "topic", "main"]);
    assert_eq!(
        f.run(json!({"kind":"patch","target":key,"scope":"compare","token":old["token"],"path":"lines.txt"}))
            .unwrap_err(),
        msg_stale()
    );
    let new = f.run(compare.clone()).unwrap();
    assert_eq!(new["comparison"]["count"], 0);
    assert_eq!(new["files"], json!({}));
    git(&f.repo, &["branch", "-d", "topic"]);
    assert!(f.run(compare).is_err());
}

#[test]
fn stale_previews_cannot_switch_a_recently_occupied_or_replaced_tree() {
    let f = Fixture::new();
    f.seed();
    let other = f.tree("other");
    git(&f.repo, &["branch", "free"]);
    let change = json!({"op":"switch","tree":f.entry("other")["key"],"branch":f.entry("free")["key"]});
    let plan = f.plan(&change).unwrap();
    let next = f.dir.join("new");
    git(
        &f.repo,
        &["worktree", "add", "-q", next.to_str().unwrap(), "free"],
    );
    assert!(f.apply(&change, &plan).is_err());
    assert_eq!(git(&other, &["branch", "--show-current"]), "other");
    git(&next, &["switch", "-qc", "replacement"]);
    let another = Fixture::new();
    another.seed();
    fs::rename(&other, f.dir.join("moved")).unwrap();
    std::os::unix::fs::symlink(&another.repo, &other).unwrap();
    assert!(f.apply(&change, &plan).is_err());
    assert_eq!(git(&another.repo, &["branch", "--show-current"]), "main");
}
