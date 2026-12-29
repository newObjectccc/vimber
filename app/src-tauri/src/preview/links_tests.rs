use super::*;
use crate::preview::tests::{reply, Folder};
use serde_json::json;
use std::{fs, os::unix::fs::symlink};

#[test]
fn normal_terminal_paths_and_markdown_are_scoped_and_deduplicated() {
    let home = Folder::new();
    let cwd = home.0.join("project");
    let files = [
        "index.html",
        "演示 文档.HTM",
        "file.htm",
        ".report/work/index.html",
        "not.txt",
    ];
    for name in files {
        let file = cwd.join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, "<p>example</p>").unwrap();
    }
    let mut links = Candidates::new(&cwd, &home.0);
    links.text(&format!(
        "报告：[示例](<演示 文档.HTM>) · [原型](.report/work/index.html#try)\n\
        ./index.html file://{}/file.htm?version=2 ~/project/演示%20文档.HTM\n\
        [首页](index.html) [another](index.html)",
        cwd.display()
    ));
    assert_eq!(links.results.len(), 4);
    assert_eq!(links.results[0].label, "首页");
    assert_eq!(links.results[0].aliases, ["./index.html"]);
    assert_eq!(links.results[1].path, cwd.join("file.htm"));
    assert_eq!(links.results[2].label, "示例");
    assert_eq!(links.results[3].path, cwd.join(".report/work/index.html"));
    let mut unsafe_links = Candidates::new(&cwd, &home.0);
    unsafe_links.text(&format!(
        "https://host/index.html //host/file.htm file://host{} \
        [index.html](https://host/file.htm) .hidden/index.html not.txt ../project/index.html \
        index.html.bak %2e%2e/project/file.htm index.html%00",
        cwd.join("index.html").display()
    ));
    assert!(unsafe_links.results.is_empty());
}

#[test]
fn only_visible_answers_in_verified_logs_offer_pages() {
    let home = Folder::new();
    let cwd = home.0.join("project");
    for name in ["visible.html", "hidden.html"] {
        fs::write(cwd.join(name), "data").unwrap();
    }
    let yes = "报告 [Board](visible.html)";
    let no = "hidden.html";
    let log = home.0.join("log");
    for (agent, kind) in [
        ("pi", "message"),
        ("droid", "message"),
        ("claude", "assistant"),
        ("codex", "response_item"),
        ("grok", "session/update"),
    ] {
        let lines = match agent {
            "codex" => vec![reply(yes), reply(no).replace("response_item", "other")],
            "grok" => vec![
                json!({"method":kind,"params":{"sessionId":"s","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":yes}}}}).to_string(),
                json!({"method":kind,"params":{"sessionId":"s","update":{"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":no}}}}).to_string(),
                json!({"method":kind,"params":{"sessionId":"s","update":{"sessionUpdate":"turn_completed","stop_reason":"end_turn"}}}).to_string(),
            ],
            _ => vec![
                json!({"type":kind,"message":{"role":"assistant","content":[{"type":"text","text":yes},{"type":"thinking","text":no}]}}).to_string(),
                json!({"type":kind,"message":{"role":"user","content":no}}).to_string(),
                json!({"type":kind,"hidden":true,"message":{"role":"assistant","content":no}}).to_string(),
                json!({"type":kind,"message":{"role":"assistant","phase":"commentary","content":no}}).to_string(),
            ],
        };
        fs::write(&log, lines.join("\n")).unwrap();
        let mut links = Candidates::new(&cwd, &home.0);
        links.replies(File::open(&log).unwrap(), agent, "s");
        assert_eq!(links.results.len(), 1, "{agent}");
        assert_eq!(links.results[0].path, cwd.join("visible.html"));
        assert_eq!(links.results[0].label, "Board");
    }
}

#[test]
fn recheck_a_file_after_selection_and_keep_the_open_snapshot() {
    let home = Folder::new();
    let picked = home.0.join("outside.HTM");
    let plain = home.0.join("data.txt");
    fs::write(&plain, "content").unwrap();
    assert!(read_page(plain.clone()).is_err());
    fs::write(&picked, "<p>first</p>").unwrap();
    let page = read_page(picked.clone()).unwrap();
    for bad in [vec![0xff], vec![0], vec![b'a'; MAX_HTML as usize + 1]] {
        fs::write(&picked, bad).unwrap();
        assert!(read_page(picked.clone()).is_err());
    }
    fs::remove_file(&picked).unwrap();
    symlink(plain, &picked).unwrap();
    assert!(read_page(picked).is_err());
    assert_eq!(page.source, "<p>first</p>");
}
