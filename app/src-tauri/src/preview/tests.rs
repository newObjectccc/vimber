use super::*;
use std::fs::OpenOptions;
use serde_json::json;
use std::os::unix::fs::symlink;

const PNG: &[u8] = include_bytes!("../../icons/128x128.png");
const OTHER_SIZE: &[u8] = include_bytes!("../../icons/32x32.png");

pub(super) struct Folder(pub(super) PathBuf);

impl Folder {
    pub(super) fn new() -> Self {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(root.join("project")).unwrap();
        fs::create_dir_all(root.join("generated_images/thread")).unwrap();
        Self(root.canonicalize().unwrap())
    }

    fn get(&self, label: &str, log: &str) -> Option<Vec<u8>> {
        let path = self.0.join("rollout.jsonl");
        fs::write(&path, log).unwrap();
        resolve(
            &tab(label),
            &self.0.join("generated_images/thread"),
            &self.0.join("project"),
            open_local(&path)?,
        )
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn tab(label: &str) -> Tab {
    Tab {
        label: label.into(),
        format: "PNG".into(),
        width: 128,
        height: 128,
    }
}

pub(super) fn reply(text: &str) -> String {
    json!({"type":"response_item", "payload":{"type":"message", "role":"assistant",
        "content":[{"type":"output_text", "text":text}]}})
    .to_string()
}

#[test]
fn generated_files_stay_in_the_current_thread_and_require_a_unique_match() {
    let dir = Folder::new();
    let images = dir.0.join("generated_images");
    let other = images.join("other");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("exec-aa1231de.png"), PNG).unwrap();
    let name = "exec-aa…1de.png";
    assert!(dir.get(name, "").is_none());
    fs::write(images.join("thread/exec-aa1231de.png"), PNG).unwrap();
    fs::write(images.join("thread/exec-aa4561de.png"), OTHER_SIZE).unwrap();
    assert_eq!(dir.get(name, "").as_deref(), Some(PNG));
    fs::write(images.join("thread/exec-aa4561de.png"), PNG).unwrap();
    assert!(dir.get(name, "").is_none(), "never guess by mtime");
    assert_eq!(dir.get("exec-aa1231de.png", "").as_deref(), Some(PNG));
}

#[test]
fn a_partial_log_record_does_not_hide_saved_images() {
    let dir = Folder::new();
    let generated = dir.0.join("generated_images/thread");
    let project = dir.0.join("project");
    fs::write(generated.join("saved.png"), PNG).unwrap();
    fs::write(project.join("linked.png"), PNG).unwrap();
    let log = dir.0.join("rollout.jsonl");
    let get = |label| resolve(&tab(label), &generated, &project, open_local(&log)?);

    // The last tool output alone may exceed the entire log window.
    File::create(&log)
        .unwrap()
        .set_len(20 * 1024 * 1024)
        .unwrap();
    assert_eq!(get("saved.png").as_deref(), Some(PNG));
    // A write split in the middle of a UTF-8 character leaves earlier rows intact.
    let mut bytes = reply("[diagram](linked.png)").into_bytes();
    bytes.extend_from_slice(b"\n{\"text\":\"\xe4\xb8");
    fs::write(log.as_path(), bytes).unwrap();
    assert_eq!(get("linked.png").as_deref(), Some(PNG));
}

#[test]
fn only_visible_assistant_links_in_this_project_are_candidates() {
    let dir = Folder::new();
    let docs = dir.0.join("project/文档");
    fs::create_dir(&docs).unwrap();
    fs::write(docs.join("a b.png"), PNG).unwrap();
    let linked = reply("[图](./文档/a%20b.png)");
    assert_eq!(dir.get("a b.png", &linked).as_deref(), Some(PNG));
    let absolute = reply(&format!("![图]({}/a b.png)", docs.display()));
    assert_eq!(dir.get("a b.png", &absolute).as_deref(), Some(PNG));
    for record in [
        linked.replace("assistant", "user"),
        linked.replace("assistant", "developer"),
        linked.replace("message", "function_call_output"),
        linked.replace("\"assistant\"", "\"assistant\",\"hidden\":true"),
        linked.replace("\"assistant\"", "\"assistant\",\"visibility\":\"internal\""),
        linked.replace("output_text\"", "output_text\",\"isVisible\":false"),
        linked.replace("\"assistant\"", "\"assistant\",\"phase\":\"commentary\""),
        reply("[文档/a b.png](https://example.invalid/a%20b.png)"),
        reply("文档/a b.png"),
    ] {
        assert!(dir.get("a b.png", &record).is_none(), "{record}");
    }
}

#[test]
fn no_directory_escape_hidden_files_symlinks_or_hard_links() {
    let dir = Folder::new();
    let source = dir.0.join("outside.png");
    fs::write(&source, PNG).unwrap();
    let cwd = dir.0.join("project");
    symlink(&dir.0, cwd.join("redirect")).unwrap();
    symlink(&source, cwd.join("link.png")).unwrap();
    fs::create_dir(cwd.join(".private")).unwrap();
    fs::write(cwd.join(".private/outside.png"), PNG).unwrap();
    for path in [
        "../outside.png",
        "%2e%2e/outside.png",
        ".private/outside.png",
        "redirect/outside.png",
        source.to_str().unwrap(),
    ] {
        assert!(dir
            .get("outside.png", &reply(&format!("[图]({path})")))
            .is_none());
    }
    assert!(dir.get("link.png", &reply("[图](link.png)")).is_none());
    fs::hard_link(source, cwd.join("other.png")).unwrap();
    assert!(dir.get("other.png", &reply("[图](other.png)")).is_none());
}

#[test]
fn refuse_invalid_headers_sizes_types_and_excessive_payloads() {
    let dir = Folder::new();
    let dest = dir.0.join("generated_images/thread/test.png");
    for data in [OTHER_SIZE, b"<svg></svg>", b"not an image", &PNG[..20]] {
        fs::write(&dest, data).unwrap();
        assert!(dir.get("test.png", "").is_none());
    }
    fs::write(&dest, PNG).unwrap();
    OpenOptions::new()
        .write(true)
        .open(&dest)
        .unwrap()
        .set_len(MAX_BYTES + 1)
        .unwrap();
    assert!(dir.get("test.png", "").is_none());
    for label in [
        "../test.png",
        "file:test.png",
        ".test.png",
        "…st.png",
        "te…a…st.png",
        "test.svg",
        "test.gif",
    ] {
        assert!(!tab(label).valid());
    }
    assert!(!Tab {
        width: 8192,
        height: 8192,
        ..tab("test.png")
    }
    .valid());
    assert!(!Tab {
        format: "JPG".into(),
        ..tab("test.jpg")
    }
    .accepts(PNG));
}
