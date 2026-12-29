use super::*;
use crate::codex_preview::tests::{reply, Folder};
use std::{fs, os::unix::fs::symlink};

const BOARD: &str = "<!doctype html>\n  <title>Board</title>\n<script src='main.js'></script>";
const PNG: &[u8] = include_bytes!("../../icons/32x32.png");

fn tab(label: &str) -> HtmlTab {
    HtmlTab {
        label: label.into(),
        lines: vec![(1, "<!doctype html>".into()), (2, "<title>Board".into())],
    }
}

fn find(dir: &Folder, tab: &HtmlTab, log: &str) -> Option<PathBuf> {
    let path = dir.0.join("session.jsonl");
    fs::write(&path, log).unwrap();
    resolve(
        tab,
        &dir.0.join("project"),
        &dir.0,
        File::open(path).unwrap(),
    )
    .map(|(p, _)| p)
}

#[test]
fn resolve_the_displayed_report_including_other_checkouts_and_narrow_tabs() {
    let dir = Folder::new();
    let a = dir.0.join("main/.report/board-drag/index.html");
    let b = dir.0.join("project/.report/other/index.html");
    for path in [&a, &b] {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, BOARD).unwrap();
    }
    let log = reply(&format!(
        "[report](.report/other/index.html) · [prototype]({}#demo)",
        a.display()
    ));
    assert!(find(&dir, &tab("index.html"), &log).is_none());
    assert_eq!(find(&dir, &tab("bo…rag/in…ml"), &log), Some(a.clone()));
    assert_eq!(find(&dir, &tab("other/i….html"), &log), Some(b.clone()));
    fs::write(&b, BOARD.replace("Board", "Other")).unwrap();
    assert_eq!(find(&dir, &tab("index.html"), &log), Some(a.clone()));
    let mut narrow = tab("i…ml");
    narrow.lines = vec![(0, "<title>Bo".into()), (0, "ard</title>".into())];
    assert_eq!(find(&dir, &narrow, &log), Some(a));
    narrow.lines.clear();
    assert!(find(&dir, &narrow, &log).is_none());
}

#[test]
fn require_a_visible_reply_local_scope_and_matching_source() {
    let dir = Folder::new();
    let project = dir.0.join("project");
    let file = project.join("my demo.HTM");
    let label = tab("my demo.HTM");
    fs::write(&file, BOARD).unwrap();
    let log = reply("[demo](./my%20demo.HTM)");
    assert_eq!(find(&dir, &label, &log), Some(file.clone()));
    for rejected in [
        log.replace("assistant", "user"),
        log.replace("message", "function_call_output"),
        log.replace("\"assistant\"", "\"assistant\",\"phase\":\"commentary\""),
        reply("my demo.HTM"),
    ] {
        assert!(find(&dir, &label, &rejected).is_none());
    }
    for link in [
        "../other/index.html",
        "%2e%2e/index.html",
        "file:///tmp/test.html",
        "//remote/demo.html",
        "https://example.invalid/a.html",
        ".private/index.html",
        ".report/.private/index.html",
        ".report/demo/.secret.html",
        ".report/demo/result.json",
        ".report/demo/../../index.html",
        "/etc/index.html",
    ] {
        assert!(target(&project, &dir.0, link).is_none(), "{link}");
    }
    let personal = dir
        .0
        .join(".local/share/agent-reports/tutorial/run/index.html");
    assert_eq!(
        target(&project, &dir.0, personal.to_str().unwrap()),
        Some(personal)
    );
    fs::write(&file, BOARD.replace("Board", "changed")).unwrap();
    assert!(find(&dir, &label, &log).is_none());
    fs::write(&file, format!("{BOARD}\0")).unwrap();
    assert!(find(&dir, &label, &log).is_none());
    fs::write(&file, BOARD).unwrap();
    fs::OpenOptions::new()
        .write(true)
        .open(&file)
        .unwrap()
        .set_len(MAX_HTML + 1)
        .unwrap();
    assert!(find(&dir, &label, &log).is_none());
}

#[test]
fn page_snapshot_and_script_permissions_are_separate_and_revocable_by_id() {
    let page = Page::new("index.html".into(), BOARD.into());
    let live = page.ticket.interactive.as_ref().unwrap();
    assert_ne!(&page.ticket.id, live);
    assert!(page.owns(live) && page.owns(&page.ticket.id));
    let other = Page::new("index.html".into(), "<h1>Static</h1>".into());
    assert!(other.ticket.interactive.is_none());
    assert!(!other.owns(live) && !other.owns(&page.ticket.id));
    let (head, body) = page.document(false).into_parts();
    let policy = head.headers["Content-Security-Policy"].to_str().unwrap();
    let html = String::from_utf8(body).unwrap();
    assert!(policy.contains("script-src 'nonce-") && policy.contains("connect-src 'none'"));
    assert_eq!(head.headers["Cache-Control"], "no-store");
    assert!(!html.contains(live));
    assert!(html.find("MessageChannel").unwrap() < html.find("main.js").unwrap());
    assert!(page.document(true).headers()["Content-Security-Policy"]
        .to_str()
        .unwrap()
        .contains("script-src 'unsafe-inline' vimber-preview:"));
}

#[test]
fn assets_are_local_typed_bounded_and_never_follow_links() {
    let dir = Folder::new();
    let cwd = dir.0.join("project");
    let assets = cwd.join("assets");
    fs::create_dir(&assets).unwrap();
    fs::write(assets.join("a b.png"), PNG).unwrap();
    fs::write(cwd.join("main.js"), "void 0").unwrap();
    fs::write(cwd.join("unlinked.png"), PNG).unwrap();
    fs::write(assets.join("other.html"), BOARD).unwrap();
    fs::write(assets.join(".secret.png"), PNG).unwrap();
    fs::write(assets.join("report.json"), "{}").unwrap();
    fs::write(dir.0.join("outside.png"), PNG).unwrap();
    symlink(&dir.0, assets.join("redirect")).unwrap();
    symlink(dir.0.join("outside.png"), assets.join("symlink.png")).unwrap();
    fs::hard_link(dir.0.join("outside.png"), assets.join("hard.png")).unwrap();
    let page = Page::new(cwd.join("index.html"), BOARD.into());
    let img = page.resource("assets/a%20b.png", false).unwrap();
    assert_eq!(img.headers()["Content-Type"], "image/png");
    assert_eq!(img.body(), PNG);
    assert!(page.resource("main.js", false).is_none());
    assert!(page.resource("main.js", true).is_some());
    for path in [
        "assets/other.html",
        "unlinked.png",
        "assets/.secret.png",
        "assets/report.json",
        "assets/redirect/outside.png",
        "assets/hard.png",
        "assets/symlink.png",
        "/outside.png",
        "assets/%2E%2e%2F..%2Foutside.png",
        "../outside.png",
    ] {
        assert!(page.resource(path, true).is_none(), "{path}");
    }
}
