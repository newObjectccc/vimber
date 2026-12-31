use super::*;
use std::{
    fs,
    os::unix::fs::{symlink, MetadataExt},
};
use tauri::ipc::Channel;
use uuid::Uuid;

const HOSTS: [&str; 15] = [
    "codex",
    "claude",
    "pi",
    "droid",
    "grok",
    "copilot",
    "cursor-agent",
    "kimi",
    "opencode",
    "mimo",
    "devin",
    "gemini",
    "qwen",
    "crush",
    "zcode",
];
struct Temp {
    user: PathBuf,
    data: PathBuf,
    vars: HashMap<String, String>,
}
impl Temp {
    fn new() -> Self {
        let user = std::env::temp_dir().join(format!("用户 'test' {}", Uuid::new_v4()));
        let data = user.join("my data");
        fs::create_dir_all(&data).unwrap();
        Self {
            user,
            data,
            vars: HashMap::new(),
        }
    }
    fn hosts(&self) -> Hosts<'_> {
        Hosts {
            user: self.user.clone(),
            data: &self.data,
            binary: self.user.join("Vimber 测试.app/Contents/MacOS/Vimber"),
            vars: &self.vars,
            installed: HOSTS.into_iter().map(String::from).collect(),
        }
    }
    fn broker(&self) -> Broker {
        Broker::new(&self.data, Channel::new(|_| Ok(()))).unwrap()
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        if let Ok(path) = super::super::broker::address(&self.data, false) {
            let _ = fs::remove_dir_all(path.parent().unwrap());
        }
        fs::remove_dir_all(&self.user).unwrap();
    }
}
fn grant(broker: &mut Broker) -> (String, String) {
    let (p, key) = Profile::issue(
        "private".into(),
        "reader".into(),
        vec![Uuid::new_v4().to_string()],
        None,
        false,
    )
    .unwrap();
    let id = p.id.clone();
    let mut grants = broker.grants().unwrap();
    grants.profiles.push(p);
    broker.update(grants).unwrap();
    (id, key)
}
fn token_for(hosts: &Hosts, id: &str, p: &Profile) -> String {
    let entry = hosts
        .inspect(p, id)
        .unwrap()
        .config
        .entry()
        .unwrap()
        .unwrap();
    config::token(&entry).unwrap().to_owned()
}

#[test]
fn native_shapes_have_independent_keys_and_resume_after_restart() {
    let t = Temp::new();
    let h = t.hosts();
    let mut broker = t.broker();
    let (id, manual) = grant(&mut broker);
    let report = h
        .change(&mut broker, &id, HOSTS.map(|s| (s.into(), true)).into())
        .unwrap();
    assert_eq!(report["errors"], json!({}));
    assert!(report["targets"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["state"] == "active"));
    drop(broker);
    let mut broker = t.broker();
    let mut grants = broker.grants().unwrap();
    let mut tokens = BTreeSet::new();
    for agent in HOSTS {
        let p = &grants.profiles[0];
        let key = token_for(&h, agent, p);
        assert_ne!(key, manual);
        assert!(tokens.insert(key.clone()));
        assert_eq!(
            grants.identify(&key),
            Some((id.clone(), Some(p.connections[agent].id.clone())))
        );
        let path = h.path(agent).unwrap();
        assert_eq!(path.metadata().unwrap().mode() & 0o777, 0o600);
        let original = fs::read_to_string(&path).unwrap();
        h.apply(&mut broker, &id, agent, true).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        // Read as a host would, without relying on the editor's path lookup.
        let doc = match agent {
            "codex" | "grok" => serde_json::to_value(
                &original.parse::<toml::Table>().unwrap()["mcp_servers"]["vim_canvas"],
            )
            .unwrap(),
            _ => {
                let root: Value = serde_json::from_str(&original).unwrap();
                match agent {
                    "opencode" | "mimo" | "crush" => root["mcp"]["vim_canvas"].clone(),
                    "zcode" => root["mcp"]["servers"]["vim_canvas"].clone(),
                    _ => root["mcpServers"]["vim_canvas"].clone(),
                }
            }
        };
        assert_eq!(config::token(&doc), Some(key.as_str()));
        if matches!(agent, "opencode" | "mimo") {
            assert_eq!(doc["type"], "local");
            assert_eq!(doc["command"], json!([h.binary, "--mcp"]));
            assert_eq!(doc["environment"]["VIM_CANVAS_HOME"], json!(t.data));
        } else {
            assert_eq!(doc["command"], json!(h.binary));
            assert_eq!(doc["args"], json!(["--mcp"]));
            assert_eq!(doc["env"]["VIM_CANVAS_HOME"], json!(t.data));
        }
        assert!(!doc["args"].to_string().contains(&key));
        assert!(!doc["command"].to_string().contains(&key));
        if agent == "copilot" {
            assert_eq!(doc["tools"], json!(["*"]));
        }
        if agent == "devin" {
            assert_eq!(doc["transport"], "stdio");
        }
    }
    for safe in [
        report.to_string(),
        broker.settings().to_string(),
        fs::read_to_string(t.data.join("mcp-clients.json")).unwrap(),
    ] {
        assert!(tokens.iter().all(|key| !safe.contains(key)));
        assert!(!safe.contains(&manual));
    }
    grants.paused = true;
    assert!(tokens.iter().all(|key| grants.identify(key).is_none()));
    let old = token_for(&h, "codex", &grants.profiles[0]);
    h.apply(&mut broker, &id, "codex", false).unwrap();
    let after = broker.grants().unwrap();
    assert_eq!(after.identify(&old), None);
    assert_eq!(after.identify(&manual), Some((id, None)));
    assert_eq!(
        tokens
            .iter()
            .filter(|k| after.identify(k).is_some())
            .count(),
        HOSTS.len() - 1
    );
}

#[test]
fn round_trip_keeps_other_servers_comments_and_foreign_data() {
    let t = Temp::new();
    let h = t.hosts();
    let mut b = t.broker();
    let (id, _) = grant(&mut b);
    for (agent,text,marker) in [
        ("codex","# custom\nmodel = 'demo'\n[mcp_servers.aux]\ncommand = 'unchanged' # test\n", "# test"),
        ("claude",r#"{"counter":12345678901234567890123,"mcpServers":{"other":{"command":"unchanged"}}}"#,"12345678901234567890123"),
        ("opencode","{\n // own theme\n \"mcp\": { \"other\": { \"type\":\"local\", \"command\":[\"unchanged\"] }, },\n}","// own theme"),
        ("opencode","{\"mcp\":{\"servers\":{\"test\":{\"command\":\"unchanged\"}}}}","\"servers\""),
    ] {
        let path=h.path(agent).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path,text).unwrap();
        for enabled in [true,false] {
            h.apply(&mut b,&id,agent,enabled).unwrap();
            let saved=fs::read_to_string(&path).unwrap();
            assert_eq!(saved.contains("vim_canvas"),enabled);
            assert!(saved.contains("unchanged") && saved.contains(marker));
        }
    }
}

#[test]
fn conflicts_and_manual_entries_are_not_adopted_or_overwritten() {
    let t = Temp::new();
    let h = t.hosts();
    let mut b = t.broker();
    let (id, key) = grant(&mut b);
    let path = h.path("claude").unwrap();
    let own = json!({"mcpServers":{"vim_canvas":h.entry("claude",&key).unwrap()}}).to_string();
    for (text, reason) in [
        ("oops", "invalid"),
        ("[]", "invalid"),
        (r#"{"mcpServers":false}"#, "invalid"),
        (r#"{"mcpServers":{},"mcp\u0053ervers":{}}"#, "invalid"),
        (
            r#"{"mcpServers":{"vim_canvas":{"disabled":true}}}"#,
            "conflict",
        ),
        (&own, "manual"),
    ] {
        fs::write(&path, text).unwrap();
        assert_eq!(h.apply(&mut b, &id, "claude", true), Err(reason));
        assert_eq!(fs::read_to_string(&path).unwrap(), text);
    }
    let (other, _) = grant(&mut b);
    h.apply(&mut b, &id, "codex", true).unwrap();
    assert_eq!(h.apply(&mut b, &other, "codex", true), Err("occupied"));
    assert!(h.apply(&mut b, &id, "custom", true).is_err());
    let report = h
        .change(
            &mut b,
            &id,
            [("claude".into(), true), ("pi".into(), true)].into(),
        )
        .unwrap();
    assert_eq!(report["errors"], json!({"claude":"manual"}));
    assert!(!report.to_string().contains(&key));
    assert!(b.grants().unwrap().profiles[0]
        .connections
        .contains_key("pi"));
}

#[test]
fn disconnect_revokes_even_if_user_edited_the_entry() {
    let t = Temp::new();
    let h = t.hosts();
    let mut b = t.broker();
    let (id, _) = grant(&mut b);
    h.apply(&mut b, &id, "pi", true).unwrap();
    let key = token_for(&h, "pi", &b.grants().unwrap().profiles[0]);
    let path = h.path("pi").unwrap();
    let text = fs::read_to_string(&path)
        .unwrap()
        .replace("--mcp", "--user-edit");
    fs::write(&path, &text).unwrap();
    assert_eq!(h.apply(&mut b, &id, "pi", false), Err("retained"));
    assert_eq!(fs::read_to_string(path).unwrap(), text);
    assert_eq!(b.grants().unwrap().identify(&key), None);
}

#[test]
fn repairs_require_an_explicit_request_and_rotate_credentials() {
    let t = Temp::new();
    let mut h = t.hosts();
    let mut b = t.broker();
    let (id, _) = grant(&mut b);
    h.apply(&mut b, &id, "grok", true).unwrap();
    let mut grants = b.grants().unwrap();
    let old = token_for(&h, "grok", &grants.profiles[0]);
    h.binary = t.user.join("moved");
    assert_eq!(
        h.inspect(&grants.profiles[0], "grok").unwrap().state,
        "moved"
    );
    h.apply(&mut b, &id, "grok", true).unwrap();
    grants = b.grants().unwrap();
    assert!(grants.identify(&old).is_none());
    fs::remove_file(h.path("grok").unwrap()).unwrap();
    assert_eq!(
        h.inspect(&grants.profiles[0], "grok").unwrap().state,
        "missing"
    );
    h.apply(&mut b, &id, "grok", true).unwrap();
    h.installed.clear();
    h.apply(&mut b, &id, "grok", false).unwrap();
    assert!(!fs::read_to_string(h.path("grok").unwrap())
        .unwrap()
        .contains("vim_canvas"));
}

#[test]
fn rejects_redirects_special_files_and_stale_writes() {
    let mut t = Temp::new();
    t.vars.insert("CODEX_HOME".into(), "/unrelated".into());
    let h = t.hosts();
    assert_eq!(h.path("codex"), Err("unsafe"));
    let path = h.path("claude").unwrap();
    let personal = t.data.join("personal");
    fs::write(&personal, "{}").unwrap();
    symlink(&personal, &path).unwrap();
    assert_eq!(files::read(&t.user, &path), Err("unsafe"));
    symlink(&t.data, t.user.join(".factory")).unwrap();
    assert_eq!(
        files::read(&t.user, &h.path("droid").unwrap()),
        Err("unsafe")
    );
    fs::remove_file(&path).unwrap();
    fs::hard_link(&personal, &path).unwrap();
    assert_eq!(files::read(&t.user, &path), Err("unsafe"));
    fs::remove_file(&path).unwrap();
    fs::write(&path, "newer").unwrap();
    assert_eq!(
        files::replace(&t.user, &path, Some("older"), "changed"),
        Err("changed")
    );
    assert_eq!(fs::read_to_string(path).unwrap(), "newer");
    assert_eq!(fs::read_to_string(personal).unwrap(), "{}");
}

#[test]
fn respects_private_homes_but_keeps_keys_out_of_repositories() {
    let mut t = Temp::new();
    t.vars.insert("FACTORY_HOME".into(), "~/ignored".into());
    t.vars.insert("CODEX_HOME".into(), "~/src/proj/cli".into());
    t.vars.insert("CLAUDE_CONFIG_DIR".into(), "~/tools".into());
    t.vars.insert("XDG_CONFIG_HOME".into(), "~/xdg".into());
    let hosts = t.hosts();
    assert_eq!(
        hosts.path("droid").unwrap(),
        t.user.join(".factory/mcp.json")
    );
    assert_eq!(
        hosts.path("claude").unwrap(),
        t.user.join("tools/.claude.json")
    );
    assert_eq!(
        hosts.path("devin").unwrap(),
        t.user.join("xdg/devin/mcp_config.json")
    );
    assert_eq!(
        hosts.path("codex").unwrap(),
        t.user.join("src/proj/cli/config.toml")
    );
    fs::create_dir_all(t.user.join("src/proj")).unwrap();
    fs::write(t.user.join("src/proj/.git"), "gitdir: elsewhere").unwrap();
    let mut broker = t.broker();
    let (id, _) = grant(&mut broker);
    assert_eq!(hosts.apply(&mut broker, &id, "codex", true), Err("project"));
    assert!(!t.user.join("src/proj/cli").exists());
    let mut grants = broker.grants().unwrap();
    grants.paused = true;
    broker.update(grants).unwrap();
    assert_eq!(
        hosts.apply(&mut broker, &id, "claude", true),
        Err("unavailable")
    );
    assert!(!t.user.join("tools").exists());
    assert!(broker.grants().unwrap().profiles[0].connections.is_empty());
}
