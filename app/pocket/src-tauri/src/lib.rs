//! A small standalone mobile entry point. Never link tmux, any CLI, or the
//! Mac desktop dependencies into the phone/tablet application.
#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "ios")]
mod ios;

#[cfg(target_os = "android")]
use android::{load_pairing, save_pairing};
#[cfg(target_os = "ios")]
use ios::{load_pairing, save_pairing};

#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_barcode_scanner::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::init());
    builder
        .invoke_handler(tauri::generate_handler![load_pairing, save_pairing])
        .run(tauri::generate_context!())
        .expect("Vim Canvas Pocket");
}
