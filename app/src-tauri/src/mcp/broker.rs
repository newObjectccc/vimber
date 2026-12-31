use super::{read_frame, stdio::fault, write_frame, MAX_REQUEST, MAX_RESPONSE, TIMEOUT};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap},
    fs::{self, File, OpenOptions},
    io::{self, BufReader, Write},
    os::unix::{
        fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
        net::{UnixListener, UnixStream},
    },
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    thread,
};
use tauri::ipc::Channel;
use uuid::Uuid;

pub(crate) type Handle = Mutex<Option<Broker>>;

#[derive(Clone, Default, Deserialize, Serialize)]
pub(super) struct Grants {
    pub paused: bool,
    pub profiles: Vec<Profile>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct StationScope {
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub source: Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub revision: Option<String>,
    pub account: String,
    pub team: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Profile {
    pub id: String,
    name: String,
    role: String,
    projects: Vec<String>,
    session: Option<String>,
    #[serde(default)]
    history: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workstation: Option<StationScope>,
    digest: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(super) connections: BTreeMap<String, super::hosts::Binding>,
}

pub(super) fn digest(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub(super) fn client_key() -> String {
    format!("vc_{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

impl Profile {
    pub(super) fn manual_key(&self, key: &str) -> bool {
        self.digest == digest(key.as_bytes())
    }

    pub(super) fn issue(
        name: String,
        role: String,
        projects: Vec<String>,
        session: Option<String>,
        history: bool,
    ) -> Result<(Self, String), String> {
        if name.trim().is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control)
        {
            return Err(crate::language::text("Enter a client name of 1–60 characters", "请填写 1–60 字的客户端名称").into());
        }
        if projects.is_empty()
            || projects.len() > 100
            || projects.iter().any(|p| Uuid::parse_str(p).is_err())
        {
            return Err(crate::language::text("Choose 1–100 projects", "请选择 1–100 个项目").into());
        }
        match role.as_str() {
            "session"
                if !history
                    && projects.len() == 1
                    && session.as_deref().is_some_and(crate::history::valid_card) =>
            {
                ()
            }
            "reader" | "planner" if session.is_none() => (),
            _ => return Err(crate::language::text("Check the role, projects and sessions", "请核对授权角色、项目和会话").into()),
        }
        let key = client_key();
        Ok((
            Self {
                id: Uuid::new_v4().to_string(),
                name: name.trim().into(),
                role,
                projects,
                session,
                history,
                workstation: None,
                digest: digest(key.as_bytes()),
                connections: BTreeMap::new(),
            },
            key,
        ))
    }
    fn view(&self) -> Value {
        json!({"id":self.id,"name":self.name,"role":self.role,"projects":self.projects,"session":self.session,"history":self.history,"workstation":self.workstation,
            "connections":self.connections.iter().map(|(agent,b)| (agent,&b.id)).collect::<BTreeMap<_,_>>() })
    }
}

impl Grants {
    fn load(home: &Path) -> io::Result<Self> {
        let path = home.join("mcp-clients.json");
        let file = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(e),
        };
        if !file.metadata()?.is_file() || file.metadata()?.len() > 512 * 1024 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(serde_json::from_reader(BufReader::new(file))?)
    }
    fn save(&self, home: &Path) -> io::Result<()> {
        let tmp = home.join(format!("mcp-{}.tmp", Uuid::new_v4()));
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&tmp)?;
        let result = (|| {
            let bytes = serde_json::to_vec(self)?;
            if bytes.len() > 512 * 1024 { return Err(io::ErrorKind::InvalidData.into()); }
            file.write_all(&bytes)?;
            file.sync_all()?;
            fs::rename(&tmp, home.join("mcp-clients.json"))
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result
    }
    pub(super) fn identify(&self, key: &str) -> Option<(String, Option<String>)> {
        if self.paused || key.len() != 67 {
            return None;
        }
        let hash = digest(key.as_bytes());
        self.profiles.iter().find_map(|p| {
            if p.digest == hash {
                return Some((p.id.clone(), None));
            }
            p.connections.values().find(|binding| binding.digest == hash)
                .map(|binding| (p.id.clone(), Some(binding.id.clone())))
        })
    }
}

// macOS limits sockaddr_un paths to 104 bytes. Keep the socket in an
// owner-only short directory, including when the app data path is very long.
pub(super) fn address(home: &Path, create: bool) -> io::Result<PathBuf> {
    let uid = unsafe { libc::geteuid() };
    let slug = digest(fs::canonicalize(home)?.as_os_str().as_encoded_bytes());
    let dir = PathBuf::from(format!("/tmp/vc-mcp-{uid}-{}", &slug[..24]));
    if create {
        match fs::DirBuilder::new().mode(0o700).create(&dir) {
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
            _ => (),
        }
    }
    let meta = fs::symlink_metadata(&dir)?;
    if !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o077 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(dir.join("server.sock"))
}

struct Shared {
    grants: Mutex<Grants>,
    requests: Mutex<Channel<Value>>,
    waiting: Mutex<HashMap<String, mpsc::SyncSender<Value>>>,
}

impl Shared {
    fn route(&self, msg: Value) -> Value {
        let method = msg["method"].as_str().unwrap_or("");
        let unavailable = || {
            super::stdio::lost_reply(
                method,
                &msg["params"],
                "DESKTOP_BUSY",
                "Desktop did not reply in time.",
            )
        };
        let denied = || {
            fault(
                method,
                "ACCESS_DENIED",
                "Client key is invalid, paused or revoked.",
                "Check the client in :mcp. A revoked client needs new private configuration.",
                false,
            )
        };
        let key = msg["key"].as_str().unwrap_or("");
        let identify = || self.grants.lock().ok().and_then(|g| g.identify(key));
        let Some(client) = identify() else {
            return denied();
        };
        let ticket = Uuid::new_v4().to_string();
        let (tx, rx) = mpsc::sync_channel(1);
        if let Ok(mut waiting) = self.waiting.lock() {
            waiting.insert(ticket.clone(), tx);
        } else {
            return unavailable();
        }
        let event = json!({"id":ticket,"profile":client.0,"connection":client.1,"method":method,"params":msg["params"]});
        let sent = self.requests.lock().is_ok_and(|c| c.send(event).is_ok());
        let response = if sent {
            rx.recv_timeout(TIMEOUT).ok()
        } else {
            None
        };
        if let Ok(mut waiting) = self.waiting.lock() {
            waiting.remove(&ticket);
        }
        if identify().as_ref() != Some(&client) {
            return denied();
        }
        let Some(value) = response else {
            return unavailable();
        };
        if !serde_json::to_vec(&value).is_ok_and(|b| b.len() <= MAX_RESPONSE) {
            return fault(
                method,
                "RESULT_TOO_LARGE",
                "Result exceeds the local transport limit.",
                "Use a smaller limit or a narrower selection.",
                false,
            );
        }
        value
    }
    fn serve(&self, mut socket: UnixStream) -> io::Result<()> {
        socket.set_read_timeout(Some(TIMEOUT))?;
        socket.set_write_timeout(Some(TIMEOUT))?;
        let Some(msg) = read_frame(&mut BufReader::new(&socket), MAX_REQUEST * 2)? else {
            return Ok(());
        };
        let response = self.route(msg);
        write_frame(&mut socket, &response)
    }
}

struct Listener {
    path: PathBuf,
    _lock: File,
    thread: Option<thread::JoinHandle<()>>,
    stop: Arc<std::sync::atomic::AtomicBool>,
}
impl Listener {
    fn start(home: &Path, shared: Arc<Shared>) -> io::Result<Self> {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        let path = address(home, true)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path.with_extension("lock"))?;
        lock.try_lock()
            .map_err(|_| io::Error::new(io::ErrorKind::AddrInUse, crate::language::text("Another window is serving MCP", "另一窗口正在提供 MCP 服务")))?;
        if path.exists() {
            fs::remove_file(&path)?;
        }
        let listener = UnixListener::bind(&path)?;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
        let stop = Arc::new(AtomicBool::new(false));
        let done = stop.clone();
        let thread = thread::Builder::new()
            .name("vc-mcp".into())
            .spawn(move || {
                let active = Arc::new(AtomicUsize::new(0));
                for connection in listener.incoming() {
                    if done.load(Ordering::Acquire) {
                        break;
                    }
                    let Ok(socket) = connection else { break };
                    if active.load(Ordering::Relaxed) >= 24 {
                        continue;
                    }
                    active.fetch_add(1, Ordering::Relaxed);
                    let count = active.clone();
                    let inner = shared.clone();
                    if thread::Builder::new()
                        .name("vc-mcp-call".into())
                        .spawn(move || {
                            let _ = inner.serve(socket);
                            count.fetch_sub(1, Ordering::Relaxed);
                        })
                        .is_err()
                    {
                        active.fetch_sub(1, Ordering::Relaxed);
                    }
                }
            })?;
        Ok(Self {
            path,
            _lock: lock,
            thread: Some(thread),
            stop,
        })
    }
}
impl Drop for Listener {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Release);
        if UnixStream::connect(&self.path).is_ok() {
            if let Some(t) = self.thread.take() {
                let _ = t.join();
            }
        }
        let _ = fs::remove_file(&self.path);
    }
}

pub(crate) struct Broker {
    home: PathBuf,
    shared: Arc<Shared>,
    listener: Option<Listener>,
}
impl Broker {
    pub(super) fn new(home: &Path, requests: Channel<Value>) -> Result<Self, String> {
        let grants = Grants::load(home)
            .map_err(|e| crate::tr_format!("Can’t read mcp-clients.json. MCP disabled · {e}", "无法读取 mcp-clients.json，MCP 已停用 · {e}"))?;
        Ok(Self {
            home: home.into(),
            shared: Arc::new(Shared {
                grants: Mutex::new(grants),
                requests: Mutex::new(requests),
                waiting: Mutex::default(),
            }),
            listener: None,
        })
    }
    pub(super) fn grants(&self) -> Result<Grants, String> {
        self.shared
            .grants
            .lock()
            .map(|g| g.clone())
            .map_err(|e| e.to_string())
    }
    fn listen(&mut self, grants: &Grants) -> Result<(), String> {
        if self.listener.is_none() && !grants.paused && !grants.profiles.is_empty() {
            self.listener = Some(
                Listener::start(&self.home, self.shared.clone())
                    .map_err(|e| crate::tr_format!("Can’t start local MCP · {e}", "无法启动本机 MCP · {e}"))?,
            );
        }
        Ok(())
    }
    pub(super) fn attach(&mut self, requests: Channel<Value>) -> Result<(), String> {
        *self.shared.requests.lock().map_err(|e| e.to_string())? = requests;
        self.listen(&self.grants()?)
    }
    pub(super) fn update(&mut self, grants: Grants) -> Result<(), String> {
        self.listen(&grants)?;
        let stop = grants.paused || grants.profiles.is_empty();
        {
            let mut saved = self.shared.grants.lock().map_err(|e| e.to_string())?;
            if let Err(e) = grants.save(&self.home) {
                if saved.paused || saved.profiles.is_empty() {
                    self.listener.take();
                }
                return Err(crate::tr_format!("Permissions unchanged. Check storage · {e}", "未更改权限，请检查存储空间 · {e}"));
            }
            *saved = grants;
        }
        if stop {
            self.listener.take();
        }
        Ok(())
    }
    pub(super) fn reply(&self, id: &str, value: Value) {
        if let Ok(mut waiting) = self.shared.waiting.lock() {
            if let Some(tx) = waiting.remove(id) {
                let _ = tx.send(value);
            }
        }
    }
    pub(super) fn settings(&self) -> Value {
        let grants = self.grants().unwrap_or_default();
        json!({"profiles":grants.profiles.iter().map(Profile::view).collect::<Vec<_>>(),
            "paused":grants.paused,"listening":self.listener.is_some(),"home":self.home,
            "command":std::env::current_exe().ok()})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grants_store_fingerprints_and_revoke_without_reusing_secrets() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let (p, key) = Profile::issue(
            "test".into(),
            "planner".into(),
            vec![Uuid::new_v4().to_string()],
            None,
            false,
        )
        .unwrap();
        let id = p.id.clone();
        assert!(p.view().get("digest").is_none());
        Grants {
            paused: false,
            profiles: vec![p],
        }
        .save(&dir)
        .unwrap();
        let path = dir.join("mcp-clients.json");
        assert_eq!(path.metadata().unwrap().mode() & 0o777, 0o600);
        assert!(!fs::read_to_string(path).unwrap().contains(&key));
        let mut grants = Grants::load(&dir).unwrap();
        assert_eq!(grants.identify(&key), Some((id, None)));
        assert_eq!(grants.identify("bogus"), None);
        grants.paused = true;
        assert_eq!(grants.identify(&key), None);
        grants.paused = false;
        grants.profiles.clear();
        assert_eq!(grants.identify(&key), None);
        fs::remove_dir_all(dir).unwrap();
    }
}
