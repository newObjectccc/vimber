mod agents;
mod codex;
mod env;
mod poll;
mod pty;
mod store;
mod tmux;

use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

struct Core {
    home: PathBuf,
    tmux: tmux::Tmux,
    hooks: agents::Hooks,
}

impl Core {
    fn status_dir(&self) -> PathBuf {
        self.home.join("status")
    }

    fn forget_status(&self, id: &str) {
        let _ = fs::remove_file(self.status_dir().join(id));
        let _ = fs::remove_file(self.status_dir().join(format!("{id}.prompt")));
    }
}

#[derive(Default)]
struct App {
    core: OnceLock<Result<Core, String>>,
    clients: pty::Clients,
}

impl App {
    fn core(&self) -> Result<&Core, String> {
        self.core.get_or_init(open_core).as_ref().map_err(Clone::clone)
    }
}

fn data_dir() -> PathBuf {
    std::env::var("VIM_CANVAS_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| env::home_dir().join(".vim-canvas"))
}

fn open_core() -> Result<Core, String> {
    let home = data_dir();
    fs::create_dir_all(home.join("status")).map_err(|e| format!("无法创建 {}：{e}", home.display()))?;
    let tmux = tmux::Tmux::new(&home);
    let hooks = agents::write_hooks(&home).map_err(|e| e.to_string())?;
    Ok(Core { home, tmux, hooks })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Init {
    user_home: String,
    data_dir: String,
    state: Option<Value>,
    agents: Vec<agents::Agent>,
    problem: Option<String>,
    e2e: bool,
}

#[tauri::command(async)]
fn init(app: State<'_, App>) -> Result<Init, String> {
    let core = app.core()?;
    Ok(Init {
        user_home: env::home_dir().display().to_string(),
        data_dir: core.home.display().to_string(),
        state: store::load(&core.home),
        agents: agents::list(&core.home),
        problem: tmux::Tmux::bin().err(),
        e2e: cfg!(feature = "e2e"),
    })
}

#[tauri::command(async)]
fn save_state(app: State<'_, App>, state: Value) -> Result<(), String> {
    store::save(&app.core()?.home, &state)
}

#[tauri::command(async)]
fn poll_sessions(app: State<'_, App>, items: Vec<poll::Item>) -> Result<poll::Poll, String> {
    let core = app.core()?;
    Ok(poll::poll(&core.tmux, &core.status_dir(), items))
}

#[derive(Serialize)]
struct Spawned {
    /// The card already had a live process; nothing was started.
    running: bool,
    sid: Option<String>,
}

/// Starts the agent for a card, resuming its own session when there is one.
/// A live process is only replaced when `restart` is set.
#[tauri::command(async)]
fn spawn_agent(app: State<'_, App>, id: String, agent: String, cwd: String, sid: Option<String>, restart: bool) -> Result<Spawned, String> {
    let core = app.core()?;
    let name = format!("vc-{id}");
    if !restart && core.tmux.has(&name) && !core.tmux.is_dead(&name) {
        return Ok(Spawned { running: true, sid });
    }
    let def = agents::list(&core.home)
        .into_iter()
        .find(|a| a.id == agent)
        .ok_or_else(|| format!("未知的 agent：{agent}"))?;
    store::resolve_dir(&cwd)?;
    let (mut argv, sid) = agents::launch(&def, sid.as_deref(), &core.hooks);
    let program = env::which(&argv[0]).ok_or_else(|| format!("PATH 里找不到 {}", argv[0]))?;
    argv[0] = program.display().to_string();

    core.tmux.kill(&name);
    core.forget_status(&id);
    let vars = [("VC_SESSION", id.clone()), ("VC_STATUS_DIR", core.status_dir().display().to_string())];
    core.tmux.spawn(&name, &cwd, &vars, &argv, true)?;
    Ok(Spawned { running: false, sid })
}

/// nvim or yazi in the card's directory, kept alive until the program quits.
#[tauri::command(async)]
fn spawn_tool(app: State<'_, App>, id: String, tool: String, cwd: String) -> Result<String, String> {
    if tool != "nvim" && tool != "yazi" {
        return Err(format!("未知的工具：{tool}"));
    }
    let core = app.core()?;
    let name = format!("vc-{id}-{tool}");
    if core.tmux.has(&name) && !core.tmux.is_dead(&name) {
        return Ok(name);
    }
    core.tmux.kill(&name);
    let program = env::which(&tool).ok_or_else(|| format!("PATH 里找不到 {tool}"))?;
    core.tmux.spawn(&name, &cwd, &[], &[program.display().to_string()], false)?;
    Ok(name)
}

#[tauri::command(async)]
fn kill_card(app: State<'_, App>, id: String) -> Result<(), String> {
    let core = app.core()?;
    for name in [format!("vc-{id}"), format!("vc-{id}-nvim"), format!("vc-{id}-yazi")] {
        core.tmux.kill(&name);
    }
    core.forget_status(&id);
    Ok(())
}

/// Stops every hosted process, which is what a reboot does.
#[tauri::command(async)]
fn kill_server(app: State<'_, App>) -> Result<(), String> {
    let _ = app.core()?.tmux.run(&["kill-server"]);
    Ok(())
}

#[tauri::command(async)]
fn attach(app: State<'_, App>, target: String, cols: u16, rows: u16, on_data: Channel<InvokeResponseBody>) -> Result<u32, String> {
    let core = app.core()?;
    app.clients.attach(&core.tmux, &target, cols, rows, on_data)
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
fn pty_resize(app: State<'_, App>, client: u32, cols: u16, rows: u16) {
    app.clients.resize(client, cols, rows);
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
fn resolve_dir(input: String) -> Result<String, String> {
    store::resolve_dir(&input)
}

#[cfg(feature = "e2e")]
#[tauri::command(async)]
fn e2e_log(app: State<'_, App>, line: String) -> Result<(), String> {
    use std::io::Write;
    let file = app.core()?.home.join("e2e.log");
    let mut f = fs::OpenOptions::new().create(true).append(true).open(file).map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

#[cfg(feature = "e2e")]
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

/// WebKit hides user-installed fonts from web pages, and the terminal is meant
/// to use the same font as the user's own terminal.
#[cfg(target_os = "macos")]
fn allow_user_fonts(window: &tauri::WebviewWindow) {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};

    let _ = window.with_webview(|webview| unsafe {
        let view = webview.inner() as *mut AnyObject;
        let config: Retained<AnyObject> = msg_send![view, configuration];
        let prefs: Retained<AnyObject> = msg_send![&config, preferences];
        let supported: bool = msg_send![&prefs, respondsToSelector: sel!(_setShouldAllowUserInstalledFonts:)];
        if supported {
            let _: () = msg_send![&prefs, _setShouldAllowUserInstalledFonts: true];
        }
    });
}

/// Test runs may happen with the display asleep, when WebKit would otherwise
/// throttle the page's timers to a crawl.
#[cfg(all(feature = "e2e", target_os = "macos"))]
fn keep_timers_running(window: &tauri::WebviewWindow) {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};

    let _ = window.with_webview(|webview| unsafe {
        let view = webview.inner() as *mut AnyObject;
        let config: Retained<AnyObject> = msg_send![view, configuration];
        let prefs: Retained<AnyObject> = msg_send![&config, preferences];
        let throttling: bool = msg_send![&prefs, respondsToSelector: sel!(_setHiddenPageDOMTimerThrottlingEnabled:)];
        if throttling {
            let _: () = msg_send![&prefs, _setHiddenPageDOMTimerThrottlingEnabled: false];
        }
        let suppression: bool = msg_send![&prefs, respondsToSelector: sel!(_setPageVisibilityBasedProcessSuppressionEnabled:)];
        if suppression {
            let _: () = msg_send![&prefs, _setPageVisibilityBasedProcessSuppressionEnabled: false];
        }
    });
}

pub fn run() {
    // Reading the login shell takes a moment; start before the window asks.
    std::thread::spawn(env::login_env);

    let builder = tauri::Builder::default().manage(App::default()).setup(|app| {
        #[cfg(target_os = "macos")]
        if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
            allow_user_fonts(&window);
            #[cfg(feature = "e2e")]
            keep_timers_running(&window);
        }
        Ok(())
    });

    #[cfg(feature = "e2e")]
    let builder = builder
        .invoke_handler(tauri::generate_handler![
            init, save_state, poll_sessions, spawn_agent, spawn_tool, kill_card, kill_server, attach,
            pty_write, pty_write_binary, pty_resize, detach, scroll_up, complete_dir, resolve_dir, e2e_log, e2e_snapshot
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
        init, save_state, poll_sessions, spawn_agent, spawn_tool, kill_card, kill_server, attach,
        pty_write, pty_write_binary, pty_resize, detach, scroll_up, complete_dir, resolve_dir
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running vim-canvas");
}
