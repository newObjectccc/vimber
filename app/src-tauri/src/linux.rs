//! GTK runs on the same main context as the Tauri webview. The frontend can
//! request a picker but cannot pass a path as a substitute for a selection.
use crate::language::text;
use gtk::prelude::*;
use std::path::{Path, PathBuf};

pub enum Picker {
    Project,
    Package,
    Data,
    Html,
}

pub fn choose(
    window: &tauri::WebviewWindow,
    kind: Picker,
    start: Option<&Path>,
) -> Result<Option<PathBuf>, &'static str> {
    let unavailable = text("File chooser unavailable", "无法打开文件选择器");
    if !gtk::is_initialized_main_thread() {
        return Err(unavailable);
    }
    let parent = window.gtk_window().map_err(|_| unavailable)?;
    let (title, patterns): (_, &[&str]) = match kind {
        Picker::Project => (text("Choose project folder", "选择项目目录"), &[]),
        Picker::Package => (text("Choose a plugin package", "选择插件包"), &["*.vimber"]),
        Picker::Data => (text("Choose file", "选择文件"), &[]),
        Picker::Html => (text("Choose an HTML report", "选择 HTML 报告"), &["*.[hH][tT][mM]", "*.[hH][tT][mM][lL]"]),
    };
    let action = if matches!(kind, Picker::Project) {
        gtk::FileChooserAction::SelectFolder
    } else {
        gtk::FileChooserAction::Open
    };
    let chooser = gtk::FileChooserNative::new(Some(title), Some(&parent), action, None, None);
    chooser.set_modal(true);
    chooser.set_select_multiple(false);
    chooser.set_create_folders(false);
    chooser.set_local_only(true);
    if let Some(dir) = start {
        chooser.set_current_folder(dir);
    }
    if !patterns.is_empty() {
        let filter = gtk::FileFilter::new();
        for pattern in patterns {
            filter.add_pattern(pattern);
        }
        chooser.add_filter(filter);
    }
    match chooser.run() {
        gtk::ResponseType::Accept => chooser.filename().map(Some).ok_or(unavailable),
        gtk::ResponseType::Cancel | gtk::ResponseType::DeleteEvent => Ok(None),
        _ => Err(unavailable),
    }
}

// IPC editing commands and Work Station run on workers. Do not access GTK
// objects there, or hold up the event loop waiting for clipboard ownership.
pub fn clipboard(write: Option<String>) -> Result<String, String> {
    clipboard_value(write, false).map(Option::unwrap_or_default)
}

// None denotes an image which the foreground CLI can read directly.
pub fn clipboard_value(write: Option<String>, prefer_image: bool) -> Result<Option<String>, String> {
    use std::sync::mpsc::sync_channel;
    use std::time::Duration;
    let unavailable = text("Clipboard unavailable", "剪贴板不可用");
    let (send, receive) = sync_channel(1);
    gtk::glib::MainContext::default().invoke(move || {
        let clip = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        if let Some(value) = write {
            clip.set_text(&value);
            let _ = send.send(Ok(Some(String::new())));
        } else if prefer_image && clip.wait_is_image_available() {
            let _ = send.send(Ok(None));
        } else {
            clip.request_text(move |_, value| {
                let _ = send.send(value.map(|s| Some(s.to_owned())).ok_or(unavailable.to_owned()));
            });
        }
    });
    receive.recv_timeout(Duration::from_secs(5)).map_err(|_| unavailable.to_owned())?
}
