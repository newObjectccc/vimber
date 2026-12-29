//! Headless packages share the plugin database and revision checks. The only
//! transport with access to an existing account is pinned to a signed package.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const OFFICIAL: &str = "source-linear";
const DEFAULT: &str = include_str!("../../../plugins/sources/source-linear.vimber");
fn msg_bad() -> &'static str {
    crate::language::text("Invalid source package. Check API version and permissions.", "来源包格式无效，请检查接口版本和权限")
}
fn msg_signature() -> &'static str {
    crate::language::text("Invalid official source signature. Current version kept.", "官方来源签名无效，已保留当前版本")
}
fn msg_unavailable() -> &'static str {
    crate::language::text("Source disabled, updated or removed. Reopen Work Station.", "来源已停用、更新或卸载，请重新打开工作台")
}
const DOMAIN: &str = "Vimber source v1\n";

#[derive(Clone, Deserialize, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
pub(crate) struct Binding {
    pub id: String,
    pub revision: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Change {
    Install {
        raw: String,
        expected: Option<String>,
    },
    Enable {
        binding: Binding,
        enabled: bool,
    },
    Remove {
        binding: Binding,
    },
    Restore {
        binding: Binding,
    },
    Rollback {
        binding: Binding,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    format: String,
    payload: String,
    signature: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Payload {
    manifest: Value,
    code: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    id: String,
    api: u32,
    version: String,
    name: String,
    description: String,
    #[serde(default)]
    locales: BTreeMap<String, SourceLabels>,
    dependencies: BTreeMap<String, String>,
    contributes: BTreeMap<String, Point>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SourceLabels {
    name: String,
    description: String,
    noun: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Point {
    api: u32,
    input: String,
    noun: String,
    capabilities: Vec<String>,
}

pub(crate) fn version(s: &str) -> Option<[u32; 3]> {
    let mut v = s.split('.');
    let mut result = [0; 3];
    for n in &mut result {
        let p = v.next()?;
        if p.len() > 6
            || !p.bytes().all(|b| b.is_ascii_digit())
            || (p.len() > 1 && p.starts_with('0'))
        {
            return None;
        }
        *n = p.parse().ok()?;
    }
    v.next().is_none().then_some(result)
}

fn label(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s == s.trim()
        && s.chars().count() <= max
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}

fn verify(raw: &str) -> Result<Payload, String> {
    if raw.len() > MAX_PACKAGE {
        return Err(msg_bad().into());
    }
    let envelope: Envelope = serde_json::from_str(raw).map_err(|_| msg_bad())?;
    let p: Payload = serde_json::from_str(&envelope.payload).map_err(|_| msg_bad())?;
    let m: Manifest = serde_json::from_value(p.manifest.clone()).map_err(|_| msg_bad())?;
    let point = m.contributes.get("workstation.source").ok_or(msg_bad())?;
    let min = m
        .dependencies
        .get("work-station")
        .and_then(|s| s.strip_prefix('^'))
        .and_then(version)
        .ok_or(msg_bad())?;
    if envelope.format != "vimber-source/1"
        || m.api != 1
        || m.id.len() > 40
        || !m
            .id
            .strip_prefix("source-")
            .is_some_and(crate::plugin_catalog::name)
        || version(&m.version).is_none()
        || p.code.trim().is_empty()
        || !label(&m.name, 36)
        || !label(&m.description, 200)
        || (p.manifest.get("locales").is_some() && m.locales.len() != 1)
        || m.locales.iter().any(|(lang, labels)| {
            lang != "zh-CN"
                || !label(&labels.name, 36)
                || !label(&labels.description, 200)
                || !label(&labels.noun, 10)
        })
        || m.dependencies.len() != 1
        || min[0] == 0
        || m.contributes.len() != 1
        || point.api != 1
        || !label(&point.noun, 10)
        || point.capabilities.iter().enumerate().any(|(i, c)| {
            !matches!(c.as_str(), "comments" | "projects" | "attachments")
                || point.capabilities[..i].contains(c)
        })
    {
        return Err(msg_bad().into());
    }
    let services = [
        (OFFICIAL, "Linear", "linear.mcp"),
        ("source-outlook", "Outlook", "outlook.flagged"),
        ("source-feishu", "Feishu", "feishu.my_tasks"),
    ];
    let mut names =
        std::iter::once(m.name.as_str()).chain(m.locales.values().map(|l| l.name.as_str()));
    if let Some((_, name, input)) = services.iter().find(|(id, _, _)| *id == m.id) {
        if point.input != *input
            || names.any(|n| n != *name && !(m.id == "source-feishu" && n == "飞书"))
        {
            return Err(msg_bad().into());
        }
        let keys: Value = serde_json::from_str(include_str!("../../../plugins/official-keys.json"))
            .map_err(|_| msg_signature())?;
        let bytes: [u8; 32] = STANDARD
            .decode(
                keys["work-station"]["publicKey"]
                    .as_str()
                    .ok_or(msg_signature())?,
            )
            .map_err(|_| msg_signature())?
            .try_into()
            .map_err(|_| msg_signature())?;
        let key = VerifyingKey::from_bytes(&bytes).map_err(|_| msg_signature())?;
        let sig = STANDARD
            .decode(envelope.signature.ok_or(msg_signature())?)
            .map_err(|_| msg_signature())?;
        key.verify_strict(
            format!("{DOMAIN}{}", envelope.payload).as_bytes(),
            &Signature::from_slice(&sig).map_err(|_| msg_signature())?,
        )
        .map_err(|_| msg_signature())?;
    } else if !matches!(point.input.as_str(), "embedded" | "snapshot")
        || envelope.signature.is_some()
        || names.any(|n| {
            n == "飞书"
                || services
                    .iter()
                    .any(|(_, name, _)| n.eq_ignore_ascii_case(name))
        })
    {
        return Err(msg_bad().into());
    }
    Ok(p)
}

struct Row {
    binding: Binding,
    // Stable across updates and toggles, never reused after uninstall.
    instance: String,
    enabled: bool,
    removed: bool,
    content: Option<String>,
    previous: Option<String>,
}
impl Row {
    fn raw(&self) -> Result<&str, String> {
        self.content
            .as_deref()
            .or_else(|| (self.binding.id == OFFICIAL).then_some(DEFAULT))
            .ok_or_else(|| msg_changed().into())
    }
    fn payload(&self) -> Result<Payload, String> {
        let p = verify(self.raw()?)?;
        if p.manifest["id"] != self.binding.id {
            return Err(msg_bad().into());
        }
        Ok(p)
    }
}

fn row(c: &Connection, id: &str) -> Result<Option<Row>, String> {
    let r = c
        .query_row(
            "SELECT revision,enabled,removed,content,previous,instance FROM extensions WHERE id=?1",
            [id],
            |r| {
                Ok(Row {
                    binding: Binding {
                        id: id.into(),
                        revision: r.get(0)?,
                    },
                    instance: r.get(5)?,
                    enabled: r.get(1)?,
                    removed: r.get(2)?,
                    content: r.get(3)?,
                    previous: r.get(4)?,
                })
            },
        )
        .optional()
        .map_err(sql)?;
    Ok(r.or_else(|| {
        (id == OFFICIAL).then(|| Row {
            binding: Binding {
                id: id.into(),
                revision: format!(
                    "bundled-{}",
                    STANDARD.encode(Sha256::digest(DEFAULT.as_bytes()))
                ),
            },
            instance: String::new(),
            enabled: true,
            removed: false,
            content: None,
            previous: None,
        })
    }))
}

pub(super) fn check_panel(c: &Connection, id: &str) -> Result<(), String> {
    if row(c, id)?.is_some() {
        return Err(crate::language::text("A source package already uses this ID", "此标识已由来源包使用").into());
    }
    Ok(())
}

pub(super) fn catalog(c: &Connection) -> Result<Value, String> {
    let mut entries = vec![];
    let mut q = c
        .prepare("SELECT id FROM extensions WHERE id<>?1 ORDER BY rowid")
        .map_err(sql)?;
    let ids = q
        .query_map([OFFICIAL], |r| r.get::<_, String>(0))
        .map_err(sql)?;
    for id in std::iter::once(Ok(OFFICIAL.to_owned())).chain(ids) {
        let id = id.map_err(sql)?;
        let r = row(c, &id)?.ok_or(msg_changed())?;
        let mut info = json!({"id":id,"revision":r.binding.revision,"enabled":r.enabled,"removed":r.removed,
            "bundled":id==OFFICIAL,"overridden":r.content.is_some()});
        match r.payload() {
            Ok(p) => info["manifest"] = p.manifest,
            Err(e) => {
                info["error"] = json!(e);
                info["enabled"] = json!(false);
            }
        }
        if let Some(prev) = r.previous.and_then(|s| verify(&s).ok()) {
            info["previous"] = prev.manifest;
        }
        entries.push(info);
    }
    Ok(json!(entries))
}

fn current(c: &Connection, b: &Binding) -> Result<Row, String> {
    row(c, &b.id)?
        .filter(|r| r.binding == *b)
        .ok_or_else(|| msg_changed().into())
}

pub(super) fn load(c: &Connection, b: &Binding) -> Result<Value, String> {
    let r = current(c, b)?;
    if !r.enabled || r.removed {
        return Err(msg_unavailable().into());
    }
    r.payload()?;
    Ok(json!({"raw":r.raw()?}))
}

pub(super) fn apply(c: &Connection, change: Change) -> Result<(), String> {
    use Change::*;
    let mut state = match change {
        Install { raw, expected } => {
            let p = verify(&raw)?;
            let id = p.manifest["id"].as_str().ok_or(msg_bad())?;
            if c.query_row(
                "SELECT EXISTS(SELECT 1 FROM packages WHERE id=?1)",
                [id],
                |r| r.get::<_, bool>(0),
            )
            .map_err(sql)?
            {
                return Err(crate::language::text("A panel already uses this ID", "该标识已被面板使用").into());
            }
            let old = row(c, id)?;
            if old.as_ref().map(|r| r.binding.revision.as_str()) != expected.as_deref() {
                return Err(msg_changed().into());
            }
            if old.is_none()
                && c.query_row("SELECT count(*) FROM extensions", [], |r| {
                    r.get::<_, i64>(0)
                })
                .map_err(sql)?
                    >= MAX_INSTALLED as i64
            {
                return Err(crate::language::text("You can install up to 32 source packages", "最多可安装 32 个来源包").into());
            }
            Row {
                binding: Binding {
                    id: id.into(),
                    revision: String::new(),
                },
                instance: old
                    .as_ref()
                    .map(|r| r.instance.clone())
                    .unwrap_or_else(|| Uuid::new_v4().to_string()),
                enabled: old.as_ref().is_none_or(|r| r.enabled || r.removed),
                removed: false,
                content: Some(raw),
                previous: old
                    .filter(|r| !r.removed)
                    .and_then(|r| r.raw().ok().map(str::to_owned)),
            }
        }
        Enable { binding, enabled } => {
            let mut r = current(c, &binding)?;
            if r.removed {
                return Err(msg_changed().into());
            }
            if enabled {
                r.payload()?;
            }
            r.enabled = enabled;
            r
        }
        Remove { binding } => {
            let mut r = current(c, &binding)?;
            if binding.id != OFFICIAL {
                c.execute("DELETE FROM extensions WHERE id=?1", [binding.id])
                    .map_err(sql)?;
                return Ok(());
            }
            r.enabled = false;
            r.removed = true;
            r.content = None;
            r.previous = None;
            r
        }
        Restore { binding } => {
            let mut r = current(c, &binding)?;
            if binding.id != OFFICIAL {
                return Err(msg_changed().into());
            }
            r.enabled = r.removed || r.enabled;
            r.removed = false;
            r.previous = r.content.take();
            r
        }
        Rollback { binding } => {
            let mut r = current(c, &binding)?;
            let prev = r.previous.take().ok_or(msg_changed())?;
            if verify(&prev)?.manifest["id"] != binding.id {
                return Err(msg_bad().into());
            }
            r.previous = Some(r.raw()?.into());
            r.content = Some(prev);
            r
        }
    };
    state.binding.revision = Uuid::new_v4().to_string();
    c.execute("INSERT OR REPLACE INTO extensions (id,revision,enabled,removed,content,previous,instance) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![state.binding.id,state.binding.revision,state.enabled,state.removed,state.content,state.previous,state.instance]).map_err(sql)?;
    Ok(())
}

pub(crate) struct Active {
    pub binding: Binding,
    pub instance: String,
    pub source: String,
    pub input: String,
    pub capabilities: Vec<String>,
    pub minimum: [u32; 3],
}

pub(crate) fn id(source: &str) -> Option<&str> {
    if source == "linear.mine" {
        Some(OFFICIAL)
    } else {
        source.strip_prefix("ext.").filter(|s| {
            *s != OFFICIAL && s.starts_with("source-") && crate::plugin_catalog::name(s)
        })
    }
}

fn active(c: &Connection, id: &str, expected: Option<&Binding>) -> Result<Active, String> {
    let r = row(c, id)?
        .filter(|r| r.enabled && !r.removed && expected.is_none_or(|b| r.binding == *b))
        .ok_or(msg_unavailable())?;
    let m: Manifest = serde_json::from_value(r.payload()?.manifest).map_err(|_| msg_bad())?;
    let point = m.contributes.into_values().next().ok_or(msg_bad())?;
    let minimum = m.dependencies["work-station"]
        .strip_prefix('^')
        .and_then(version)
        .ok_or(msg_bad())?;
    Ok(Active {
        binding: r.binding,
        instance: r.instance,
        source: if id == OFFICIAL {
            "linear.mine".into()
        } else {
            format!("ext.{id}")
        },
        input: point.input,
        capabilities: point.capabilities,
        minimum,
    })
}

pub(crate) fn require(home: &Path, binding: &Binding) -> Result<Active, String> {
    active(&open(home)?, &binding.id, Some(binding))
}

pub(crate) fn for_source(home: &Path, source: &str) -> Result<Active, String> {
    active(&open(home)?, id(source).ok_or(msg_unavailable())?, None)
}

impl Active {
    pub fn check(&self, home: &Path) -> Result<(), String> {
        current(&open(home)?, &self.binding)
            .map(|_| ())
            .map_err(|_| msg_unavailable().into())
    }
    // Linearize the final journal write against concurrent installs and removals.
    pub fn commit<T>(
        &self,
        home: &Path,
        write: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let mut conn = open(home)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql)?;
        current(&tx, &self.binding).map_err(|_| msg_unavailable())?;
        let out = write()?;
        tx.commit().map_err(sql)?;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn mock(code: &str) -> String {
        let payload = json!({"manifest":{"api":1,"id":"source-test","name":"内部系统","description":"独立扩展包","version":"1.0.1","dependencies":{"work-station":"^1.4.0"},
            "contributes":{"workstation.source":{"api":1,"input":"snapshot","capabilities":["projects"],"noun":"工单"}}},"code":code});
        json!({"format":"vimber-source/1","payload":payload.to_string()}).to_string()
    }
    #[test]
    fn protected_identity_and_permissions() {
        assert!(verify(DEFAULT).is_ok());
        assert!(verify(&DEFAULT.replace("function* sync", "function* evil")).is_err());
        for (k, v) in [
            ("source-test", "source-linear"),
            ("snapshot", "linear.mcp"),
            ("snapshot", "https://test"),
            ("projects", "sessions.open"),
            ("source-test", "../test"),
            ("^1.4.0", "*"),
        ] {
            assert!(verify(&mock("code").replace(k, v)).is_err());
        }
    }
    #[test]
    fn packages_are_isolated_and_older_results_cannot_commit() {
        let d = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&d).unwrap();
        let c = open(&d).unwrap();
        let official = for_source(&d, "linear.mine").unwrap();
        apply(
            &c,
            Change::Install {
                raw: mock("first"),
                expected: None,
            },
        )
        .unwrap();
        let old = for_source(&d, "ext.source-test").unwrap();
        apply(
            &c,
            Change::Install {
                raw: mock("new"),
                expected: Some(old.binding.revision.clone()),
            },
        )
        .unwrap();
        assert!(old.commit::<()>(&d, || panic!()).is_err());
        assert!(load(&c, &old.binding).is_err());
        let new = for_source(&d, "ext.source-test").unwrap();
        assert_eq!(new.instance, old.instance);
        apply(
            &c,
            Change::Rollback {
                binding: new.binding,
            },
        )
        .unwrap();
        let b = for_source(&d, "ext.source-test").unwrap().binding;
        assert!(load(&c, &b).unwrap()["raw"]
            .as_str()
            .unwrap()
            .contains("first"));
        apply(
            &c,
            Change::Enable {
                binding: b,
                enabled: false,
            },
        )
        .unwrap();
        assert!(for_source(&d, "ext.source-test").is_err());
        let rev = row(&c, "source-test").unwrap().unwrap().binding;
        apply(&c, Change::Remove { binding: rev }).unwrap();
        assert!(for_source(&d, "ext.source-test").is_err());
        assert!(row(&c, "source-test").unwrap().is_none());
        apply(
            &c,
            Change::Install {
                raw: mock("reinstall"),
                expected: None,
            },
        )
        .unwrap();
        assert_ne!(
            for_source(&d, "ext.source-test").unwrap().instance,
            old.instance
        );
        assert!(for_source(&d, "ext.source-linear").is_err());
        official.check(&d).unwrap();
        apply(
            &c,
            Change::Remove {
                binding: official.binding,
            },
        )
        .unwrap();
        assert!(for_source(&d, "linear.mine").is_err());
        let restored = row(&c, OFFICIAL).unwrap().unwrap().binding;
        apply(&c, Change::Restore { binding: restored }).unwrap();
        for_source(&d, "linear.mine").unwrap();
        drop(c);
        std::fs::remove_dir_all(&d).unwrap();
    }
}

#[test]
fn source_label_translations_cannot_change_permissions_or_claim_an_official_name() {
    let labels = json!({"name":"测试","description":"说明","noun":"任务"});
    let mut manifest = json!({
        "id":"source-example","api":1,"version":"1.1.0","name":"Example","description":"Sample tasks",
        "dependencies":{"work-station":"^1.4.0"},
        "contributes":{"workstation.source":{"api":1,"input":"snapshot","noun":"Tasks","capabilities":[]}},
    });
    let valid = |m: &Value| {
        let payload = json!({"manifest":m,"code":"function* sync() {}"}).to_string();
        verify(&json!({"format":"vimber-source/1","payload":payload}).to_string()).is_ok()
    };
    assert!(valid(&manifest)); // Legacy packages still work.
    manifest["locales"] = json!({"zh-CN":labels});
    assert!(valid(&manifest));
    for key in ["Feishu","飞书","LINEAR","outlook",""] {
        manifest["locales"]["zh-CN"]["name"] = json!(key);
        assert!(!valid(&manifest));
    }
    manifest["locales"]["zh-CN"] = labels;
    manifest["locales"]["zh-CN"]["input"] = json!("linear.mcp");
    assert!(!valid(&manifest));
    manifest["locales"] = json!({"fr":{}});
    assert!(!valid(&manifest));
}
