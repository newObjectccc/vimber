//! A tmux client attached through a PTY, streamed to the terminal view.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::env;
use crate::preview::{html::Page, links::Offer};
use crate::tmux::Tmux;

struct Client {
    target: String,
    preview: Option<Arc<Page>>,
    offers: Vec<Offer>,
    master: Box<dyn MasterPty + Send>,
    input: mpsc::Sender<Vec<u8>>,
    last_escape: Option<Instant>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Clients {
    next: AtomicU32,
    map: Mutex<HashMap<u32, Client>>,
}

pub fn size(cols: u16, rows: u16, width: u16, height: u16) -> PtySize {
    PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: width, pixel_height: height }
}

// macOS often delivers a tmux redraw in dozens of 1 KiB reads. Keep
// draining the PTY while Tauri is sending the previous message. Bound both
// the queue and any wait for the next block; plain echoes go out at once.
const READ_SIZE: usize = 8 * 1024;
const FULL_BLOCK: usize = 1024;
const MAX_BATCH: usize = 128 * 1024;

fn read_pty(mut reader: impl Read, tx: mpsc::SyncSender<Vec<u8>>) {
    let mut buf = [0; READ_SIZE];
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if tx.send(buf[..n].to_vec()).is_err() { break; }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
}

fn next_output(rx: &mpsc::Receiver<Vec<u8>>) -> Option<Vec<u8>> {
    let mut batch = rx.recv().ok()?;
    // Under load tmux can send thousands of tiny cursor moves (ESC [ C)
    // one at a time. Treat escape sequences like bulk redraws. For plain
    // text only take what's already queued, so keystroke echoes never wait.
    while batch.len() < FULL_BLOCK && !batch.contains(&0x1b) {
        let Ok(next) = rx.try_recv() else { return Some(batch) };
        batch.extend_from_slice(&next);
    }
    // Let the reader drain a burst without waking this thread on every
    // 1 KiB hand-off. Only the forwarding thread waits, never the writer.
    let deadline = Instant::now() + Duration::from_millis(3);
    thread::sleep(Duration::from_micros(500));
    while batch.len() <= MAX_BATCH - READ_SIZE {
        let left = deadline.saturating_duration_since(Instant::now());
        let wait = left.min(Duration::from_micros(150));
        let Ok(next) = rx.recv_timeout(wait) else { break };
        batch.extend_from_slice(&next);
    }
    Some(batch)
}

impl Clients {
    pub fn attach(
        &self,
        tmux: &Tmux,
        target: &str,
        dimensions: PtySize,
        out: Channel<InvokeResponseBody>,
    ) -> Result<u32, String> {
        let pair = native_pty_system().openpty(dimensions).map_err(|e| e.to_string())?;
        let mut cmd = CommandBuilder::new(Tmux::bin()?);
        cmd.args(tmux.base_args());
        cmd.args(["attach-session", "-t", &format!("={target}")]);
        cmd.env_clear();
        for (k, v) in env::login_env() {
            cmd.env(k, v);
        }
        let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let (tx, rx) = mpsc::sync_channel(128);
        thread::spawn(move || read_pty(reader, tx));
        thread::spawn(move || {
            while let Some(bytes) = next_output(&rx) {
                if out.send(InvokeResponseBody::Raw(bytes)).is_err() {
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
        self.map.lock().unwrap().insert(id, Client {
            target: target.into(), preview: None, offers: Vec::new(),
            master: pair.master, input, last_escape: None, child,
        });
        Ok(id)
    }

    pub fn target(&self, id: u32) -> Option<String> {
        self.map.lock().ok()?.get(&id).map(|client| client.target.clone())
    }

    // The UI can choose an opaque ID, never supply a file path. The list
    // survives terminal reflow between opening the chooser and selecting.
    pub fn offer_pages(&self, id: u32, offers: Vec<Offer>) -> Option<()> {
        self.map.lock().ok()?.get_mut(&id)?.offers = offers;
        Some(())
    }

    pub fn offered_page(&self, id: u32, key: &str) -> Option<Offer> {
        self.map.lock().ok()?.get(&id)?.offers.iter().find(|o| o.id == key).cloned()
    }

    // One lease per attached terminal. Detach also revokes outstanding URLs.
    pub fn show_page(&self, id: u32, page: Page) -> Option<()> {
        self.map.lock().ok()?.get_mut(&id)?.preview = Some(Arc::new(page));
        Some(())
    }

    pub fn page(&self, key: &str) -> Option<Arc<Page>> {
        self.map.lock().ok()?.values().filter_map(|c| c.preview.as_ref())
            .find(|p| p.owns(key)).cloned()
    }

    pub fn client_page(&self, id: u32, key: &str) -> Option<Arc<Page>> {
        self.map.lock().ok()?.get(&id)?.preview.as_ref().filter(|p| p.owns(key)).cloned()
    }

    pub fn close_page(&self, id: u32, key: &str) {
        if let Some(c) = self.map.lock().unwrap().get_mut(&id) {
            if c.preview.as_ref().is_some_and(|p| p.owns(key)) {
                c.preview = None;
            }
        }
    }

    pub fn write(&self, id: u32, data: Vec<u8>) {
        if let Some(c) = self.map.lock().unwrap().get_mut(&id) {
            // tmux can hold a lone ESC for 500 ms while waiting for terminal
            // replies. CSI u identifies the key without delaying it. Leave
            // Alt, arrow, mouse and paste sequences intact.
            if data == b"\x1b" {
                c.last_escape = Some(Instant::now());
                let _ = c.input.send(b"\x1b[27;1u".to_vec());
            } else {
                let _ = c.input.send(data);
            }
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
            // Detach produces a focus-out sequence. Qwen and Gemini can
            // combine it with the preceding Escape as one input sequence.
            // Give their 50 ms parser a margin, off the UI thread and only
            // for a recent Escape. The client is already inaccessible.
            if let Some(at) = c.last_escape {
                if let Some(left) = Duration::from_millis(100).checked_sub(at.elapsed()) {
                    thread::sleep(left);
                }
            }
            let _ = c.child.kill();
            let _ = c.child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_echo_does_not_wait_for_another_read() {
        let (tx, rx) = mpsc::sync_channel(2);
        tx.send(b"j".to_vec()).unwrap();
        assert_eq!(next_output(&rx).unwrap(), b"j");
        tx.send(b"k".to_vec()).unwrap();
        assert_eq!(next_output(&rx).unwrap(), b"k");
    }

    #[test]
    fn joins_queued_short_fragments_in_order() {
        let (tx, rx) = mpsc::sync_channel(64);
        let mut data = Vec::new();
        for n in 1..=64 {
            let bytes = vec![n as u8; 100 + n];
            data.extend_from_slice(&bytes);
            tx.send(bytes).unwrap();
        }
        drop(tx);
        assert_eq!(next_output(&rx).unwrap(), data);
        assert!(next_output(&rx).is_none());
    }

    #[test]
    fn batches_are_bounded_and_keep_every_byte_through_eof() {
        let data: Vec<_> = (0..2 * MAX_BATCH + 37).map(|n| (n % 253) as u8).collect();
        let (tx, rx) = mpsc::sync_channel(data.len().div_ceil(READ_SIZE));
        read_pty(&data[..], tx);
        let mut received = Vec::new();
        let mut joined = false;
        while let Some(bytes) = next_output(&rx) {
            assert!(bytes.len() <= MAX_BATCH);
            joined |= bytes.len() > READ_SIZE;
            received.extend(bytes);
        }
        assert!(joined);
        assert_eq!(received, data);
    }

    #[test]
    fn cursor_sequences_keep_their_order_across_partial_reads() {
        let (tx, rx) = mpsc::sync_channel(4);
        for bytes in [b"\x1b[".as_slice(), b"C\x1b[C", b"\x1b", b"[2C"] {
            tx.send(bytes.to_vec()).unwrap();
        }
        drop(tx);
        assert_eq!(next_output(&rx).unwrap(), b"\x1b[C\x1b[C\x1b[2C");
        assert!(next_output(&rx).is_none());
    }

    #[test]
    fn full_block_is_flushed_even_while_the_pty_is_open() {
        let (tx, rx) = mpsc::sync_channel(2);
        tx.send(vec![123; FULL_BLOCK]).unwrap();
        assert_eq!(next_output(&rx).unwrap(), vec![123; FULL_BLOCK]);
        drop(tx);
        assert!(next_output(&rx).is_none());
    }
}
