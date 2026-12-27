//! A small standalone mobile entry point. Never link tmux, any CLI, or the
//! Mac desktop dependencies into the phone/tablet application.
#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "ios")]
mod ios;

#[cfg(target_os = "android")]
use android::{load_pairing, open_web_page, save_pairing};
#[cfg(target_os = "ios")]
use ios::{load_pairing, open_web_page, save_pairing};

#[cfg(mobile)]
fn page_url(raw: &str) -> Result<String, String> {
    let url = tauri::Url::parse(raw).map_err(|_| "网址无效")?;
    if raw.len() > 8192
        || !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || matches!(
            url.host_str(),
            None | Some("tauri.localhost" | "ipc.localhost")
        )
    {
        return Err("只支持网页链接".into());
    }
    Ok(url.to_string())
}

#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_barcode_scanner::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::init());
    builder
        .invoke_handler(tauri::generate_handler![
            load_pairing,
            save_pairing,
            open_web_page
        ])
        .run(tauri::generate_context!())
        .expect("Vim Canvas Pocket");
}
