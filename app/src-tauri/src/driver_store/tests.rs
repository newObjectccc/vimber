use super::*;
use ed25519_dalek::{Signer, SigningKey};
use std::fs;
use std::os::unix::fs::symlink;

struct Store {
    home: PathBuf,
    dir: PathBuf,
    trust: Publishers,
    key: SigningKey,
    access: Access,
}
impl Drop for Store {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
    }
}
impl Store {
    fn new() -> Self {
        let home = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let dir = home.join("Plugins");
        fs::create_dir_all(&dir).unwrap();
        let key = SigningKey::from_bytes(&[7; 32]); // fixture only
        let mut trust = Publishers::new();
        trust.insert(
            "sample".to_owned(),
            Publisher {
                service: "repository".into(),
                repository: "publisher/sample".into(),
                public_key: STANDARD.encode(key.verifying_key().as_bytes()),
            },
        );
        Self {
            home,
            dir,
            key,
            trust,
            access: Access::default(),
        }
    }
    fn package(&self, version: &str, service: &str) -> String {
        let payload = json!({"id":"sample", "entry":{"api":1,"id":"sample","view":{"slot":"sidebar.top"}},
            "version":version, "api":1, "service":service, "serviceVersion":1, "code":"export default {}", "css":""}).to_string();
        let sig = self.key.sign(format!("{DOMAIN}{payload}").as_bytes());
        json!({"format":"vimber-driver/1","payload":payload,"signature":STANDARD.encode(sig.to_bytes())}).to_string()
    }
    fn call(&self, req: Value) -> Result<Value, String> {
        apply(
            &self.home,
            &self.dir,
            &self.trust,
            &self.access,
            serde_json::from_value(req).unwrap(),
        )
    }
    fn row(&self) -> Value {
        self.call(json!({"op":"catalog"})).unwrap()[0].clone()
    }
}

#[test]
fn official_download_uses_only_the_publisher_release_and_never_installs() {
    let store = Store::new();
    let good = store.package("1.2.0", "repository");
    let read = |data: &str| {
        updates::fetch_official(&store.trust, "sample", |url, asset| {
            if asset {
                assert_eq!(url, "https://api.github.com/repos/publisher/sample/releases/assets/12");
                return Ok(data.into());
            }
            assert_eq!(url, "https://api.github.com/repos/publisher/sample/releases/latest");
            Ok(json!({"tag_name":"v1.2.0", "draft":false, "prerelease":false,
                "assets":[{"id":12,"name":"sample-1.2.0.vimber","size":data.len()}]}).to_string())
        })
    };
    let before = store.row();
    assert_eq!(read(&good).unwrap(), good);
    assert!(read(&good.replace("sample", "changed")).is_err());
    assert!(read(&store.package("1.1.0", "repository")).is_err());
    assert!(read(&store.package("1.2.0", "workflow")).is_err());
    assert!(updates::fetch_official(&store.trust, "unknown", |_, _| panic!()).is_err());
    assert!(serde_json::from_value::<Request>(json!({
        "op":"fetchOfficial", "id":"sample", "repo":"untrusted/repo"
    })).is_err());
    assert_eq!(store.row(), before);
}

#[test]
fn bundle_update_removal_restore_and_stale_dialogs() {
    let store = Store::new();
    let v1 = store.package("1.0.0", "repository");
    let v2 = store.package("1.0.1", "repository");
    assert!(store.row()["bundled"].is_null());
    assert!(store.call(json!({"op":"restore","id":"sample"})).is_err());
    fs::write(store.dir.join("sample.vimber"), &v1).unwrap();
    assert_eq!(store.row()["bundled"], v1);
    let install = json!({"op":"install","id":"sample","content":v2});
    let after = store.call(install.clone()).unwrap();
    assert_eq!(store.row()["content"], v2);
    assert!(store.call(install.clone()).is_err());
    let remove = json!({"op":"remove","id":"sample","expected":after["revision"]});
    let gone = store.call(remove.clone()).unwrap();
    assert!(store.row()["content"].is_null());
    assert_eq!(store.row()["removed"], true);
    assert_eq!(store.row()["bundled"], v1);
    store
        .call(json!({"op":"restore","id":"sample","expected":gone["revision"]}))
        .unwrap();
    assert_eq!(store.row()["removed"], false);
    assert!(store.call(remove).is_err());
    assert!(store.call(install).is_err());
}

#[test]
fn rejects_wrong_identity_signature_service_version_and_unsafe_paths() {
    let store = Store::new();
    let valid = store.package("1.0.0", "repository");
    for content in [
        valid.replace("1.0.0", "1.0.1"),
        store.package("1.0.0", "workflow"),
        store.package("01.0.0", "repository"),
        store.package("1", "repository"),
        "a".repeat(LIMIT + 1),
    ] {
        assert!(store
            .call(json!({"op":"install","id":"sample","content":content}))
            .is_err());
    }
    assert!(store
        .call(json!({"op":"install","id":"unknown","content":valid}))
        .is_err());
    assert!(store.row()["revision"].is_null());
    fs::write(store.home.join("elsewhere"), &valid).unwrap();
    symlink(
        store.home.join("elsewhere"),
        store.dir.join("sample.vimber"),
    )
    .unwrap();
    assert!(store.row()["bundleError"].is_string());
    assert!(store.row()["bundled"].is_null());
    store
        .call(json!({"op":"install","id":"sample","content":valid}))
        .unwrap();
    open(&store.home)
        .unwrap()
        .execute("UPDATE drivers SET content='tampered'", [])
        .unwrap();
    assert!(store.row()["error"].is_string());
    assert!(store.row()["content"].is_null());
}

#[test]
fn only_mounted_revisions_can_call_services_and_other_instances_revoke_stale_access() {
    let store = Store::new();
    let version = store.package("1.0.0", "repository");
    fs::write(store.dir.join("sample.vimber"), &version).unwrap();
    let ready = json!({"op":"activate","drivers":{"sample":null}});
    let required = || store.access.require(&store.home, "sample");
    assert!(required().is_err());
    assert_eq!(store.call(ready.clone()).unwrap(), json!({}));
    assert!(required().is_ok());
    store.call(json!({"op":"activate","drivers":{}})).unwrap();
    assert!(required().is_err());
    store.call(ready.clone()).unwrap();
    let receipt = store
        .call(json!({"op":"install","id":"sample","content":version}))
        .unwrap();
    assert!(required().is_err());
    assert!(store.call(ready).unwrap()["sample"].is_string());
    let active = json!({"op":"activate","drivers":{"sample":receipt["revision"],"unknown":null}});
    assert!(store.call(active.clone()).unwrap()["unknown"].is_string());
    assert!(required().is_ok());
    let other = Access::default();
    apply(
        &store.home,
        &store.dir,
        &store.trust,
        &other,
        serde_json::from_value(json!({
            "op":"remove","id":"sample","expected":receipt["revision"]
        }))
        .unwrap(),
    )
    .unwrap();
    assert!(required().is_err());
    assert!(store.call(active).unwrap()["sample"].is_string());
}

#[test]
fn updates_verified_before_offer_and_on_install_then_rollback_and_freeze() {
    let s = Store::new();
    let v1 = s.package("1.2.9", "repository");
    let v2 = s.package("1.10.0", "repository");
    fs::write(s.dir.join("sample.vimber"), &v1).unwrap();
    let updates = s.home.join("plugin-updates");
    fs::create_dir(&updates).unwrap();
    let release = updates.join("sample-1.10.0.vimber");
    let check = json!({"op":"check","id":"sample"});
    fs::write(&release, v2.replace("export", "invalid")).unwrap();
    let bad = s.call(check.clone()).unwrap();
    assert!(bad["offer"].is_null());
    assert!(bad["warnings"][0].is_string());
    fs::write(&release, &v2).unwrap();
    assert_eq!(s.call(check.clone()).unwrap()["offer"]["content"], v2);
    let queue = json!({"op":"queue","id":"sample","content":v2});
    s.call(queue.clone()).unwrap();
    assert_eq!(s.row()["updates"]["queued"], v2);
    let deferred = json!({"op":"applyQueued","id":"sample","content":v2});
    s.call(json!({"op":"queue","id":"sample","content":null}))
        .unwrap();
    assert!(s.call(deferred.clone()).is_err());
    s.call(queue).unwrap();
    let applied = s.call(deferred.clone()).unwrap();
    assert!(s.call(deferred).is_err());
    assert!(s.row()["updates"]["queued"].is_null());
    assert_eq!(s.row()["updates"]["previous"], v1);
    let rollback = s
        .call(json!({"op":"rollback","id":"sample","expected":applied["revision"]}))
        .unwrap();
    assert_eq!(s.row()["content"], v1);
    assert_eq!(s.row()["updates"]["pinned"], true);
    assert!(s
        .call(json!({"op":"install","id":"sample","expected":rollback["revision"],"content":v2}))
        .is_err());
    assert!(s.call(check).is_err());
    let options = json!({"op":"configure","id":"sample","repo":"","expected":rollback["revision"],"automatic":false,"pinned":false});
    let new = s.call(options).unwrap();
    assert_eq!(s.row()["updates"]["automatic"], false);
    assert_eq!(
        s.call(json!({"op":"check","id":"sample","expected":new["revision"]}))
            .unwrap()["offer"]["content"],
        v2
    );
}
