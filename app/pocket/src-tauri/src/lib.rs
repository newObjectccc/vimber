//! A small standalone mobile entry point. Never link tmux, any CLI, or the
//! Mac desktop dependencies into the phone/tablet application.
#[cfg(target_os = "android")]
mod android;
#[cfg(any(mobile, test))]
mod download;
#[cfg(target_os = "ios")]
mod ios;
#[cfg(any(mobile, test))]
mod video;

#[cfg(target_os = "android")]
use android::{load_pairing, open_web_page, save_apk, save_pairing, transfer_active};
#[cfg(target_os = "ios")]
use ios::{load_pairing, open_web_page, save_apk, save_pairing, transfer_active};

#[cfg(mobile)]
fn page_url(raw: &str) -> Result<String, String> {
    let url = tauri::Url::parse(raw).map_err(|_| "Invalid URL.")?;
    if raw.len() > 8192
        || !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || matches!(
            url.host_str(),
            None | Some("tauri.localhost" | "ipc.localhost" | "vimbervideo.localhost")
        )
    {
        return Err("Only web links are supported.".into());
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
        .manage(download::Inbox::default())
        .manage(video::Player::default())
        .register_asynchronous_uri_scheme_protocol("vimbervideo", video::serve)
        .invoke_handler(tauri::generate_handler![
            load_pairing,
            save_pairing,
            transfer_active,
            open_web_page,
            video::begin_video,
            video::write_video,
            video::close_video,
            download::begin_apk,
            download::write_apk,
            download::discard_apk,
            save_apk
        ])
        .run(tauri::generate_context!())
        .expect("Vimber Pocket");
}
