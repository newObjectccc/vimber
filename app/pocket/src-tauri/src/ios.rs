use security_framework::access_control::{ProtectionMode, SecAccessControl};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password_options, PasswordOptions,
};

const SERVICE: &str = "dev.peterpeng.vimcanvas.pocket";
const ACCOUNT: &str = "paired-mac";
const FAILED: &str = "无法访问钥匙串，请解锁设备后重试";

#[link(name = "SafariServices", kind = "framework")]
extern "C" {}

#[tauri::command(async)]
pub fn open_web_page(webview: tauri::Webview, url: String) -> Result<(), String> {
    use objc2::{
        class, msg_send,
        rc::{Allocated, Retained},
    };
    use objc2_foundation::{NSString, NSURL};
    use objc2_ui_kit::UIViewController;

    let url = crate::page_url(&url)?;
    webview
        .with_webview(move |view| {
            let Some(target) = NSURL::URLWithString(&NSString::from_str(&url)) else {
                return;
            };
            // Tauri supplies its UIViewController on the main thread. Present
            // Safari over it so remote JavaScript has no access to app commands.
            unsafe {
                let Some(host) = view.view_controller().cast::<UIViewController>().as_ref() else {
                    return;
                };
                let instance: Allocated<UIViewController> =
                    msg_send![class!(SFSafariViewController), alloc];
                let browser: Retained<UIViewController> =
                    msg_send![instance, initWithURL: &*target];
                host.presentViewController_animated_completion(&browser, true, None);
            }
        })
        .map_err(|_| "无法打开网页".into())
}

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
