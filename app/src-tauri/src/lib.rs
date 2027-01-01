mod agents;
mod codex;
mod preview;
mod config;
mod consensus;
mod delivery;
mod editing;
mod env;
mod fork;
mod grok;
mod history;
mod session_log;
mod driver_store;
mod plugin_catalog;
mod language;
#[cfg(target_os = "linux")]
mod linux;
mod credentials;
mod plugin_menu;
mod plugin_store;
mod private_store;
mod mcp;
mod poll;
mod pocket;
mod pty;
mod reader;
mod resources;
mod run;
mod station;
mod store;
mod themes;
mod tmux;

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex, OnceLock};

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

struct Core {
    home: PathBuf,
    tmux: tmux::Tmux,
    hooks: agents::Hooks,
    // Serialize a lifecycle transition with the corresponding ownership check.
    monitor: Mutex<poll::Monitor>,
    drivers: driver_store::Access,
    relay: mpsc::SyncSender<()>,
}

impl Core {
    fn status_dir(&self) -> PathBuf {
        self.home.join("status")
    }
}

#[derive(Default)]
struct App {
    core: OnceLock<Result<Arc<Core>, String>>,
    mcp: mcp::Handle,
    clients: pty::Clients,
    approvals: Mutex<Option<pocket::permission::Broker>>,
    uploads: pocket::uploads::Uploads,
    pauses: delivery::turn::Pauses,
    downloads: pocket::apks::Downloads,
    pages: pocket::pages::Previews,
}

impl App {
    fn core(&self) -> Result<&Core, String> {
        self.core.get_or_init(open_core).as_deref().map_err(Clone::clone)
    }
}

fn data_dir() -> PathBuf {
    std::env::var("VIM_CANVAS_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| env::home_dir().join(".vim-canvas"))
}

fn open_core() -> Result<Arc<Core>, String> {
    let home = std::path::absolute(data_dir()).map_err(|e| e.to_string())?;
    fs::create_dir_all(home.join("status")).map_err(|e| crate::tr_format!("Can’t create {} · {e}", "无法创建 {}：{e}", home.display()))?;
    let tmux = tmux::Tmux::new(&home);
    let hooks = agents::write_hooks(&home).map_err(|e| e.to_string())?;
    let (relay, events) = mpsc::sync_channel(1);
    let core = Arc::new(Core { home, tmux, hooks, monitor: Mutex::default(), drivers: Default::default(), relay });
    station::watch(Arc::downgrade(&core), events)?;
    Ok(core)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Init {
    user_home: String,
    data_dir: String,
    state: Option<Value>,
    agents: Vec<agents::Agent>,
    plugin_menu: bool,
    tmux_available: bool,
    problem: Option<String>,
    e2e: bool,
}

#[tauri::command(async)]
fn init(app: State<'_, App>) -> Result<Init, String> {
    let core = app.core()?;
    let state = store::load(&core.home)?;
    language::restore(state.as_ref());
    store::sync(&core.home);
    let (agents, warning) = agents::list(&core.home);
    let tmux = tmux::Tmux::check();
    Ok(Init {
        user_home: env::home_dir().display().to_string(),
        data_dir: core.home.display().to_string(),
        plugin_menu: cfg!(target_os = "macos"),
        state,
        agents,
        tmux_available: tmux.is_ok(),
        problem: tmux.err().or(warning),
        e2e: cfg!(feature = "e2e"),
    })
}

#[tauri::command(async)]
fn refresh_agents(app: State<'_, App>, reload: bool) -> Result<(Vec<agents::Agent>, Option<String>, bool), String> {
    let core = app.core()?;
    let problem = if reload { env::refresh_path().err() } else { None };
    let (agents, warning) = agents::list(&core.home);
    let tmux = tmux::Tmux::check();
    let available = tmux.is_ok();
    Ok((agents, problem.or(warning).or_else(|| tmux.err()), available))
}

#[tauri::command(async)]
fn driver_packages(app: State<'_, App>, request: driver_store::Request) -> Result<Value, String> {
    let core = app.core()?;
    let activate = matches!(&request, driver_store::Request::Activate { .. });
    let result = driver_store::handle(&core.home, &core.drivers, request)?;
    if activate { let _ = core.relay.try_send(()); }
    Ok(result)
}

#[tauri::command(async)]
fn plugin_package(app: State<'_, App>, request: plugin_store::Request) -> Result<Value, String> {
    plugin_store::handle(&app.core()?.home, request)
}

// A background sync may be waiting for an OAuth round trip or a sandbox
// response. Never occupy the UI thread or exhaust the IPC executor.
#[tauri::command]
async fn plugin_source(
    app: State<'_, App>,
    binding: plugin_store::extensions::Binding,
    job: Option<String>,
    connect: bool,
    credentials: Option<station::adapters::Credentials>,
    channel: Channel<Value>,
) -> Result<Value, String> {
    let core = app.core.get_or_init(open_core).clone()?;
    tauri::async_runtime::spawn_blocking(move || {
        station::adapters::run(&core, &binding, job.as_deref(), connect, credentials, channel)
    }).await.map_err(|_| crate::language::text("Source read canceled", "来源读取已中止"))?
}

#[tauri::command]
fn plugin_source_reply(ticket: String, result: Value) -> Result<(), String> {
    station::adapters::reply(&ticket, result)
}

#[tauri::command(async)]
fn plugin_host(app: State<'_, App>, request: station::Request) -> Result<Value, String> {
    station::handle(app.core()?, request)
}

#[tauri::command(async)]
fn save_state(app: State<'_, App>, state: Value) -> Result<(), String> {
    language::restore(Some(&state));
    store::save(&app.core()?.home, &state)
}

#[tauri::command(async)]
fn poll_sessions(
    app: State<'_, App>,
    items: Vec<poll::Item>,
    notes: Option<Vec<consensus::Note>>,
    memory: Option<HashSet<String>>,
) -> Result<poll::Poll, String> {
    let core = app.core()?;
    let mut monitor = core.monitor.lock().map_err(|e| e.to_string())?;
    monitor.poll(&core.tmux, &core.home, items, notes.unwrap_or_default(), memory.unwrap_or_default())
}

#[tauri::command(async)]
fn create_consensus(app: State<'_, App>, ws: String, title: String) -> Result<consensus::Preview, String> {
    let core = app.core()?;
    store::resolve_dir(&ws)?;
    consensus::create(&core.home, ws, title)
}

/// A document has its own editor so it never replaces a project's nvim buffer.
#[tauri::command(async)]
fn edit_consensus(app: State<'_, App>, note: consensus::Note, theme: Option<String>) -> Result<String, String> {
    let core = app.core()?;
    let path = note.existing_file(&core.home)?;
    let name = note.target();
    if core.tmux.state(&name)? == tmux::PaneState::Live {
        return Ok(name);
    }
    let editor = env::which("nvim").ok_or(crate::language::text("nvim not found. Install Neovim and press e to open the file already created.", "找不到 nvim，请先安装 Neovim，再按 e 打开已创建的文件"))?;
    let mut argv = vec![editor.display().to_string()];
    themes::nvim_args(&mut argv, theme.as_deref());
    argv.extend(["--".into(), path.display().to_string()]);
    core.tmux.kill(&name)?;
    core.tmux.spawn(&name, &note.ws, &[], &argv, false)?;
    Ok(name)
}

#[tauri::command(async)]
fn read_consensus(app: State<'_, App>, note: consensus::Note) -> Result<reader::Reading, String> {
    reader::markdown(&note.existing_file(&app.core()?.home)?)
}

#[tauri::command(async)]
fn read_scrollback(app: State<'_, App>, id: String) -> Result<reader::Reading, String> {
    reader::scrollback(&app.core()?.tmux, &id)
}

#[tauri::command(async)]
fn read_conversation(agent: String, sid: String) -> Option<reader::Reading> {
    reader::conversation(&agent, &sid)
}

/// Reuse a live pane or restore its exact session. Only an explicit restart can replace it.
#[tauri::command(async)]
fn spawn_agent(app: State<'_, App>, item: poll::Item, restart: bool, strict: Option<bool>) -> Result<run::Spawned, String> {
    let core = app.core()?;
    if item.sid.is_none() && !restart {
        fork::prepare(core, &item.id, &item.agent, &item.cwd)?;
    }
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    run::spawn(core, &item, restart, strict.unwrap_or(false), None)
}

/// nvim or yazi in the card's directory, kept alive until the program quits.
#[tauri::command(async)]
fn spawn_tool(app: State<'_, App>, id: String, tool: String, cwd: String, theme: Option<String>) -> Result<String, String> {
    if tool != "nvim" && tool != "yazi" {
        return Err(crate::tr_format!("Unknown tool · {tool}", "未知的工具：{tool}"));
    }
    let core = app.core()?;
    let name = format!("vc-{id}-{tool}");
    match core.tmux.state(&name)? {
        tmux::PaneState::Live => return Ok(name),
        tmux::PaneState::Dead => core.tmux.kill(&name)?,
        tmux::PaneState::Missing => {}
    }
    let program = env::which(&tool).ok_or_else(|| crate::tr_format!("{tool} not found on PATH", "PATH 里找不到 {tool}"))?;
    let mut argv = vec![program.display().to_string()];
    if tool == "nvim" {
        themes::nvim_args(&mut argv, theme.as_deref());
    } else {
        // yazi asks the terminal at startup whether it can show images; with no
        // client attached yet nobody answers and previews are disabled.
        let wait = r#"i=0; while [ "$("$0" display -p '#{session_attached}')" = 0 ] && [ $i -lt 100 ]; do sleep 0.02; i=$((i+1)); done; exec "$1""#;
        argv = ["/bin/sh", "-c", wait, &tmux::Tmux::bin()?.to_string_lossy()].map(String::from).into_iter().chain(argv).collect();
    }
    core.tmux.spawn(&name, &cwd, &[], &argv, false)?;
    Ok(name)
}

#[tauri::command(async)]
fn kill_card(app: State<'_, App>, id: String) -> Result<(), String> {
    let core = app.core()?;
    if !history::valid_card(&id) { return Err(crate::language::text("Invalid card ID", "卡片 ID 无效").into()); }
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    for name in [format!("vc-{id}"), format!("vc-{id}-nvim"), format!("vc-{id}-yazi")] {
        core.tmux.kill(&name)?;
    }
    // Keep the binding and last hook, even if this card had not polled yet.
    Ok(())
}

/// Stops every hosted process, which is what a reboot does.
#[tauri::command(async)]
fn kill_server(app: State<'_, App>) -> Result<(), String> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    core.tmux.kill_server()?;
    Ok(())
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
fn attach(app: State<'_, App>, target: String, cols: u16, rows: u16, width: u16, height: u16, on_data: Channel<InvokeResponseBody>) -> Result<u32, String> {
    let core = app.core()?;
    app.clients.attach(&core.tmux, &target, pty::size(cols, rows, width, height), on_data)
}

#[tauri::command]
fn pty_write(app: State<'_, App>, client: u32, data: String) {
    app.clients.write(client, data.into_bytes());
}

/// Legacy mouse reports are bytes, not UTF-8 text.
#[tauri::command]
fn pty_write_binary(app: State<'_, App>, client: u32, data: Vec<u8>) {
    app.clients.write(client, data);
}

#[tauri::command]
fn pty_resize(app: State<'_, App>, client: u32, cols: u16, rows: u16, width: u16, height: u16) {
    app.clients.resize(client, cols, rows, width, height);
}

#[tauri::command(async)]
fn detach(app: State<'_, App>, client: u32) {
    app.clients.detach(client);
}

#[tauri::command(async)]
fn scroll_up(app: State<'_, App>, target: String) -> Result<(), String> {
    app.core()?.tmux.run(&["copy-mode", "-u", "-t", &format!("={target}:")]).map(|_| ())
}

#[tauri::command(async)]
fn complete_dir(input: String) -> Vec<String> {
    store::complete_dir(&input)
}

#[tauri::command(async)]
fn project_dirs(input: String) -> store::ProjectDirs {
    store::project_dirs(&input)
}

#[tauri::command(async)]
fn create_project_dir(input: String) -> Result<String, String> {
    store::create_project_dir(&input)
}

#[cfg(target_os = "macos")]
/// macOS returns nil here once an update has replaced the app on disk while it
/// runs. `NSOpenPanel::openPanel` panics on that and takes the whole app down.
fn open_panel(_: objc2::MainThreadMarker) -> Result<objc2::rc::Retained<objc2_app_kit::NSOpenPanel>, &'static str> {
    let panel: Option<_> = unsafe { objc2::msg_send![objc2::class!(NSOpenPanel), openPanel] };
    panel.ok_or_else(|| language::text(
        "macOS didn’t open the file chooser, usually because Vimber was updated while open. Quit and reopen Vimber, then try again. Your sessions keep running.",
        "macOS 没有打开选择窗口，通常是因为 Vimber 开着时被更新了。请退出并重新打开 Vimber 后再试，会话不会中断。",
    ))
}

#[cfg(target_os = "linux")]
#[tauri::command]
fn choose_project(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    linux::choose(&window, linux::Picker::Project, None)?
        .map(|path| path.into_os_string().into_string().map_err(|_| {
            language::text("Choose a folder with a UTF-8 path", "请选择路径为 UTF-8 的目录").into()
        }))
        .transpose()
}

#[cfg(target_os = "macos")]
/// A synchronous Tauri command runs on the UI thread. The returned path
/// still goes through resolve_dir and the normal workspace registration.
#[tauri::command]
fn choose_project() -> Result<Option<String>, String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseCancel, NSModalResponseOK};
    let mtm = MainThreadMarker::new().ok_or(crate::language::text("Choose a project in the main window", "请在主窗口选择项目"))?;
    let panel = open_panel(mtm)?;
    panel.setCanChooseFiles(false);
    panel.setCanChooseDirectories(true);
    panel.setCanCreateDirectories(false);
    panel.setAllowsMultipleSelection(false);
    let result = panel.runModal();
    if result == NSModalResponseCancel {
        return Ok(None);
    }
    if result == NSModalResponseOK {
        if let Some(path) = panel.URL().and_then(|url| url.path()) {
            return Ok(Some(path.to_string()));
        }
    }
    Err(crate::language::text("Can’t select project. Enter the folder path directly.", "无法选择项目，请直接输入目录").into())
}

#[tauri::command(async)]
fn resolve_dir(input: String) -> Result<String, String> {
    store::resolve_dir(&input)
}

/// Create missing files without rewriting the user's configuration.
#[tauri::command(async)]
fn create_config(app: State<'_, App>, text: String, bindings: String) -> Result<String, String> {
    let core = app.core()?;
    config::create(&core.home.join(config::LEGACY), crate::language::text("# Legacy settings. See appearance.conf for appearance and keymaps.conf for shortcuts.\n", "# 兼容旧配置。外观见 appearance.conf，快捷键见 keymaps.conf。\n"))?;
    let appearance = core.home.join(config::APPEARANCE);
    config::create(&appearance, &text)?;
    config::create(&core.home.join(config::KEYS), &bindings)?;
    Ok(appearance.display().to_string())
}

#[tauri::command(async)]
fn read_config(app: State<'_, App>) -> Result<Vec<config::Line>, String> {
    Ok(config::read_all(&app.core()?.home))
}

/// The config file in nvim, in its own tmux session.
#[tauri::command(async)]
fn edit_config(
    app: State<'_, App>,
    file: String,
    row: Option<usize>,
    extra: Option<String>,
    extra_row: Option<usize>,
    theme: Option<String>,
) -> Result<(String, bool), String> {
    let core = app.core()?;
    let (path, name) = config::editor(&core.home, &file)?;
    let mut row = row.filter(|n| *n > 0);
    match core.tmux.state(&name)? {
        tmux::PaneState::Live => {
            let located = extra_row.is_none() && row.is_none_or(|n| config::locate(&core.tmux, &name, n));
            return Ok((name, located));
        }
        tmux::PaneState::Dead => core.tmux.kill(&name)?,
        tmux::PaneState::Missing => {}
    }
    let program = env::which("nvim").ok_or(crate::language::text("nvim not found on PATH", "PATH 里找不到 nvim"))?;
    if file == config::KEYS || file == config::APPEARANCE {
        let extra = extra.as_deref().unwrap_or("");
        if let Some(offset) = config::supplement(&path, extra)? {
            if let Some(n) = extra_row.filter(|n| (1..=extra.lines().count()).contains(n)) {
                row = Some(offset + n);
            }
        }
    }
    let mut argv = vec![program.display().to_string(), "-c".into(), config::REMEMBER_EDITOR.into()];
    themes::nvim_args(&mut argv, theme.as_deref());
    if let Some(n) = row { argv.push(format!("+{n}")); }
    argv.push("--".into());
    argv.push(path.display().to_string());
    let vars = [("VIMBER_CONFIG_FILE", path.display().to_string())];
    core.tmux.spawn(&name, &core.home.display().to_string(), &vars, &argv, false)?;
    Ok((name, extra_row.is_none() || row.is_some()))
}

/// `None` is the system's frosted material. A radius replaces it with a plain
/// blur of that strength, like kitty's `background_blur`; 0 is no blur.
#[cfg(target_os = "linux")]
#[tauri::command]
fn set_blur(radius: Option<i32>) {
    // Desktop effects are controlled by the Linux compositor.
    let _ = radius;
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn set_blur(window: tauri::WebviewWindow, radius: Option<i32>) -> Result<(), String> {
    use tauri::window::{Effect, EffectState, EffectsBuilder};

    let material = radius.is_none().then(|| EffectsBuilder::new().effect(Effect::HudWindow).state(EffectState::Active).build());
    window.set_effects(material).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    if !set_window_blur_radius(&window, radius.unwrap_or(0)) {
        return Err(crate::language::text("This system version doesn’t support adjusting the blur radius", "这个系统版本调不了模糊半径").into());
    }
    Ok(())
}

/// Private CoreGraphics call, looked up at run time so that its removal would
/// only disable the setting.
#[cfg(target_os = "macos")]
fn set_window_blur_radius(window: &tauri::WebviewWindow, radius: i32) -> bool {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    use std::ffi::{c_char, c_void};

    extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;

    let Ok(ns_window) = window.ns_window() else { return false };
    unsafe {
        let connection = dlsym(RTLD_DEFAULT, c"CGSMainConnectionID".as_ptr());
        let set = dlsym(RTLD_DEFAULT, c"CGSSetWindowBackgroundBlurRadius".as_ptr());
        if connection.is_null() || set.is_null() {
            return false;
        }
        let connection: unsafe extern "C" fn() -> i32 = std::mem::transmute(connection);
        let set: unsafe extern "C" fn(i32, isize, i32) -> i32 = std::mem::transmute(set);
        let number: isize = msg_send![&*(ns_window as *const AnyObject), windowNumber];
        set(connection(), number, radius) == 0
    }
}

#[cfg(feature = "e2e")]
#[tauri::command(async)]
fn e2e_log(app: State<'_, App>, line: String) -> Result<(), String> {
    use std::io::Write;
    let file = app.core()?.home.join("e2e.log");
    let mut f = fs::OpenOptions::new().create(true).append(true).open(file).map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

#[cfg(all(feature = "e2e", target_os = "linux"))]
#[tauri::command]
fn e2e_snapshot(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    use gtk::prelude::*;
    let native = window.gtk_window().map_err(|e| e.to_string())?;
    let surface = native.window().ok_or("Window not mapped")?;
    let image = surface.pixbuf(0, 0, surface.width(), surface.height())
        .ok_or("No GTK window image")?;
    image.savev(path, "png", &[]).map_err(|e| e.to_string())
}

#[cfg(all(feature = "e2e", target_os = "macos"))]
#[tauri::command(async)]
fn e2e_snapshot(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;

    let (tx, rx) = std::sync::mpsc::channel();
    window
        .with_webview(move |webview| unsafe {
            let view = &*(webview.inner() as *const WKWebView);
            let done = block2::RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
                let png = image.as_ref().and_then(|image| {
                    let rep = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
                    rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                });
                let _ = tx.send(png.map(|data| data.to_vec()));
            });
            view.takeSnapshotWithConfiguration_completionHandler(None, &done);
        })
        .map_err(|e| e.to_string())?;
    let png = rx
        .recv_timeout(std::time::Duration::from_secs(20))
        .map_err(|e| e.to_string())?
        .ok_or("snapshot failed")?;
    fs::write(path, png).map_err(|e| e.to_string())
}

/// Runs `change` with the web view's WKPreferences, for the switches that have
/// no public API.
#[cfg(target_os = "macos")]
fn with_preferences(window: &tauri::WebviewWindow, change: unsafe fn(&objc2::runtime::AnyObject)) {
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;

    let _ = window.with_webview(move |webview| unsafe {
        let view = webview.inner() as *mut AnyObject;
        let config: Retained<AnyObject> = msg_send![view, configuration];
        let prefs: Retained<AnyObject> = msg_send![&config, preferences];
        change(&prefs);
    });
}

/// WebKit hides user-installed fonts from web pages, and the terminal is meant
/// to use the same font as the user's own terminal.
#[cfg(target_os = "macos")]
unsafe fn allow_user_fonts(prefs: &objc2::runtime::AnyObject) {
    use objc2::{msg_send, sel};

    let supported: bool = msg_send![prefs, respondsToSelector: sel!(_setShouldAllowUserInstalledFonts:)];
    if supported {
        let _: () = msg_send![prefs, _setShouldAllowUserInstalledFonts: true];
    }
}

/// WebKit renders pages at about 60 fps whatever the display can do, and at 30
/// in Low Power Mode. This is the switch behind Safari's feature flags.
#[cfg(target_os = "macos")]
unsafe fn render_at_display_rate(prefs: &objc2::runtime::AnyObject) {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send, sel};

    let listed: bool = msg_send![class!(WKPreferences), respondsToSelector: sel!(_features)];
    let settable: bool = msg_send![prefs, respondsToSelector: sel!(_setEnabled:forFeature:)];
    if !listed || !settable {
        return;
    }
    let features: Retained<AnyObject> = msg_send![class!(WKPreferences), _features];
    let count: usize = msg_send![&features, count];
    for i in 0..count {
        let feature: Retained<AnyObject> = msg_send![&features, objectAtIndex: i];
        let key: Retained<AnyObject> = msg_send![&feature, key];
        let name: *const std::ffi::c_char = msg_send![&key, UTF8String];
        if std::ffi::CStr::from_ptr(name).to_bytes() == b"PreferPageRenderingUpdatesNear60FPSEnabled" {
            let _: () = msg_send![prefs, _setEnabled: false, forFeature: &*feature];
        }
    }
}

/// AppKit can abort inside the title bar update it runs when another process
/// starts capturing the window (window managers do, for previews). Skipping it
/// only loses the sharing badge next to the traffic lights.
#[cfg(target_os = "macos")]
fn ignore_sharing_badge(window: &tauri::WebviewWindow) {
    use objc2::runtime::{AnyObject, Bool, Imp, Sel};
    use objc2::{msg_send, sel};

    unsafe extern "C-unwind" fn ignore(_: &AnyObject, _: Sel, _: Bool) {
        #[cfg(feature = "e2e")]
        eprintln!("ignored sharing badge");
    }

    let Ok(ns_window) = window.ns_window() else { return };
    unsafe {
        let ns_window = &*(ns_window as *const AnyObject);
        let name = sel!(_setIsSelectivelyShared:);
        let exists: bool = msg_send![ns_window, respondsToSelector: name];
        if exists {
            let imp: Imp = std::mem::transmute(ignore as unsafe extern "C-unwind" fn(_, _, _));
            let class = ns_window.class() as *const _ as *mut _;
            objc2::ffi::class_addMethod(class, name, imp, c"v@:B".as_ptr());
        }
    }
}

/// Test runs may happen with the display asleep, when WebKit would otherwise
/// throttle the page's timers to a crawl.
#[cfg(all(feature = "e2e", target_os = "macos"))]
unsafe fn keep_timers_running(prefs: &objc2::runtime::AnyObject) {
    use objc2::{msg_send, sel};

    let throttling: bool = msg_send![prefs, respondsToSelector: sel!(_setHiddenPageDOMTimerThrottlingEnabled:)];
    if throttling {
        let _: () = msg_send![prefs, _setHiddenPageDOMTimerThrottlingEnabled: false];
    }
    let suppression: bool = msg_send![prefs, respondsToSelector: sel!(_setPageVisibilityBasedProcessSuppressionEnabled:)];
    if suppression {
        let _: () = msg_send![prefs, _setPageVisibilityBasedProcessSuppressionEnabled: false];
    }
}

pub fn run() {
    if std::env::args_os().nth(1).is_some_and(|s| s == "--mcp") {
        return mcp::stdio::run();
    }
    if std::env::args_os().nth(1).is_some_and(|s| s == "--vc-consensus") {
        consensus::emit(std::env::args_os().nth(2).map(|s| s.to_string_lossy().into_owned()));
        return;
    }
    if std::env::args_os().nth(1).is_some_and(|s| s == "--vc-turn") {
        if let Some(action) = std::env::args_os().nth(2) {
            agents::turns::emit(&action.to_string_lossy());
        }
        return;
    }
    // Reading the login shell takes a moment; start before the window asks.
    std::thread::spawn(env::login_env);

    let builder = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("vimber-preview", preview::html::serve)
        .manage(App::default()).on_menu_event(plugin_menu::selected).setup(|_app| {
        #[cfg(target_os = "macos")]
        if let Some(window) = tauri::Manager::get_webview_window(_app, "main") {
            ignore_sharing_badge(&window);
            with_preferences(&window, allow_user_fonts);
            with_preferences(&window, render_at_display_rate);
            #[cfg(feature = "e2e")]
            {
                with_preferences(&window, keep_timers_running);
                // Frame callbacks stop while the window is covered.
                let _ = window.set_always_on_top(true);
                let _ = window.set_visible_on_all_workspaces(true);
            }
        }
        Ok(())
    });

    #[cfg(feature = "e2e")]
    let builder = builder
        .invoke_handler(tauri::generate_handler![
            mcp::mcp_open, mcp::mcp_control, mcp::mcp_receipts, mcp::mcp_reply, mcp::documents::mcp_document, mcp::documents::mcp_replace, mcp::documents::mcp_commit,
            init, refresh_agents, plugin_host, plugin_package, plugin_source, plugin_source_reply, driver_packages, plugin_store::choose_plugin_file, save_state, poll_sessions, resources::disk_usage, create_consensus, edit_consensus, read_consensus, read_scrollback, read_conversation, spawn_agent, spawn_tool, kill_card, kill_server, attach,
            editing::begin_draft, editing::read_draft, editing::forget_draft, editing::project_paths,
            editing::clipboard_read, editing::clipboard_write, reader::latest_reply,
            preview::codex_image_preview, preview::html::codex_html_preview, preview::html::close_html_preview,
            preview::links::list_html_previews, preview::links::choose_html_file,
            preview::links::open_html_preview, preview::links::html_preview_source,
            fork::fork_history, fork::create_forks, fork::fork_snapshot, fork::forget_fork,
            delivery::review_delivery, delivery::deliver_draft, station::duty::deliver_watch,
            pocket::pocket_load, pocket::pocket_save, pocket::pocket_history, pocket::pocket_frame, delivery::pocket_reply, delivery::turn::pocket_turn, delivery::questions::pocket_questions, delivery::questions::pocket_answer,
            pocket::folders::pocket_folders,
            pocket::permission::pocket_requests, pocket::permission::pocket_decide, pocket::pocket_stop, delivery::pocket_create,
            pocket::uploads::pocket_begin, pocket::uploads::pocket_chunk, pocket::uploads::pocket_discard,
            pocket::apks::pocket_apk_begin,
            pocket::apks::pocket_apk_chunk,
            pocket::apks::pocket_apk_discard,
            pocket::pages::pocket_html_open,
            pocket::pages::pocket_html_chunk,
            pocket::pages::pocket_html_close,
            plugin_menu::plugin_menu, plugin_menu::e2e_plugin_menu,
            pty_write, pty_write_binary, pty_resize, detach, scroll_up, complete_dir, project_dirs, create_project_dir, choose_project, resolve_dir, create_config, read_config, themes::list_themes, edit_config, set_blur, e2e_log, e2e_snapshot
        ])
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                if let Some(script) = std::env::var("VIM_CANVAS_E2E").ok().and_then(|p| fs::read_to_string(p).ok()) {
                    let _ = webview.eval(script);
                }
            }
        });

    #[cfg(not(feature = "e2e"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        mcp::mcp_open, mcp::mcp_control, mcp::mcp_receipts, mcp::mcp_reply, mcp::documents::mcp_document, mcp::documents::mcp_replace, mcp::documents::mcp_commit,
        init, refresh_agents, plugin_host, plugin_package, plugin_source, plugin_source_reply, driver_packages, plugin_store::choose_plugin_file, save_state, poll_sessions, resources::disk_usage, create_consensus, edit_consensus, read_consensus, read_scrollback, read_conversation, spawn_agent, spawn_tool, kill_card, kill_server, attach,
        editing::begin_draft, editing::read_draft, editing::forget_draft, editing::project_paths,
        editing::clipboard_read, editing::clipboard_write, reader::latest_reply,
        preview::codex_image_preview, preview::html::codex_html_preview, preview::html::close_html_preview,
        preview::links::list_html_previews, preview::links::choose_html_file,
        preview::links::open_html_preview, preview::links::html_preview_source,
        fork::fork_history, fork::create_forks, fork::fork_snapshot, fork::forget_fork,
        delivery::review_delivery, delivery::deliver_draft, station::duty::deliver_watch,
        pocket::pocket_load, pocket::pocket_save, pocket::pocket_history, pocket::pocket_frame, delivery::pocket_reply, delivery::turn::pocket_turn, delivery::questions::pocket_questions, delivery::questions::pocket_answer,
        pocket::folders::pocket_folders,
        pocket::permission::pocket_requests, pocket::permission::pocket_decide, pocket::pocket_stop, delivery::pocket_create,
        pocket::uploads::pocket_begin, pocket::uploads::pocket_chunk, pocket::uploads::pocket_discard,
        pocket::apks::pocket_apk_begin,
        pocket::apks::pocket_apk_chunk,
        pocket::apks::pocket_apk_discard,
        pocket::pages::pocket_html_open,
        pocket::pages::pocket_html_chunk,
        pocket::pages::pocket_html_close,
        plugin_menu::plugin_menu,
        pty_write, pty_write_binary, pty_resize, detach, scroll_up, complete_dir, project_dirs, create_project_dir, choose_project, resolve_dir, create_config, read_config, themes::list_themes, edit_config, set_blur
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running Vimber");
}
