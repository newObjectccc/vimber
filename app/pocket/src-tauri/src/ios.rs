use security_framework::access_control::{ProtectionMode, SecAccessControl};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password_options, PasswordOptions,
};

const SERVICE: &str = "dev.peterpeng.vimcanvas.pocket";
const ACCOUNT: &str = "paired-mac";
const FAILED: &str = "Can’t access Keychain. Unlock your device and retry.";

#[link(name = "SafariServices", kind = "framework")]
extern "C" {}

use objc2::{define_class, msg_send, rc::Retained, runtime::ProtocolObject, MainThreadOnly};
use objc2_foundation::{NSArray, NSObject, NSObjectProtocol, NSString, NSURL};
use objc2_ui_kit::{
    UIApplication, UIDocumentPickerDelegate, UIDocumentPickerViewController, UIViewController,
};
use std::cell::RefCell;

#[tauri::command]
pub fn transfer_active(app: tauri::AppHandle, active: bool) -> Result<(), String> {
    app.run_on_main_thread(move || {
        if let Some(main) = objc2::MainThreadMarker::new() {
            UIApplication::sharedApplication(main).setIdleTimerDisabled(active);
        }
    })
    .map_err(|_| "Can’t keep the screen on.".into())
}

// UIDocumentPicker holds a weak delegate. Retain it on the main thread until
// the picker reports a successful export or cancellation.
thread_local! {
    static EXPORT: RefCell<Option<(Retained<ExportDelegate>, tauri::async_runtime::Sender<bool>)>> = const { RefCell::new(None) };
}

fn completed(saved: bool) {
    if let Some((_, sender)) = EXPORT.take() {
        let _ = sender.try_send(saved);
    }
}

define_class!(
    #[unsafe(super = NSObject)]
    #[thread_kind = MainThreadOnly]
    struct ExportDelegate;
    unsafe impl NSObjectProtocol for ExportDelegate {}
    unsafe impl UIDocumentPickerDelegate for ExportDelegate {
        #[unsafe(method(documentPicker:didPickDocumentsAtURLs:))]
        fn picked(&self, _picker: &UIDocumentPickerViewController, urls: &NSArray<NSURL>) {
            completed(!urls.is_empty());
        }
        #[unsafe(method(documentPickerWasCancelled:))]
        fn cancelled(&self, _picker: &UIDocumentPickerViewController) {
            completed(false);
        }
    }
);

#[tauri::command]
pub async fn save_apk(
    webview: tauri::Webview,
    inbox: tauri::State<'_, crate::download::Inbox>,
    op: String,
) -> Result<bool, String> {
    const ERROR: &str = "Can’t open the file picker. Try again.";
    let package = inbox.verified(&op)?;
    let path = package.0.to_str().ok_or(ERROR)?.to_owned();
    let (sender, mut result) = tauri::async_runtime::channel(1);
    webview
        .with_webview(move |view| {
            // Tauri dispatches to the WebView's UIKit thread.
            let Some(host) =
                (unsafe { view.view_controller().cast::<UIViewController>().as_ref() })
            else {
                return;
            };
            if host.presentedViewController().is_some() || EXPORT.with(|v| v.borrow().is_some()) {
                return;
            }
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
            let picker = UIDocumentPickerViewController::initForExportingURLs_asCopy(
                UIDocumentPickerViewController::alloc(host.mtm()),
                &NSArray::from_slice(&[&*url]),
                true,
            );
            let delegate: Retained<ExportDelegate> =
                unsafe { msg_send![ExportDelegate::alloc(host.mtm()), init] };
            picker.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            EXPORT.set(Some((delegate, sender)));
            host.presentViewController_animated_completion(&picker, true, None);
        })
        .map_err(|_| ERROR)?;
    result.recv().await.ok_or_else(|| ERROR.into())
}

#[tauri::command(async)]
pub fn open_web_page(webview: tauri::Webview, url: String) -> Result<(), String> {
    use objc2::{class, rc::Allocated};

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
        .map_err(|_| "Can’t open the web page.".into())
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
            return Err("Pairing data is too long.".into());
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
