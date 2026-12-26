//! A tmux client attached through a PTY, streamed to the terminal view.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread;

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::env;
use crate::tmux::Tmux;

struct Client {
    master: Box<dyn MasterPty + Send>,
    input: mpsc::Sender<Vec<u8>>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Clients {
    next: AtomicU32,
    map: Mutex<HashMap<u32, Client>>,
}

fn size(cols: u16, rows: u16, width: u16, height: u16) -> PtySize {
    PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: width, pixel_height: height }
}

impl Clients {
    pub fn attach(
        &self,
        tmux: &Tmux,
        target: &str,
        cols: u16,
        rows: u16,
        width: u16,
        height: u16,
        out: Channel<InvokeResponseBody>,
    ) -> Result<u32, String> {
        let pair = native_pty_system().openpty(size(cols, rows, width, height)).map_err(|e| e.to_string())?;
        let mut cmd = CommandBuilder::new(Tmux::bin()?);
        cmd.args(tmux.base_args());
        cmd.args(["attach-session", "-t", &format!("={target}")]);
        cmd.env_clear();
        for (k, v) in env::login_env() {
            cmd.env(k, v);
        }
        let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        thread::spawn(move || {
            let mut buf = [0u8; 32 * 1024];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || out.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
                    break;
                }
            }
            let _ = out.send(InvokeResponseBody::Json("\"exit\"".into()));
        });
        // Writes go through one thread so keystrokes stay ordered and never block the UI.
        let (input, queue) = mpsc::channel::<Vec<u8>>();
        thread::spawn(move || {
            for bytes in queue {
                if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                    break;
                }
            }
        });

        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.map.lock().unwrap().insert(id, Client { master: pair.master, input, child });
        Ok(id)
    }

    pub fn write(&self, id: u32, data: Vec<u8>) {
        if let Some(c) = self.map.lock().unwrap().get(&id) {
            let _ = c.input.send(data);
        }
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16, width: u16, height: u16) {
        if let Some(c) = self.map.lock().unwrap().get(&id) {
            let _ = c.master.resize(size(cols, rows, width, height));
        }
    }

    /// Kills only the tmux client; the session and its program keep running.
    pub fn detach(&self, id: u32) {
        let client = self.map.lock().unwrap().remove(&id);
        if let Some(mut c) = client {
            let _ = c.child.kill();
            let _ = c.child.wait();
        }
    }
}
