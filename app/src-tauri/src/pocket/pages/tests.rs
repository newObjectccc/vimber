use super::*;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::os::unix::fs::symlink;
use std::path::PathBuf;

struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().simple().to_string());
        fs::create_dir_all(path.join("project/.report/demo/assets")).unwrap();
        Self(path.canonicalize().unwrap())
    }

    fn history(&self, body: &str) -> Messages {
        let row = |role: &str, phase: &str, text: &str| {
            json!({
                "type":"response_item", "payload":{"type":"message","role":role,"phase":phase,
                "content":[{"type":"output_text","text":text}]}
            })
        };
        let path = self.0.join("session.jsonl");
        let rows = [
            row("user", "final_answer", "user.html"),
            row("assistant", "commentary", "progress.html"),
            row("tool", "final_answer", "tool.html"),
            row("assistant", "final_answer", body),
        ];
        fs::write(
            &path,
            rows.iter().map(|r| format!("{r}\n")).collect::<String>(),
        )
        .unwrap();
        messages(
            File::open(path).unwrap(),
            "codex",
            "sid",
            "rev".into(),
            &self.0,
            None,
        )
        .unwrap()
    }

    fn open(&self, link: &str) -> Result<document::Document, &'static str> {
        let history = self.history(&format!("[link]({link})"));
        resolve(
            &history,
            &self.0.join("project"),
            &self.0,
            &digest(link.as_bytes()),
            None,
        )
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn only_links_already_in_a_visible_final_answer_are_offered() {
    let f = Folder::new();
    let log = f.history(
        "[报告](.report/a/index.html#ok) [foo.html](https://outside.invalid/index.html) ./a.HTM \n\
        http://localhost:4173/ [网页](http://127.0.0.1:4173/result.html) \n\
        [第二份](<图 片/report%20ok.html>)",
    );
    let all: Vec<_> = log
        .messages
        .iter()
        .filter_map(|m| m["pages"].as_array())
        .flatten()
        .collect();
    assert_eq!(all.len(), 5, "{all:?}");
    assert_eq!(all.iter().filter(|p| p["port"] == 4173).count(), 2);
    assert!(all.iter().any(|p| p["link"] == "图 片/report%20ok.html"));
    assert!(resolve(&log, &f.0, &f.0, &digest(b"user.html"), None).is_err());
    let many = (0..120).map(|i| format!(" f{i}.html")).collect::<String>();
    assert_eq!(offers(&many, &mut 32).len(), 32);
}

#[test]
fn an_explicit_link_never_extends_the_granted_project() {
    let f = Folder::new();
    let root = f.0.join("project");
    let sibling = f.0.join("sibling/.report/shared/index.html");
    fs::create_dir_all(sibling.parent().unwrap()).unwrap();
    fs::write(&sibling, "<h1>outside</h1>").unwrap();
    fs::write(root.join("a b.HTM"), "<h1>ok</h1>").unwrap();
    assert!(f.open("./a%20b.HTM").is_ok());
    assert!(f
        .open(&format!("file://{}/a%20b.HTM", root.display()))
        .is_ok());
    assert!(f.open("~/project/a%20b.HTM").is_ok());
    assert!(f.open(sibling.to_str().unwrap()).is_err());
    symlink(&sibling, root.join("link.html")).unwrap();
    fs::hard_link(&sibling, root.join("hard.html")).unwrap();
    fs::write(root.join(".secret.html"), "private").unwrap();
    for link in [
        "link.html",
        "hard.html",
        "missing.html",
        ".secret.html",
        "x/../a%20b.HTM",
        "%2E%2E/sibling/.report/shared/index.html",
        "file://host/file.htm",
        "//host/file.htm",
        "x.txt",
    ] {
        assert!(f.open(link).is_err(), "{link}");
    }
}

#[test]
fn document_first_then_bounded_relative_images_and_no_active_content() {
    let f = Folder::new();
    let dir = f.0.join("project/.report/demo");
    let png = include_bytes!("../../../icons/32x32.png");
    fs::write(dir.join("assets/图 片.png"), png).unwrap();
    fs::write(
        dir.join("assets/skin.css"),
        ".cover{background:url('图%20片.png')}/* </style><script> */",
    )
    .unwrap();
    fs::write(dir.join("index.html"), r##"<!doctype html><html><head>
      <meta http-equiv=refresh content="0;url=https://outside.invalid">
      <link rel="stylesheet" href="./assets/skin.css"><title>报告</title></head>
      <body onload="steal()"><h1 id="top">验收</h1>
      <a href="#top">Top</a><a href="https://evil.invalid/">remote</a>
      <img src="assets/图%20片.png" onerror="steal()" srcset="other.png 2x">
      <img src="assets/swapped.png"><img src="../escape.png"><img src="https://evil.invalid/image.png">
      <img src="password.txt"><img src=".hidden.png"><iframe src="other.html"></iframe>
      <script>steal()</script><form><input><button>Send</button>Stay</form></body></html>"##).unwrap();
    let doc = f.open(".report/demo/index.html").unwrap();
    let html = std::str::from_utf8(&doc.bytes).unwrap();
    for keep in [
        "验收",
        "报告",
        "Stay",
        "Send",
        "<button disabled",
        "data-vimber-anchor",
        "var(--vimber-image-1",
        "data-vimber-image=\"1\"",
    ] {
        assert!(html.contains(keep), "{keep}: {html}");
    }
    for remove in [
        "steal",
        "srcset",
        "<script",
        "<iframe",
        "<input",
        "http-equiv",
        "evil.invalid",
        "password.txt",
        ".hidden",
    ] {
        assert!(!html.contains(remove), "{remove}: {html}");
    }
    assert_eq!(doc.assets.len(), 2);
    symlink(dir.join("assets/图 片.png"), dir.join("assets/swapped.png")).unwrap();
    let mut p = Preview {
        run: "run".into(),
        content: Content::Document(doc),
        index: 0,
        offset: 0,
        updated: Instant::now(),
    };
    assert!(p.read("unrelated", 0, 0).is_err());
    assert!(p.read("run", 1, 0).is_err());
    assert_eq!(p.read("run", 0, 0).unwrap()["count"], 2);
    assert!(p.read("run", 0, 0).is_err());
    assert_eq!(p.read("run", 1, 0).unwrap()["data"], STANDARD.encode(png));
    let swapped = p.read("run", 2, 0).unwrap();
    assert_eq!(swapped["size"], 0);
    assert_eq!(swapped["partial"], true);
    assert!(p.read("run", 3, 0).is_err());
}

#[test]
fn reject_mislabeled_images_and_preserve_an_ordinary_report() {
    let f = Folder::new();
    let dir = f.0.join("project");
    let png = include_bytes!("../../../icons/32x32.png");
    fs::write(dir.join("bad.png"), b"<html>not an image</html>").unwrap();
    fs::write(dir.join("wrong.jpg"), png).unwrap();
    fs::write(dir.join("icon.png"), png).unwrap();
    fs::write(
        dir.join("index.html"),
        "<h1>ok</h1><img src='bad.png'><img src='wrong.jpg'><img src='icon.png'>",
    )
    .unwrap();
    let mut doc = f.open("index.html").unwrap();
    assert!(std::str::from_utf8(&doc.bytes)
        .unwrap()
        .contains("<h1>ok</h1>"));
    for n in 0..2 {
        doc.load(n).unwrap();
        assert!(doc.partial && doc.bytes.is_empty());
    }
    doc.load(2).unwrap();
    assert_eq!(doc.bytes, png);
}

#[test]
fn limits_on_html_images_and_sequential_chunks() {
    let f = Folder::new();
    let dir = f.0.join("project");
    fs::write(dir.join("empty.html"), "").unwrap();
    assert!(f.open("empty.html").is_err());
    fs::write(dir.join("big.html"), vec![b'a'; 2 * 1024 * 1024 + 1]).unwrap();
    assert!(f.open("big.html").unwrap().bytes.len() > 2 * 1024 * 1024);
    File::create(dir.join("big.html"))
        .unwrap()
        .set_len(crate::preview::html::MAX_HTML + 1)
        .unwrap();
    assert!(f.open("big.html").is_err());
    fs::write(dir.join("dense.html"), "<br>".repeat(300_001)).unwrap();
    assert!(f.open("dense.html").is_err());
    let images = (0..80)
        .map(|i| format!("<img src='{i}.png'>"))
        .collect::<String>();
    fs::write(
        dir.join("many.html"),
        format!("<p>{}</p>{images}", "图".repeat(CHUNK / 3)),
    )
    .unwrap();
    let doc = f.open("many.html").unwrap();
    assert_eq!(doc.assets.len(), 64);
    assert!(doc.partial);
    let mut p = Preview {
        run: "r".into(),
        content: Content::Document(doc),
        index: 0,
        offset: 0,
        updated: Instant::now(),
    };
    assert_eq!(
        p.read("r", 0, 0).unwrap()["data"].as_str().unwrap().len(),
        CHUNK / 3 * 4
    );
    assert!(p.read("r", 0, CHUNK - 1).is_err());
    assert!(p.read("r", 0, CHUNK).is_ok());
    p.updated -= Duration::from_secs(80);
    assert!(p.read("r", 1, 0).is_err());
}

#[test]
fn loopback_is_a_dedicated_port_and_static_paths_only() {
    for good in [
        "http://localhost:5173",
        "http://127.0.0.1:5173/docs/",
        "http://127.0.0.1:5173/.report/trip/index.html",
        "http://[::1]:5173/page.html#top",
    ] {
        assert_eq!(loopback(good).unwrap().port, 5173);
    }
    for bad in [
        "http://user@localhost:5173/",
        "http://localhost:80/",
        "http://localhost:5173/api/secret",
        "http://localhost:5173/../other.html",
        "http://localhost:5173/%2e%2e/secret.html",
        "http://localhost:5173/.env/",
        "http://localhost:5173/.report/",
        "http://localhost:5173/.report/.secret/index.html",
        "http://localhost:5173/.report/trip/../index.html",
        "http://localhost:5173/?token=s",
        "https://localhost:5173/",
        "http://127.1:5173/",
        "http://localhost.test:5173/",
        "http://192.168.1.2:5173/",
        "http://localhost:5173//evil.html",
        "http://localhost:5173@evil.invalid:5173/",
    ] {
        assert!(loopback(bad).is_none(), "{bad}");
    }
}

#[test]
fn same_server_css_and_images_work_but_redirects_and_other_types_do_not() {
    let f = Folder::new();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let link = format!("http://127.0.0.1:{port}/.report/preview/");
    let history = f.history(&format!("[Open]({link})"));
    let key = digest(link.as_bytes());
    assert!(resolve(&history, &f.0, &f.0, &key, None).is_err());
    assert!(resolve(&history, &f.0, &f.0, &key, Some(port - 1)).is_err());
    let task = std::thread::spawn(move || {
        for (path, status, mime, body) in [
            ("/.report/preview/", "200 OK", "text/html; charset=utf-8", "<link rel=stylesheet href='app.css'><img src='/pic.png'><img src='other.png'><img src='http://localhost:4000/photo.png'>"),
            ("/.report/preview/app.css", "200 OK", "text/css", "body{color:navy}"),
            ("/pic.png", "200 OK", "image/png", "png"),
            ("/.report/preview/other.png", "200 OK", "text/plain", "no"),
            ("/.report/preview/", "302 Found\r\nLocation: http://127.0.0.1:1/private.html", "text/html", "no"),
        ] {
            let (mut stream, _) = listener.accept().unwrap();
            let mut headers = BufReader::new(&stream).lines().map(Result::unwrap);
            assert_eq!(headers.next().unwrap(), format!("GET {path} HTTP/1.1"));
            for header in headers.take_while(|h| !h.is_empty()) {
                assert!(!header.to_lowercase().starts_with("authorization:"));
                assert!(!header.to_lowercase().starts_with("cookie:"));
            }
            let payload: &[u8] = if body == "png" { include_bytes!("../../../icons/32x32.png") } else { body.as_bytes() };
            write!(stream, "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", payload.len()).unwrap();
            stream.write_all(payload).unwrap();
        }
    });
    let mut page = resolve(&history, &f.0, &f.0, &key, Some(port)).unwrap();
    assert!(std::str::from_utf8(&page.bytes)
        .unwrap()
        .contains("color:navy"));
    assert_eq!(page.assets.len(), 2);
    page.load(0).unwrap();
    assert_eq!(page.bytes, include_bytes!("../../../icons/32x32.png"));
    page.load(1).unwrap();
    assert!(page.bytes.is_empty());
    assert!(resolve(&history, &f.0, &f.0, &key, Some(port)).is_err());
    task.join().unwrap();
}

const PNG: &[u8] = include_bytes!("../../../icons/32x32.png");

impl Folder {
    fn media_log(&self, rows: &[Value], agent: &str) -> Messages {
        let path = self.0.join("session.jsonl");
        fs::write(
            &path,
            rows.iter().map(|r| format!("{r}\n")).collect::<String>(),
        )
        .unwrap();
        messages(
            File::open(path).unwrap(),
            agent,
            "sid",
            "rev".into(),
            &self.0,
            None,
        )
        .unwrap()
    }

    fn picture(&self, link: &str) -> Result<document::Document, &'static str> {
        let history = self.history(&format!("![picture](<{link}>)"));
        let key = history.messages.last().unwrap()["pictures"][0]["key"]
            .as_str()
            .ok_or_else(changed)?;
        pictures::resolve(&history, &self.0.join("project"), &self.0, key, &[])
    }
}

#[test]
fn images_are_on_demand_and_never_grant_an_html_or_arbitrary_file_read() {
    let folder = Folder::new();
    let root = folder.0.join("project");
    let report = root.join(".report/demo/assets/图 x.png");
    fs::write(&report, PNG).unwrap();
    let history = folder.history(r#"![截图](<.report/demo/assets/图%20x.png> "Image title") [web](https://example.org/picture.png) [report](index.html 'Report') ./bare.webp。"#);
    let m = history.messages.last().unwrap();
    assert_eq!(m["pictures"].as_array().unwrap().len(), 2);
    assert_eq!(m["pages"].as_array().unwrap().len(), 1);
    let key = m["pictures"][0]["key"].as_str().unwrap();
    assert!(resolve(&history, &root, &folder.0, key, None).is_err());
    assert!(pictures::resolve(&history, &root, &folder.0, &digest(b"index.html"), &[]).is_err());
    assert!(pictures::resolve(&history, &root, &folder.0, "/tmp/x.png", &[]).is_err());
    let doc = pictures::resolve(&history, &root, &folder.0, key, &[]).unwrap();
    assert_eq!(doc.mime, "image/png");
    assert_eq!(doc.bytes, PNG);
    assert!(doc.assets.is_empty());
    assert!(folder
        .picture(&format!("file://{}", report.display()))
        .is_ok());
    assert!(folder
        .picture("~/project/.report/demo/assets/图%20x.png#v")
        .is_ok());
    fs::remove_file(&report).unwrap();
    assert!(pictures::resolve(&history, &root, &folder.0, key, &[]).is_err());
    let many = (0..100).map(|i| format!(" i{i}.png")).collect::<String>();
    assert_eq!(media::offers(&many, &mut 32, &mut 0).0.len(), 32);
}

#[test]
fn images_deny_untrusted_sources_and_check_mime_size_and_file_type_at_open() {
    let f = Folder::new();
    let root = f.0.join("project");
    let external = f.0.join("outside.png");
    fs::write(&external, PNG).unwrap();
    fs::write(root.join(".private.png"), PNG).unwrap();
    fs::write(root.join("broken.png"), b"<html>not an image").unwrap();
    fs::write(root.join("wrong.jpg"), PNG).unwrap();
    let large = File::create(root.join("large.png")).unwrap();
    large.set_len(document::MAX_PICTURE as u64 + 1).unwrap();
    symlink(&external, root.join("symlink.png")).unwrap();
    fs::hard_link(&external, root.join("hard.png")).unwrap();
    for bad in [
        "https://example.org/file.png",
        "http://localhost:1010/test.jpg",
        "//remote/share.png",
        "file://server/x.png",
        "../outside.png",
        "%2e%2e/outside.png",
        external.to_str().unwrap(),
        "x.svg",
        "bad.exe",
        "symlink.png",
        "hard.png",
        ".private.png",
        "broken.png",
        "wrong.jpg",
        "large.png",
        "missing.png",
    ] {
        assert!(f.picture(bad).is_err(), "{bad}");
    }
    let log = f.media_log(
        &["user", "tool", "assistant"].map(|role| {
            json!({
        "type":"response_item","payload":{"type":"message","phase":"commentary","role":role,
        "content":[{"type":"text","text":"![test](hidden.png)"}]}})
        }),
        "codex",
    );
    assert!(log.messages.iter().all(|p| p.get("pictures").is_none()));
}

#[test]
fn selected_mobile_photos_round_trip_without_paths_and_are_rechecked_on_tap() {
    let f = Folder::new();
    let dir = f.0.join("uploads/0123456789abcdef01234567");
    fs::create_dir_all(&dir).unwrap();
    let photo = dir.join("1-中文.png");
    fs::write(&photo, PNG).unwrap();
    fs::write(dir.join("2-notes.txt"), "note").unwrap();
    let log = f.media_log(
        &[json!({"type":"user","message":{"role":"user","content":
         format!("check\nRead the mobile attachments in this folder: {}",dir.display())}})],
        "claude",
    );
    let m = &log.messages[0];
    assert_eq!(m["text"], "check");
    let chips = &m["attachments"];
    assert!(chips[1].get("picture").is_none());
    let key = chips[0]["picture"].as_str().unwrap();
    assert_eq!(chips[0]["name"], "中文.png");
    let serialized = serde_json::to_string(&log).unwrap();
    assert!(!serialized.contains("uploads") && !serialized.contains("0123456789abcdef01234567"));
    let read = || pictures::resolve(&log, &f.0.join("project"), &f.0, key, &[]);
    assert_eq!(read().unwrap().bytes, PNG);
    fs::remove_file(&photo).unwrap();
    fs::write(f.0.join("other.png"), PNG).unwrap();
    symlink(f.0.join("other.png"), &photo).unwrap();
    assert!(read().is_err());
}

#[test]
fn embedded_images_use_only_visible_user_content_and_never_follow_a_pasted_tag() {
    let f = Folder::new();
    let encoded = STANDARD.encode(PNG);
    let photo =
        json!({"type":"input_image","image_url":format!("data:image/png;base64,{encoded}")});
    let row = |parts: Value| json!({"type":"response_item","payload":{"type":"message","role":"user","content":parts}});
    let mut hidden = photo.clone();
    hidden["hidden"] = true.into();
    let history=f.media_log(&[
        row(json!([{"type":"input_text","text":"<image name=[Image #1] path=\"/tmp/private.png\">"},photo,
            {"type":"input_text","text":"</image>"},{"type":"input_text","text":"hello"},hidden])),
        row(json!([photo])),
        row(json!([hidden])),
        row(json!([{"type":"tool_result"},photo])),
        row(json!([{"type":"input_image","image_url":"https://example.org/test.png"}])),
        row(json!([{"type":"input_text","text":"<image name=[Image #1] path=\"/secret.png\">\n</image>"}])),
    ],"codex");
    assert_eq!(history.messages.len(), 3);
    assert_eq!(history.messages[0]["text"], "hello");
    assert_eq!(history.messages[1]["text"], "");
    assert!(history.messages[2].get("attachments").is_none());
    assert_eq!(history.messages[2]["imageUnavailable"], true);
    assert!(!serde_json::to_string(&history)
        .unwrap()
        .contains("secret.png"));
    assert!(!serde_json::to_string(&history).unwrap().contains(&encoded));
    for m in &history.messages[..2] {
        assert_eq!(m["attachments"].as_array().unwrap().len(), 1);
        let key = m["attachments"][0]["picture"].as_str().unwrap();
        assert_eq!(
            pictures::resolve(&history, &f.0, &f.0, key, &[])
                .unwrap()
                .bytes,
            PNG
        );
    }
}

#[test]
fn supported_public_cli_photos_have_matching_bytes_and_no_serialized_data() {
    let f = Folder::new();
    let encoded = STANDARD.encode(PNG);
    let part = json!({"type":"image","mimeType":"image/png","data":encoded});
    let claude = json!({"type":"image","source":{
        "type":"base64","media_type":"image/png","data":encoded}});
    for agent in ["claude", "droid", "pi"] {
        let image = if agent == "claude" { &claude } else { &part };
        let kind = if agent == "claude" { "user" } else { "message" };
        let row = |role, parts| json!({"type":kind,"message":{"role":role,"content":parts}});
        let mut hidden = row("user", json!([image]));
        hidden["isSidechain"] = true.into();
        let history = f.media_log(
            &[
                row("user", json!([image,{"type":"text","text":"hello"}])),
                row("user", json!([image])),
                row("user", json!([{"type":"tool_result","content":[image]}])),
                row(
                    "user",
                    json!([{"type":"text","text":"<system-reminder>context"},image]),
                ),
                row("assistant", json!([image])),
                hidden,
            ],
            agent,
        );
        assert_eq!(history.messages.len(), 2, "{agent}");
        for m in &history.messages {
            let key = m["attachments"][0]["picture"].as_str().unwrap();
            assert_eq!(
                pictures::resolve(&history, &f.0, &f.0, key, &[])
                    .unwrap()
                    .bytes,
                PNG
            );
        }
        assert!(!serde_json::to_string(&history).unwrap().contains(&encoded));
    }
}

#[test]
fn grok_photos_require_a_bound_public_user_chunk_and_never_accept_private_events() {
    let f = Folder::new();
    let encoded = STANDARD.encode(PNG);
    let public = json!({"method":"session/update","params":{"sessionId":"sid","update":{
        "sessionUpdate":"user_message_chunk","content":{"type":"image","data":encoded,"mimeType":"image/png"}}}});
    let mut events = vec![public.clone()];
    for (path, value) in [
        ("/params/sessionId", json!("unrelated")),
        ("/method", json!("_x.ai/session/update")),
        ("/params/update/sessionUpdate", json!("agent_thought_chunk")),
        ("/params/update/sessionUpdate", json!("tool_call_update")),
        ("/params/update/sessionUpdate", json!("agent_message_chunk")),
        ("/params/update/content/type", json!("resource")),
        ("/params/update/content/mimeType", json!("image/svg+xml")),
    ] {
        let mut row = public.clone();
        *row.pointer_mut(path).unwrap() = value;
        events.push(row);
    }
    for path in ["", "/params", "/params/update", "/params/update/content"] {
        let mut row = public.clone();
        row.pointer_mut(path).unwrap()["_meta"] = json!({"isHidden":true});
        events.push(row);
    }
    let history = f.media_log(&events, "grok");
    assert_eq!(history.messages.len(), 1);
    let key = history.messages[0]["attachments"][0]["picture"]
        .as_str()
        .unwrap();
    assert_eq!(
        pictures::resolve(&history, &f.0, &f.0, key, &[])
            .unwrap()
            .bytes,
        PNG
    );
    assert!(!serde_json::to_string(&history).unwrap().contains(&encoded));
}

#[test]
fn videos_offer_only_final_links_and_seek_without_loading_the_movie() {
    let folder = Folder::new();
    let cwd = folder.0.join("project");
    let history = folder.history(
        "[watch](<.report/demo/a%20b.MP4#t=3>) [again](.report/demo/a%20b.MP4#t=3) \
         https://example.org/no.mp4 file://host/s.mov ./cut.m4v ~/film.webm ./clip.mov",
    );
    let files = history.messages.last().unwrap()["videos"]
        .as_array()
        .unwrap();
    assert_eq!(files.len(), 4);
    let key = files[0]["key"].as_str().unwrap();
    let path = cwd.join(".report/demo/a b.MP4");
    let open = || media::Video::resolve(&history, &cwd, &folder.0, &[], key);
    assert!(open().is_err());
    fs::write(&path, b"ordinary private text under the wrong extension").unwrap();
    assert!(open().is_err());
    let mut file = File::create(&path).unwrap();
    file.write_all(b"\0\0\0\x10ftypisom\0\0\0\0").unwrap();
    let offset = 23000 * CHUNK as u64;
    file.set_len(offset + 2).unwrap();
    let video = open().unwrap();
    let tail = video.read(offset).unwrap();
    assert_eq!(tail["size"], offset + 2);
    assert_eq!(tail["mime"], "video/mp4");
    assert_eq!(tail["data"], "AAA=");
    assert_eq!(
        video.read(0).unwrap()["data"].as_str().unwrap().len(),
        CHUNK / 3 * 4
    );
    assert!(video.read(1).is_err());
    assert!(video.read(offset + CHUNK as u64).is_err());
    assert!(pictures::resolve(&history, &cwd, &folder.0, key, &[]).is_err());
    assert!(media::Video::resolve(&history, &cwd, &folder.0, &[], "made-up").is_err());
    file.set_len(16).unwrap();
    assert!(video.read(0).is_err());
    let rebound = open().unwrap();
    fs::rename(&path, cwd.join("before.mp4")).unwrap();
    fs::copy(cwd.join("before.mp4"), &path).unwrap();
    assert!(rebound.read(0).is_err());
    fs::hard_link(&path, cwd.join("double.mp4")).unwrap();
    assert!(open().is_err());
}

#[test]
fn a_specific_extra_folder_can_supply_linked_media_but_not_pages_or_other_paths() {
    let f = Folder::new();
    let cwd = f.0.join("project");
    let extra = f.0.join("Movies");
    fs::create_dir_all(extra.join("album")).unwrap();
    fs::write(extra.join("album/pic.png"), PNG).unwrap();
    fs::write(
        extra.join("album/x.webm"),
        b"\x1a\x45\xdf\xa3\x9f\x42\x82\x84webm\x01\x02\x03\x04\x05",
    )
    .unwrap();
    fs::write(extra.join("index.html"), "private").unwrap();
    let history = f.history("[photo](~/Movies/album/pic.png) [film](~/Movies/album/x.webm)");
    let msg = history.messages.last().unwrap();
    let key = msg["pictures"][0]["key"].as_str().unwrap();
    let video = msg["videos"][0]["key"].as_str().unwrap();
    for roots in [
        vec![],
        vec![PathBuf::from("/")],
        vec![f.0.clone()],
        vec![cwd.clone()],
    ] {
        let root = roots.as_slice();
        assert!(pictures::resolve(&history, &cwd, &f.0, key, root).is_err());
        assert!(media::Video::resolve(&history, &cwd, &f.0, root, video).is_err());
    }
    let roots = [f.0.join("Pictures"), extra.clone()];
    let root = roots.as_slice();
    assert_eq!(
        media::path(&cwd, &f.0, root, "~/Pictures/sub/demo.png"),
        Some(f.0.join("Pictures/sub/demo.png"))
    );
    assert_eq!(
        pictures::resolve(&history, &cwd, &f.0, key, root)
            .unwrap()
            .bytes,
        PNG
    );
    assert_eq!(
        media::Video::resolve(&history, &cwd, &f.0, root, video)
            .unwrap()
            .read(0)
            .unwrap()["mime"],
        "video/webm"
    );
    assert!(f.open("~/Movies/index.html").is_err());
    for path in [
        "~/MoviesX/a.png",
        "../Movies/album/pic.png",
        "~/Movies/../x.webm",
        "~/Movies/%2ehidden/movie.mov",
        "file://network/share/x.webm",
        "~/Movies/.report/x.mp4",
    ] {
        assert!(media::path(&cwd, &f.0, root, path).is_none(), "{path}");
    }
    fs::rename(&extra, f.0.join("original")).unwrap();
    symlink(f.0.join("original"), &extra).unwrap();
    assert!(media::Video::resolve(&history, &cwd, &f.0, root, video).is_err());
    assert!(pictures::resolve(&history, &cwd, &f.0, key, root).is_err());
}

#[test]
fn high_resolution_pictures_can_cross_the_old_byte_and_pixel_limits() {
    let mut png = PNG.to_vec();
    png[16..20].copy_from_slice(&8000u32.to_be_bytes());
    png[20..24].copy_from_slice(&6000u32.to_be_bytes());
    png.resize(16 * 1024 * 1024 + 1, 0);
    assert!(document::Document::picture(png.clone(), "image/png").is_some());
    png[16..20].copy_from_slice(&9000u32.to_be_bytes());
    assert!(document::Document::picture(png, "image/png").is_none());
}

#[test]
fn quick_view_shrinks_large_images_without_modifying_originals_or_losing_alpha() {
    use image::{ImageFormat, Rgba, RgbaImage};
    use std::io::Cursor;
    for alpha in [255, 120] {
        let img = RgbaImage::from_pixel(1800, 900, Rgba([126, 63, 220, alpha]));
        let mut source = vec![];
        img.write_to(&mut Cursor::new(&mut source), ImageFormat::Png)
            .unwrap();
        let mut small = document::Document::picture(source.clone(), "image/png").unwrap();
        pictures::quick_view(&mut small);
        assert_eq!(small.original_size, None);
        assert_eq!(small.bytes, source);
        source.resize(2 * 1024 * 1024, 0);
        let mut view = document::Document::picture(source.clone(), "image/png").unwrap();
        pictures::quick_view(&mut view);
        assert_eq!(view.original_size, Some(source.len()));
        assert!(view.bytes.len() < source.len());
        let size = imagesize::blob_size(&view.bytes).unwrap();
        assert_eq!((size.width, size.height), (1440, 720));
        if alpha != 255 {
            assert_eq!(view.mime, "image/png");
            assert_eq!(
                image::load_from_memory(&view.bytes)
                    .unwrap()
                    .to_rgba8()
                    .get_pixel(0, 0)[3],
                alpha
            );
        } else {
            assert_eq!(view.mime, "image/jpeg");
        }
        let original = document::Document::picture(source.clone(), "image/png").unwrap();
        assert_eq!(source, original.bytes);
        assert_eq!(original.original_size, None);
    }
}
