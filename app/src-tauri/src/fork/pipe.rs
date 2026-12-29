//! Bounded, local JSON-lines transport. Never put old prompts in argv, return
//! CLI stderr to the WebView, or hold the tmux monitor while waiting for a CLI.
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    os::unix::process::CommandExt,
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver, SyncSender},
    thread,
    time::{Duration, Instant},
};

type WriteJob = (Vec<u8>, SyncSender<bool>);
const LINE: u64 = 48 << 20;

pub(super) struct Pipe {
    child: Child,
    tx: Option<SyncSender<WriteJob>>,
    rx: Receiver<Value>,
    end: Instant,
    problem: String,
}

impl Pipe {
    pub fn start(cmd: &mut Command, agent: &str) -> Result<Self, String> {
        let mut child = cmd
            .process_group(0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| crate::tr_format!("Can’t start the {agent} history interface. Check the installation.", "无法启动 {agent} 历史接口，请检查安装"))?;
        let mut input = child.stdin.take().expect("piped");
        let mut output = BufReader::new(child.stdout.take().expect("piped"));
        let (tx, jobs) = mpsc::sync_channel::<WriteJob>(1);
        thread::spawn(move || {
            for (bytes, ack) in jobs {
                let ok = input.write_all(&bytes).and_then(|_| input.flush()).is_ok();
                if ack.send(ok).is_err() || !ok {
                    break;
                }
            }
        });
        let (lines, rx) = mpsc::sync_channel(2);
        thread::spawn(move || loop {
            let mut line = Vec::new();
            if (&mut output).take(LINE).read_until(b'\n', &mut line).is_err() || !line.ends_with(b"\n") {
                break;
            }
            if let Ok(v) = serde_json::from_slice(&line) {
                if lines.send(v).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            tx: Some(tx),
            rx,
            end: Instant::now() + Duration::from_secs(90),
            problem: crate::tr_format!("The {agent} history interface timed out or exited. Check the CLI version and local session records.", "{agent} 历史接口超时或退出，请检查 CLI 版本与本地会话记录"),
        })
    }
    fn remaining(&self) -> Duration {
        self.end
            .saturating_duration_since(Instant::now())
            .min(Duration::from_secs(15))
    }
    pub fn send(&self, v: Value) -> Result<(), String> {
        let mut data = serde_json::to_vec(&v).map_err(|e| e.to_string())?;
        data.push(b'\n');
        let (done, ack) = mpsc::sync_channel(1);
        self.tx
            .as_ref()
            .ok_or(&self.problem)?
            .try_send((data, done))
            .map_err(|_| &self.problem)?;
        if ack.recv_timeout(self.remaining()) != Ok(true) {
            return Err(self.problem.clone());
        }
        Ok(())
    }
    pub fn read(&self) -> Result<Value, String> {
        if Instant::now() >= self.end {
            return Err(self.problem.clone());
        }
        self.rx.recv_timeout(self.remaining()).map_err(|_| self.problem.clone())
    }
    pub fn close(mut self) -> Result<(), String> {
        self.tx.take();
        let until = Instant::now() + Duration::from_secs(6);
        loop {
            while self.rx.try_recv().is_ok() {}
            match self.child.try_wait() {
                Ok(Some(s)) if s.success() => return Ok(()),
                Ok(None) if Instant::now() < until => thread::sleep(Duration::from_millis(15)),
                _ => return Err(self.problem.clone()),
            }
        }
    }
}

impl Drop for Pipe {
    fn drop(&mut self) {
        self.tx.take();
        if matches!(self.child.try_wait(), Ok(None)) {
            // Only the private process group created for this adapter.
            unsafe {
                libc::kill(-(self.child.id() as i32), libc::SIGKILL);
            }
            let _ = self.child.wait();
        }
    }
}
