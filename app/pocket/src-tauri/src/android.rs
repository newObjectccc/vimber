use serde::Deserialize;
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, State, Wry,
};

pub struct Vault(PluginHandle<Wry>);

#[derive(Deserialize)]
struct Stored {
    value: Option<String>,
}

const FAILED: &str = "Can’t access Android secure storage. Unlock your device and retry.";

#[tauri::command]
pub async fn transfer_active(vault: State<'_, Vault>, active: bool) -> Result<(), String> {
    vault
        .0
        .run_mobile_plugin_async("transferActive", serde_json::json!({ "active": active }))
        .await
        .map_err(|_| "Can’t keep the screen on.".into())
}

#[tauri::command]
pub async fn save_apk(
    vault: State<'_, Vault>,
    inbox: State<'_, crate::download::Inbox>,
    op: String,
) -> Result<bool, String> {
    let package = inbox.verified(&op)?;
    vault
        .0
        .run_mobile_plugin_async("saveApk", serde_json::json!({ "path": package.0 }))
        .await
        .map_err(|_| {
            "Can’t save the APK. Check available space or choose a different location.".into()
        })
}

#[tauri::command(async)]
pub fn open_web_page(vault: State<'_, Vault>, url: String, language: String) -> Result<(), String> {
    let url = crate::page_url(&url)?;
    vault
        .0
        .run_mobile_plugin::<()>(
            "openWebPage",
            serde_json::json!({ "url": url, "language": language }),
        )
        .map_err(|_| "Can’t open the web page.".into())
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("pocket-vault")
        .setup(|app, api| {
            let plugin =
                api.register_android_plugin("dev.peterpeng.vimcanvas.pocket", "PocketVaultPlugin")?;
            app.manage(Vault(plugin));
            Ok(())
        })
        .build()
}

#[tauri::command(async)]
pub fn load_pairing(vault: State<'_, Vault>) -> Result<Option<String>, String> {
    let stored: Stored = vault
        .0
        .run_mobile_plugin("loadPairing", serde_json::json!({}))
        .map_err(|_| FAILED)?;
    Ok(stored.value)
}

#[tauri::command(async)]
pub fn save_pairing(vault: State<'_, Vault>, value: Option<String>) -> Result<(), String> {
    if value.as_ref().is_some_and(|v| v.len() > 4096) {
        return Err("Pairing data is too long.".into());
    }
    vault
        .0
        .run_mobile_plugin::<()>("savePairing", serde_json::json!({ "value": value }))
        .map_err(|_| FAILED.into())
}
