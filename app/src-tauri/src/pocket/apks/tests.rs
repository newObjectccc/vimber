use super::*;
use std::{fs, os::unix::fs::symlink};

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&path).unwrap();
        Self(fs::canonicalize(path).unwrap())
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn references_accept_local_links_and_quoted_paths_but_no_web_urls_or_hidden_paths() {
    let root = Path::new("/work/app");
    let text = "安装包 [下载](/work/app/输出/我的%20app.apk)。另见 `a b.APK`、./c.apk，\"debug build.apk\"。\n\
        [remote.apk](https://example.org/remote.apk) https://example.org/a.apk /work/app2/b.apk\n\
        `../elsewhere.apk` `.git/hidden.apk` `a/../b.apk` `fake.apk.txt` nope.apk.sha256\n\
        [包](%2e%2e%2fescape.apk) /private/elsewhere.apk file:///work/app/a.apk";
    let files: Vec<_> = references(text)
        .filter_map(|s| project_file(root, &s))
        .collect();
    assert_eq!(
        files,
        ["输出/我的 app.apk", "a b.APK", "c.apk", "debug build.apk"].map(|p| root.join(p))
    );
    assert!(project_file(Path::new("/"), "test.apk").is_none());
    assert!(project_file(root, "a\u{202e}txt.apk").is_none());
}

#[test]
fn adjacent_markdown_links_only_offer_the_local_apk_targets() {
    let root = Path::new("/work/app");
    let text = "[说明](README.md) 和 [下载](build/app%20(1).apk) \
        [`label.apk`](https://example.org/page) [`other.apk`](<output/demo v2.APK>)";
    let files: Vec<_> = references(text)
        .filter_map(|value| project_file(root, &value))
        .collect();
    assert_eq!(
        files,
        [
            root.join("build/app (1).apk"),
            root.join("output/demo v2.APK")
        ]
    );
}

#[test]
fn only_visible_final_answers_in_a_granted_history_can_offer_files() {
    let temp = Folder::new();
    let root = &temp.0;
    let make = |role: &str, phase: &str, name: &str| {
        fs::write(root.join(name), b"PK\x03\x04package").unwrap();
        json!({"type": "response_item", "payload": {"type":"message", "role":role, "phase":phase,
            "content":[{"type":"output_text", "text": format!("`{name}`")} ]}})
    };
    let mut hidden = make("assistant", "final_answer", "hidden.apk");
    hidden["isMeta"] = true.into();
    let rows = [
        make("user", "final_answer", "user.apk"),
        make("assistant", "commentary", "stream.apk"),
        make("tool", "final_answer", "tool.apk"),
        hidden,
        make("assistant", "final_answer", "test.apk"),
    ];
    let log = root.join("test.jsonl");
    fs::write(
        &log,
        rows.iter().map(|r| format!("{r}\n")).collect::<String>(),
    )
    .unwrap();
    let read = |scope| {
        messages(
            File::open(&log).unwrap(),
            "codex",
            "sid",
            "rev".into(),
            root,
            scope,
        )
        .unwrap()
    };
    let denied = read(None);
    assert!(denied.packages.paths.is_empty());
    let history = read(Some(root));
    assert_eq!(history.packages.paths.len(), 1);
    let offer = &history.messages.last().unwrap()["apks"][0];
    assert_eq!(offer["name"], "test.apk");
    assert_eq!(offer["size"], 11);
    assert_eq!(
        history.packages.paths[offer["key"].as_str().unwrap()],
        root.join("test.apk")
    );
    assert!(!serde_json::to_string(&history)
        .unwrap()
        .contains(root.to_str().unwrap()));
}

#[test]
fn symlinks_hard_links_directories_oversized_and_empty_files_cannot_be_downloaded() {
    let temp = Folder::new();
    let project = temp.0.join("app");
    fs::create_dir(&project).unwrap();
    let source = temp.0.join("external.apk");
    fs::write(&source, b"PK\x03\x04package").unwrap();
    symlink(&source, project.join("alias.apk")).unwrap();
    symlink(&temp.0, project.join("parent")).unwrap();
    fs::hard_link(&source, project.join("link.apk")).unwrap();
    fs::create_dir(project.join("directory.apk")).unwrap();
    File::create(project.join("large.apk"))
        .unwrap()
        .set_len(TOTAL as u64 + 1)
        .unwrap();
    fs::write(project.join("empty.apk"), []).unwrap();
    let mut catalog = Catalog::default();
    let offers = catalog.offers(
        &project,
        "alias.apk parent/external.apk link.apk directory.apk large.apk empty.apk",
    );
    assert_eq!(offers.len(), 6);
    assert!(offers
        .iter()
        .all(|f| f["key"].is_null() && f["issue"].is_string()));
    assert!(catalog.paths.is_empty());
}

#[test]
fn exact_bytes_sequential_offsets_and_file_identity_across_reads() {
    let temp = Folder::new();
    let path = temp.0.join("app.apk");
    let mut apk = vec![21; CHUNK + 5];
    apk[..4].copy_from_slice(b"PK\x03\x04");
    fs::write(&path, &apk).unwrap();
    let start = || Download {
        run: "binding".into(),
        key: file_id(&path, &fs::metadata(&path).unwrap()),
        path: path.clone(),
        offset: 0,
        hash: Sha256::new(),
        updated: Instant::now(),
    };
    let mut transfer = start();
    assert!(transfer.read("other", 0).is_err());
    assert!(transfer.read("binding", 1).is_err());
    let first = transfer.read("binding", 0).unwrap();
    assert_eq!(first["data"], STANDARD.encode(&apk[..CHUNK]));
    assert!(first["sha256"].is_null());
    assert!(transfer.read("binding", 0).is_err());
    let last = transfer.read("binding", CHUNK).unwrap();
    assert_eq!(last["data"], STANDARD.encode(&apk[CHUNK..]));
    assert_eq!(last["sha256"], digest(&apk));
    let mut replaced = start();
    replaced.read("binding", 0).unwrap();
    fs::rename(&path, temp.0.join("old.apk")).unwrap();
    fs::write(&path, &apk).unwrap();
    assert!(replaced.read("binding", CHUNK).is_err());
    fs::write(&path, b"not a package").unwrap();
    assert!(start().read("binding", 0).is_err());
}
