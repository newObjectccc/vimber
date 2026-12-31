//! Native entries are navigation only. The webview owns manifest resolution
//! and verifies a clicked id is still active before opening any view.
use crate::plugin_catalog::{name as plugin_name, view_title};
use serde::Deserialize;
use tauri::menu::{CheckMenuItem, MenuItemKind, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Emitter};

const ROOT: &str = "vc-plugin-list";
const PREFIX: &str = "vc-plugin/";
const MANAGER: &str = "@manage";
fn msg_title() -> &'static str {
    crate::language::text("Plugins", "插件")
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Entry {
    id: String,
    title: String,
    command: String,
    key: Option<char>,
    hint: Option<String>,
}

fn shortcut(hint: &str) -> String {
    if hint.is_empty() || hint.chars().count() > 96 || hint.chars().any(char::is_control) {
        return String::new();
    }
    format!("    {}", hint.replace('&', "&&"))
}

fn label(entry: &Entry) -> Option<String> {
    if !plugin_name(&entry.id)
        || !plugin_name(&entry.command)
        || entry.key.is_some_and(|c| !c.is_ascii_lowercase())
        || !view_title(&entry.title)
    {
        return None;
    }
    let shortcut = entry.hint.as_deref().map(shortcut)
        .unwrap_or_else(|| entry.key.map_or_else(String::new, |key| format!("    ␣ {key}")));
    // Escape native mnemonic markers. Leader chords aren't OS accelerators.
    Some(format!(
        "{}    :{}{}",
        entry.title.replace('&', "&&"),
        entry.command,
        shortcut
    ))
}

pub(crate) fn selected(app: &AppHandle, event: tauri::menu::MenuEvent) {
    if let Some(id) = event.id().as_ref().strip_prefix(PREFIX) {
        let _ = app.emit_to("main", "vc:plugin-menu", id);
    }
}

fn sync(app: &AppHandle, entries: Option<Vec<Entry>>, active: &str, enabled: bool, manager: &str) -> tauri::Result<()> {
    let Some(menu) = app.menu() else { return Ok(()) };
    if let Some(entries) = entries {
        // Construct the whole replacement first. Keep all of Tauri's native
        // Edit, View, Window and Help commands (including their shortcuts).
        let submenu = Submenu::with_id(app, ROOT, msg_title(), true)?;
        let append = |id: &str, title: &str| {
            submenu.append(&CheckMenuItem::with_id(
                app,
                format!("{PREFIX}{id}"),
                title,
                enabled,
                id == active,
                None::<&str>,
            )?)
        };
        let mut count = 0;
        for item in entries.iter().take(128) {
            if let Some(title) = label(item) {
                append(&item.id, &title)?;
                count += 1;
            }
        }
        if count != 0 {
            submenu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        append(MANAGER, &crate::tr_format!("Manage plugins…{}", "管理插件…{}", shortcut(manager)))?;
        let roots = menu.items()?;
        let old = roots.iter().position(|m| m.id().as_ref() == ROOT);
        let at = old
            .or_else(|| roots.iter().position(|m| m.id().as_ref() == WINDOW_SUBMENU_ID))
            .unwrap_or(roots.len());
        if let Some(index) = old {
            menu.remove_at(index)?;
        }
        if let Err(error) = menu.insert(&submenu, at) {
            if let Some(index) = old {
                if let Some(previous) = roots[index].as_submenu() {
                    let _ = menu.insert(previous, index);
                }
            }
            return Err(error);
        }
    } else if let Some(MenuItemKind::Submenu(submenu)) = menu.get(ROOT) {
        for item in submenu.items()? {
            if let MenuItemKind::Check(item) = item {
                let checked = item.id().as_ref().strip_prefix(PREFIX) == Some(active);
                if item.is_checked()? != checked {
                    item.set_checked(checked)?;
                }
                if item.is_enabled()? != enabled {
                    item.set_enabled(enabled)?;
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn plugin_menu(
    app: AppHandle,
    entries: Option<Vec<Entry>>,
    active: Option<String>,
    enabled: bool,
    manager: Option<String>,
    language: Option<String>,
) -> Result<(), String> {
    if let Some(lang) = language.as_deref() {
        crate::language::set(Some(lang));
    }
    sync(&app, entries, active.as_deref().unwrap_or_default(), enabled, manager.as_deref().unwrap_or("␣ P")).map_err(|e| e.to_string())
}

#[cfg(all(feature = "e2e", target_os = "linux"))]
#[tauri::command]
pub(crate) fn e2e_plugin_menu() -> Result<serde_json::Value, String> {
    Err("The macOS menu bar is unavailable on Linux".into())
}

// Inspect and select real NSMenu items in isolated E2E builds. This command
// is limited to the plugin submenu and is omitted from production.
#[cfg(all(feature = "e2e", target_os = "macos"))]
#[tauri::command]
pub(crate) fn e2e_plugin_menu(select: Option<usize>) -> Result<serde_json::Value, String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSApplication;
    use serde_json::json;
    let mtm = MainThreadMarker::new().ok_or("menu test requires main thread")?;
    let main = NSApplication::sharedApplication(mtm)
        .mainMenu()
        .ok_or("menu not loaded")?;
    let mut roots = vec![];
    let mut items = vec![];
    for index in 0..main.numberOfItems() {
        let Some(sub) = main.itemAtIndex(index).and_then(|x| x.submenu()) else {
            continue;
        };
        let name = sub.title().to_string();
        if name == msg_title() {
            for i in 0..sub.numberOfItems() {
                let Some(child) = sub.itemAtIndex(i) else { continue };
                items.push(
                    json!({"name":child.title().to_string(),"enabled":child.isEnabled(),"checked":child.state()!=0}),
                );
                if select == Some(i as usize) && child.isEnabled() && !child.isSeparatorItem() {
                    sub.performActionForItemAtIndex(i);
                }
            }
        }
        roots.push(name);
    }
    Ok(json!({"roots":roots,"items":items}))
}

#[test]
fn menu_labels_render_names_and_reject_controls_or_invalid_ids() {
    let mut entry = Entry {
        id: "mine".into(),
        title: "A & B".into(),
        command: "brief".into(),
        key: Some('w'),
        hint: None,
    };
    assert_eq!(label(&entry).unwrap(), "A && B    :brief    ␣ w");
    entry.hint = Some(",&".into());
    assert_eq!(label(&entry).unwrap(), "A && B    :brief    ,&&");
    entry.hint = Some("line\nother".into());
    assert_eq!(label(&entry).unwrap(), "A && B    :brief");
    entry.hint = None;
    entry.key = None;
    assert_eq!(label(&entry).unwrap(), "A && B    :brief");
    entry.id = MANAGER.into();
    assert!(label(&entry).is_none());
    entry.id = "mine".into();
    entry.title = "newline\nor tab".into();
    assert!(label(&entry).is_none());
}

#[test]
fn native_menu_follows_the_profile_even_after_switching_back() {
    assert_eq!(msg_title(), "Plugins");
    crate::language::restore(Some(&serde_json::json!({"language":"zh-CN"})));
    assert_eq!(msg_title(), "插件");
    crate::language::restore(Some(&serde_json::json!({"version":2})));
    assert_eq!(msg_title(), "Plugins");
}
