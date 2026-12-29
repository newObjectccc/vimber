//! Public desktop client. All endpoints are pinned to Linear's MCP issuer.
//! The WebView only supplies a cancellable attempt ID and never sees a URL,
//! authorization code, verifier, token, or the JSON stored in the Keychain.
use super::{http_error, Http, ISSUER};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::{Duration, Instant},
};
use url::Url;
use uuid::Uuid;

fn msg_failed() -> &'static str {
    crate::language::text("Linear authorization failed. Reconnect.", "Linear 授权失败，请重新连接")
}
fn msg_cancelled() -> &'static str {
    crate::language::text("Linear authorization canceled", "已取消 Linear 授权")
}
type Attempts = HashMap<Uuid, Arc<AtomicBool>>;
static ATTEMPTS: LazyLock<Mutex<Attempts>> = LazyLock::new(Default::default);

pub fn cancel(job: &str) -> Result<(), String> {
    if let Some(flag) = ATTEMPTS
        .lock()
        .map_err(|_| msg_failed())?
        .get(&Uuid::parse_str(job).map_err(|_| msg_failed())?)
    {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

pub struct Attempt(Uuid, Arc<AtomicBool>);
impl Attempt {
    pub fn new(job: &str) -> Result<Self, String> {
        let id = Uuid::parse_str(job).map_err(|_| msg_failed())?;
        let flag = Arc::new(AtomicBool::new(false));
        let mut active = ATTEMPTS.lock().map_err(|_| msg_failed())?;
        if active.contains_key(&id) {
            return Err(crate::language::text("Waiting for authorization", "正在等待授权").into());
        }
        active.insert(id, flag.clone());
        Ok(Self(id, flag))
    }
    pub fn check(&self) -> Result<(), String> {
        if self.1.load(Ordering::Acquire) {
            Err(msg_cancelled().into())
        } else {
            Ok(())
        }
    }
}
impl Drop for Attempt {
    fn drop(&mut self) {
        if let Ok(mut active) = ATTEMPTS.lock() {
            active.remove(&self.0);
        }
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct Grant {
    client_id: String,
    pub access_token: String,
    pub(super) refresh_token: Option<String>,
    expires_at: Option<u64>,
}

impl Grant {
    pub fn expired(&self) -> bool {
        self.expires_at.is_some_and(|t| crate::poll::now_ms() + 60_000 >= t)
    }
    pub fn refresh(&mut self, http: &Http) -> Result<(), String> {
        let token = self.refresh_token.as_deref().ok_or(msg_failed())?;
        let fresh = exchange(
            http,
            &self.client_id,
            &[("grant_type", "refresh_token"), ("refresh_token", token)],
        )?;
        *self = Grant {
            refresh_token: fresh.refresh_token.or_else(|| self.refresh_token.take()),
            ..fresh
        };
        Ok(())
    }
}

fn field(value: &Value, key: &str) -> Result<String, String> {
    value[key]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() < 32768 && s.bytes().all(|b| b.is_ascii_graphic()))
        .map(str::to_owned)
        .ok_or_else(|| msg_failed().to_string())
}

fn checked(res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Result<Value, String> {
    let mut res = res.map_err(|_| crate::language::text("Can’t connect to Linear authorization. Check the network.", "无法连接 Linear 授权服务，请检查网络"))?;
    if !res.status().is_success() {
        return Err(http_error(res.status().as_u16(), msg_failed()));
    }
    res.body_mut()
        .with_config()
        .limit(128 * 1024)
        .read_json()
        .map_err(|_| msg_failed().into())
}

fn exchange(http: &Http, client_id: &str, fields: &[(&str, &str)]) -> Result<Grant, String> {
    let mut form = fields.to_vec();
    form.push(("client_id", client_id));
    form.push(("resource", http.resource()));
    let v = checked(http.agent.post(http.endpoint("token")).send_form(form))?;
    if v["scope"]
        .as_str()
        .is_some_and(|s| s.split_whitespace().any(|p| p != "read"))
        || v["token_type"]
            .as_str()
            .is_some_and(|s| !s.eq_ignore_ascii_case("bearer"))
    {
        return Err(crate::language::text("Linear didn’t grant the requested read access. Reconnect.", "Linear 未授予预期的只读权限，请重新连接").into());
    }
    Ok(Grant {
        client_id: client_id.into(),
        access_token: field(&v, "access_token")?,
        refresh_token: field(&v, "refresh_token").ok(),
        expires_at: v["expires_in"]
            .as_u64()
            .map(|n| crate::poll::now_ms().saturating_add(n.saturating_mul(1000))),
    })
}

fn random() -> String {
    let mut bytes = [0u8; 32];
    bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    bytes[16..].copy_from_slice(Uuid::new_v4().as_bytes());
    URL_SAFE_NO_PAD.encode(bytes)
}

fn callback(request: &str, state: &str) -> Option<Result<String, String>> {
    let path = request.strip_prefix("GET /callback?")?.split_once(' ')?.0;
    let mut params = HashMap::new();
    for (key, value) in url::form_urlencoded::parse(path.as_bytes()) {
        if params.insert(key, value).is_some() {
            return None;
        }
    }
    if params.get("state")? != state || params.get("iss").is_some_and(|s| s != ISSUER) {
        return None;
    }
    if params.contains_key("error") {
        return Some(Err(crate::language::text("Linear read access not granted. Press Enter to reconnect.", "未获得 Linear 只读授权，可再次按 Enter 连接").into()));
    }
    let code = params.get("code")?;
    if code.is_empty() || code.len() > 8192 {
        return None;
    }
    Some(Ok(code.to_string()))
}

fn request_line(stream: &TcpStream) -> std::io::Result<String> {
    // On Darwin accept() inherits the listener's nonblocking flag. Only the
    // listener should poll. Give fragmented browser requests a bounded read.
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_millis(600)))?;
    stream.set_write_timeout(Some(Duration::from_millis(600)))?;
    let mut first = String::new();
    let mut reader = BufReader::new(stream.take(24 * 1024));
    reader.read_line(&mut first)?;
    if !first.ends_with('\n') {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    Ok(first)
}

fn receive(listener: TcpListener, state: &str, job: &Attempt) -> Result<String, String> {
    let start = Instant::now();
    listener.set_nonblocking(true).map_err(|_| msg_failed())?;
    while start.elapsed() < Duration::from_secs(180) {
        job.check()?;
        let (mut stream, _) = match listener.accept() {
            Ok(s) => s,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            Err(_) => return Err(msg_failed().into()),
        };
        let Ok(first) = request_line(&stream) else { continue };
        let result = callback(&first, state);
        let (status, message) = match result {
            Some(Ok(_)) => ("200 OK", crate::language::text("Received the Linear authorization response. Return to Vimber to check sync results.", "已收到 Linear 的授权回复。请回到 Vimber 查看同步结果。")),
            Some(Err(_)) => ("200 OK", crate::language::text("Authorization not granted. Return to Vimber and try again.", "未获授权。请回到 Vimber 重试。")),
            None => ("400 Bad Request", crate::language::text("Invalid authorization response.", "无效的授权回复。")),
        };
        let body = format!("<!doctype html><meta charset=utf-8><title>Vimber</title><h2>Vimber</h2><p>{message}</p>");
        let _=write!(stream,"HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: default-src 'none'\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
        if let Some(code) = result {
            return code;
        }
    }
    Err(crate::language::text("Linear authorization timed out. Press Enter to retry.", "Linear 授权已超时，请按 Enter 重试").into())
}

pub(super) fn authorize(
    http: &Http,
    job: &Attempt,
    open: impl FnOnce(&str) -> Result<(), String>,
) -> Result<Grant, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| crate::language::text("Can’t receive authorization on this Mac. Reconnect.", "无法在本机接收授权，请重新连接"))?;
    let redirect = format!("http://{}/callback", listener.local_addr().map_err(|_| msg_failed())?);
    let registration=checked(http.agent.post(http.endpoint("register")).send_json(json!({
        "client_name":"Vimber Work Station","redirect_uris":[redirect],"grant_types":["authorization_code","refresh_token"],
        "response_types":["code"],"token_endpoint_auth_method":"none","scope":"read"
    })))?;
    let client = field(&registration, "client_id")?;
    let state = random();
    let verifier = random();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse(&http.endpoint("authorize")).map_err(|_| msg_failed())?;
    url.query_pairs_mut().extend_pairs([
        ("response_type", "code"),
        ("client_id", &client),
        ("redirect_uri", &redirect),
        ("scope", "read"),
        ("resource", http.resource()),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    job.check()?;
    open(url.as_str())?;
    let code = receive(listener, &state, job)?;
    job.check()?;
    exchange(
        http,
        &client,
        &[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", &redirect),
            ("code_verifier", &verifier),
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_loopback_request_survives_a_nonblocking_listener() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        client.write_all(b"GET /callback?code=ok").unwrap();
        let (stream, _) = listener.accept().unwrap();
        // Explicitly model Darwin's inherited flag on every test platform.
        stream.set_nonblocking(true).unwrap();
        let rest = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(35));
            client.write_all(b"&state=one HTTP/1.1\r\n\r\n").unwrap();
        });
        let first = request_line(&stream);
        rest.join().unwrap();
        assert_eq!(callback(&first.unwrap(), "one").unwrap().unwrap(), "ok");
    }

    #[test]
    fn only_the_expected_loopback_callback_can_finish_this_attempt() {
        let ok = "GET /callback?code=abc%2Bdef&state=one HTTP/1.1";
        assert_eq!(callback(ok, "one").unwrap().unwrap(), "abc+def");
        for other in [
            "GET /?state=one&code=a HTTP/1.1",
            "GET /callback?state=one&code=a&code=b HTTP/1.1",
            "GET /callback?state=one&iss=https%3A%2F%2Fexample.org&code=a HTTP/1.1",
            "GET /callback?state=two&code=a HTTP/1.1",
        ] {
            assert!(callback(other, "one").is_none());
        }
        assert!(callback("GET /callback?state=one&error=denied HTTP/1.1", "one")
            .unwrap()
            .is_err());
    }
}
