use security_framework::access_control::{ProtectionMode, SecAccessControl};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password_options, PasswordOptions,
};

const SERVICE: &str = "dev.peterpeng.vimcanvas.pocket";
const ACCOUNT: &str = "paired-mac";
const FAILED: &str = "无法访问钥匙串，请解锁设备后重试";

#[tauri::command(async)]
pub fn load_pairing() -> Result<Option<String>, String> {
    match get_generic_password(SERVICE, ACCOUNT) {
        Ok(data) => Ok(Some(String::from_utf8(data).map_err(|_| FAILED)?)),
        Err(e) if e.code() == -25300 => Ok(None),
        Err(_) => Err(FAILED.into()),
    }
}

#[tauri::command(async)]
pub fn save_pairing(value: Option<String>) -> Result<(), String> {
    if let Some(value) = value {
        if value.len() > 4096 {
            return Err("配对信息过长".into());
        }
        // Pairing authority must not migrate to another device after a backup restore.
        let mut options = PasswordOptions::new_generic_password(SERVICE, ACCOUNT);
        let mode = ProtectionMode::AccessibleWhenUnlockedThisDeviceOnly;
        options.set_access_control(
            SecAccessControl::create_with_protection(Some(mode), 0).map_err(|_| FAILED)?,
        );
        return set_generic_password_options(value.as_bytes(), options).map_err(|_| FAILED.into());
    }
    match delete_generic_password(SERVICE, ACCOUNT) {
        Ok(()) => Ok(()),
        Err(e) if e.code() == -25300 => Ok(()),
        Err(_) => Err(FAILED.into()),
    }
}
