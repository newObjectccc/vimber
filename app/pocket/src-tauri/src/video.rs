//! A private URL for the media element. A cache miss requests one aligned
//! block through Pocket's existing paired channel. Never listen on a port,
//! serve paths, or accumulate a video-sized buffer on the phone.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::collections::VecDeque;
use std::ops::Range;
use std::sync::Mutex;
use tauri::{
    http::{Method, Request, Response},
    ipc::Channel,
    Manager, State, UriSchemeContext, UriSchemeResponder,
};

const CHUNK: u64 = 192 * 1024;
const BLOCKS: usize = 12;
const UNAVAILABLE: &str = "Video unavailable.";

type Reply = Box<dyn FnOnce(Response<Vec<u8>>) + Send>;
type Pending = (Range<u64>, Reply);

struct Stream {
    op: String,
    mime: String,
    size: u64,
    request: Channel<u64>,
    cache: VecDeque<(u64, Vec<u8>)>,
    pending: Vec<Pending>,
}

#[derive(Default)]
pub struct Player(Mutex<Option<Stream>>);

fn error(status: u16) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Cache-Control", "no-store")
        .body(vec![])
        .unwrap()
}

fn range(value: &str, size: u64) -> Option<Range<u64>> {
    let (left, right) = value.strip_prefix("bytes=")?.split_once('-')?;
    let number = |s: &str| -> Option<u64> {
        if !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        s.parse().ok()
    };
    let start = if left.is_empty() {
        size.saturating_sub(number(right)?)
    } else {
        number(left)?
    };
    let end = if right.is_empty() || left.is_empty() {
        size
    } else {
        number(right)?.saturating_add(1).min(size)
    };
    (start < end).then_some(start..end)
}

fn block(start: u64) -> u64 {
    start - start % CHUNK
}

impl Stream {
    fn serve(&mut self, req: &Request<Vec<u8>>, reply: Reply) {
        if req.uri().path().strip_prefix('/') != Some(self.op.as_str())
            || req.uri().query().is_some()
        {
            return reply(error(404));
        }
        if *req.method() == Method::HEAD {
            return reply(
                self.headers()
                    .header("Content-Length", self.size)
                    .body(vec![])
                    .unwrap(),
            );
        }
        if *req.method() != Method::GET {
            return reply(error(405));
        }
        let wanted = match req.headers().get("Range") {
            None => 0..self.size,
            Some(h) => match h.to_str().ok().and_then(|s| range(s, self.size)) {
                Some(span) => span,
                None => {
                    return reply(
                        self.headers()
                            .status(416)
                            .header("Content-Range", format!("bytes */{}", self.size))
                            .body(vec![])
                            .unwrap(),
                    )
                }
            },
        };
        let offset = block(wanted.start);
        if let Some((_, bytes)) = self.cache.iter().find(|(at, _)| *at == offset) {
            return reply(self.slice(wanted, bytes));
        }
        if self.pending.len() >= 12 {
            return reply(error(503));
        }
        if !self.pending.iter().any(|(r, _)| block(r.start) == offset)
            && self.request.send(offset).is_err()
        {
            return reply(error(503));
        }
        self.pending.push((wanted, reply));
    }

    fn headers(&self) -> tauri::http::response::Builder {
        Response::builder()
            .header("Content-Type", &self.mime)
            .header("Accept-Ranges", "bytes")
            .header("X-Content-Type-Options", "nosniff")
            .header("Cache-Control", "no-store")
    }

    fn slice(&self, wanted: Range<u64>, data: &[u8]) -> Response<Vec<u8>> {
        let offset = block(wanted.start);
        let end = wanted.end.min(offset + data.len() as u64);
        let bytes = &data[(wanted.start - offset) as usize..(end - offset) as usize];
        self.headers()
            .status(206)
            .header("Content-Length", bytes.len())
            .header(
                "Content-Range",
                format!("bytes {}-{}/{}", wanted.start, end - 1, self.size),
            )
            .body(bytes.to_vec())
            .unwrap()
    }

    fn receive(&mut self, offset: u64, data: &str) -> Result<(), &'static str> {
        if offset >= self.size
            || block(offset) != offset
            || data.len() > CHUNK as usize / 3 * 4
            || (offset != 0 && !self.pending.iter().any(|(r, _)| block(r.start) == offset))
        {
            return Err(UNAVAILABLE);
        }
        let bytes = STANDARD.decode(data).map_err(|_| UNAVAILABLE)?;
        if bytes.len() as u64 != (self.size - offset).min(CHUNK) {
            return Err(UNAVAILABLE);
        }
        for (wanted, reply) in std::mem::take(&mut self.pending) {
            if block(wanted.start) == offset {
                reply(self.slice(wanted, &bytes));
            } else {
                self.pending.push((wanted, reply));
            }
        }
        if self.cache.len() == BLOCKS {
            self.cache.pop_front();
        }
        self.cache.push_back((offset, bytes));
        Ok(())
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        for (_, reply) in self.pending.drain(..) {
            reply(error(410));
        }
    }
}

pub fn serve<R: tauri::Runtime>(
    ctx: UriSchemeContext<'_, R>,
    req: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let player = ctx.app_handle().state::<Player>();
    let Ok(mut active) = player.0.lock() else {
        return responder.respond(error(503));
    };
    let Some(stream) = active.as_mut().filter(|_| ctx.webview_label() == "main") else {
        return responder.respond(error(404));
    };
    stream.serve(&req, Box::new(move |value| responder.respond(value)));
}

#[tauri::command]
pub fn begin_video(
    player: State<'_, Player>,
    op: String,
    mime: String,
    size: u64,
    data: String,
    request: Channel<u64>,
) -> Result<(), &'static str> {
    if op.len() != 43
        || !op
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        || !matches!(
            mime.as_str(),
            "video/mp4" | "video/webm" | "video/quicktime"
        )
        || !(16..=9_007_199_254_740_991).contains(&size)
    {
        return Err(UNAVAILABLE);
    }
    let mut stream = Stream {
        op,
        mime,
        size,
        request,
        cache: VecDeque::new(),
        pending: Vec::new(),
    };
    stream.receive(0, &data)?;
    *player.0.lock().map_err(|_| UNAVAILABLE)? = Some(stream);
    Ok(())
}

#[tauri::command]
pub fn write_video(
    player: State<'_, Player>,
    op: String,
    offset: u64,
    data: String,
) -> Result<(), &'static str> {
    player
        .0
        .lock()
        .map_err(|_| UNAVAILABLE)?
        .as_mut()
        .filter(|s| s.op == op)
        .ok_or(UNAVAILABLE)?
        .receive(offset, &data)
}

#[tauri::command]
pub fn close_video(player: State<'_, Player>, op: String) {
    if let Ok(mut slot) = player.0.lock() {
        if slot.as_ref().is_some_and(|s| s.op == op) {
            slot.take();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};

    fn get(stream: &mut Stream, path: &str, wanted: &str) -> Receiver<Response<Vec<u8>>> {
        let req = Request::get(path)
            .header("Range", wanted)
            .body(Vec::new())
            .unwrap();
        let (tx, rx) = channel();
        stream.serve(&req, Box::new(move |r| tx.send(r).unwrap()));
        rx
    }

    #[test]
    fn ranges_include_tail_probes_and_exclude_invalid_or_multiple_ranges() {
        assert_eq!(range("bytes=0-1", 12), Some(0..2));
        assert_eq!(range("bytes=10-", 12), Some(10..12));
        assert_eq!(range("bytes=4-500", 12), Some(4..12));
        assert_eq!(range("bytes=-4", 12), Some(8..12));
        assert_eq!(range("bytes=-24", 12), Some(0..12));
        for invalid in [
            "bytes=-0",
            "bytes=10-5",
            "bytes=-",
            "bytes=12-",
            "bytes=1-2,3-4",
            "bits=1-3",
            "bytes=+1-3",
        ] {
            assert!(range(invalid, 12).is_none(), "{invalid}");
        }
    }

    #[test]
    fn cache_hits_serve_only_requested_bytes_misses_coalesce_and_close_cancels() {
        let (tx, requests) = channel();
        let mut stream = Stream {
            op: "live".into(),
            mime: "video/mp4".into(),
            size: CHUNK * 3 + 8,
            request: Channel::new(move |r| {
                tx.send(r).unwrap();
                Ok(())
            }),
            cache: VecDeque::new(),
            pending: vec![],
        };
        stream
            .receive(0, &STANDARD.encode(vec![1; CHUNK as usize]))
            .unwrap();
        let head = get(&mut stream, "/live", "bytes=0-1").try_recv().unwrap();
        assert_eq!(head.status(), 206);
        assert_eq!(
            head.headers()["Content-Range"],
            format!("bytes 0-1/{}", stream.size)
        );
        assert_eq!(head.body(), &[1, 1]);
        assert_eq!(
            get(&mut stream, "/expired", "bytes=0-")
                .try_recv()
                .unwrap()
                .status(),
            404
        );
        assert_eq!(
            get(&mut stream, "/live", "bytes=-0")
                .try_recv()
                .unwrap()
                .status(),
            416
        );
        let a = get(&mut stream, "/live", "bytes=-5");
        let b = get(&mut stream, "/live", "bytes=-2");
        assert_eq!(requests.try_iter().count(), 1);
        assert!(a.try_recv().is_err() && b.try_recv().is_err());
        assert!(stream.receive(CHUNK + 1, "AA==").is_err());
        assert!(stream.receive(3 * CHUNK, "AA==").is_err());
        stream
            .receive(3 * CHUNK, &STANDARD.encode(b"01234567"))
            .unwrap();
        assert_eq!(a.try_recv().unwrap().body(), b"34567");
        assert_eq!(b.try_recv().unwrap().body(), b"67");
        let pending = get(&mut stream, "/live", "bytes=200000-");
        drop(stream);
        assert_eq!(pending.try_recv().unwrap().status(), 410);
    }
}
