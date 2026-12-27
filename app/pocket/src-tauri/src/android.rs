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

const FAILED: &str = "无法访问 Android 安全存储，请解锁设备后重试";

#[tauri::command]
pub async fn transfer_active(vault: State<'_, Vault>, active: bool) -> Result<(), String> {
    vault
        .0
        .run_mobile_plugin_async("transferActive", serde_json::json!({ "active": active }))
        .await
        .map_err(|_| "无法设置屏幕常亮".into())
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
        .map_err(|_| "无法保存安装包，请检查空间或更换保存位置".into())
}

#[tauri::command(async)]
pub fn open_web_page(vault: State<'_, Vault>, url: String) -> Result<(), String> {
    let url = crate::page_url(&url)?;
    vault
        .0
        .run_mobile_plugin::<()>("openWebPage", serde_json::json!({ "url": url }))
        .map_err(|_| "无法打开网页".into())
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
        return Err("配对信息过长".into());
    }
    vault
        .0
        .run_mobile_plugin::<()>("savePairing", serde_json::json!({ "value": value }))
        .map_err(|_| FAILED.into())
}
