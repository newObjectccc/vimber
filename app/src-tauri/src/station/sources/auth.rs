//! Access tokens are transient by default. Persistence is opt-in and scoped to
//! this data directory, independently of plugin settings, feeds and state.json.
use super::super::model::digest;
use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{LazyLock, Mutex};

static MEMORY: LazyLock<Mutex<HashMap<(String, String), String>>> = LazyLock::new(Default::default);
fn msg_locked() -> &'static str {
    crate::language::text("Can’t access Keychain. Reconnect the data source.", "无法访问钥匙串，请重新连接数据源")
}
fn msg_missing() -> &'static str {
    crate::language::text("No authorization for this run. Reconnect in Data sources.", "本次启动尚未授权，请在数据源中重新连接")
}

fn service(home: &Path) -> String {
    format!(
        "dev.peterpeng.vimcanvas.read.{}",
        &digest(home.as_os_str().as_encoded_bytes())[..20]
    )
}

pub fn read(home: &Path, source: &str, remembered: bool) -> Result<String, String> {
    let svc = service(home);
    if let Some(value) = MEMORY
        .lock()
        .map_err(|_| msg_locked())?
        .get(&(svc.clone(), source.to_string()))
    {
        return Ok(value.clone());
    }
    if !remembered {
        return Err(msg_missing().into());
    }
    let bytes = get_generic_password(&svc, source).map_err(|_| msg_locked())?;
    String::from_utf8(bytes).map_err(|_| msg_locked().into())
}

pub fn has(home: &Path, source: &str) -> bool {
    MEMORY
        .lock()
        .is_ok_and(|m| m.contains_key(&(service(home), source.to_string())))
}

pub fn remove(home: &Path, source: &str, remembered: bool) -> Result<(), String> {
    let svc = service(home);
    if remembered {
        if let Err(e) = delete_generic_password(&svc, source) {
            if e.code() != -25300 {
                return Err(crate::language::text("Couldn’t remove token from Keychain. Retry.", "未能移除钥匙串中的令牌，请重试").into());
            }
        }
    }
    MEMORY.lock().map_err(|_| msg_locked())?.remove(&(svc, source.to_string()));
    Ok(())
}

pub fn save(home: &Path, source: &str, token: &str, remember: bool, previous: bool) -> Result<(), String> {
    let svc = service(home);
    if remember {
        set_generic_password(&svc, source, token.as_bytes()).map_err(|_| msg_locked())?;
    } else if previous {
        remove(home, source, true)?;
    }
    MEMORY
        .lock()
        .map_err(|_| msg_locked())?
        .insert((svc, source.to_string()), token.to_string());
    Ok(())
}
