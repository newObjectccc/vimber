import { tr } from './i18n.js';
import { channel, endpoint } from './wire.js';

// The relay counts all encrypted frames per sender (6 MiB and 160 frames
// per 10 s). Keep headroom for history, control messages and the next chunk.
// Only file transfers wait. A cancelled operation never queues data to send.
export function transferBudget(now = () => performance.now()) {
  const recent = [];
  let nextChunk = 0;
  const prune = at => {
    while (recent.length && recent[0].at + 10250 <= at) recent.shift();
  };
  return {
    record(bytes) {
      const at = now();
      prune(at);
      recent.push({ at, bytes });
      // Spread large transfers over the relay window so the progress bar
      // doesn't freeze for ten seconds after every burst. Small files stay fast.
      if (bytes >= 64 * 1024) nextChunk = at + Math.ceil(bytes * 540 / (256 * 1024));
    },
    delay(size, total) {
      const at = now();
      prune(at);
      if (total > 3 * 1024 * 1024 && at < nextChunk) return Math.min(500, nextChunk - at);
      const frame = Math.ceil(size / 3) * 4 + 1024;
      if (recent.length < 135 && recent.reduce((n, v) => n + v.bytes, frame) <= 5 * 1024 * 1024) return 0;
      return Math.min(500, recent[0].at + 10251 - at);
    },
  };
}

// No outbound queue: losing the connection must never replay a reply or decision.
export function link({ relay, room, hostKey, secret, local = false, onState, onMessage, onError, socket = url => new WebSocket(url) }) {
  const role = hostKey ? 'host' : 'phone', url = endpoint(relay, local);
  let ws, retry, timeout, active, stopped = false, failures = 0, status, alive, lastSeen;
  const state = name => { if (status !== name) { status = name; onState?.(name); } };
  const budget = transferBudget();
  async function waitForChunk(size, current, total) {
    while (current() && status === 'online') {
      const ms = budget.delay(size, total);
      if (!ms) return;
      await new Promise(resolve => setTimeout(resolve, ms));
    }
  }
  const send = frame => {
    if (ws?.readyState !== 1 || ws.bufferedAmount > 768 * 1024) throw Error(tr('Disconnected or busy'));
    ws.send(frame);
    if (secret && frame.byteLength) budget.record(frame.byteLength);
  };
  const post = payload => {
    if (status !== 'online' || stopped) throw Error(tr('Disconnected'));
    if (active) active.post(payload);
    else send(payload);
  };
  const reset = () => {
    active = undefined;
    clearTimeout(timeout);
    clearInterval(alive);
  };
  const leave = () => {
    clearTimeout(retry);
    reset();
    const old = ws;
    ws = undefined;
    old?.close();
  };
  const stop = () => { stopped = true; leave(); state('closed'); };
  const reconnect = () => {
    if (stopped) return;
    leave();
    state('offline');
    retry = setTimeout(open, Math.min(20000, 500 * 2 ** Math.min(failures++, 6)) + Math.random() * 400);
  };
  const arm = () => { clearTimeout(timeout); timeout = setTimeout(reconnect, 12000); };
  const connected = () => {
    clearTimeout(timeout);
    failures = 0;
    lastSeen = Date.now();
    if (secret) alive = setInterval(() => {
      if (Date.now() - lastSeen > 35000) return reconnect();
      if (role === 'phone') {
        try { post({ type: 'ping' }); } catch { reconnect(); }
      }
    }, 12000);
    state('online');
  };
  function message(value) {
    lastSeen = Date.now();
    if (value?.type === 'ping') post({ type: 'pong' });
    else if (value?.type !== 'pong') onMessage?.(value);
  }
  function open() {
    if (stopped) return;
    leave();
    state('connecting');
    let conn;
    try { conn = ws = socket(url); } catch { reconnect(); return; }
    arm();
    conn.binaryType = 'arraybuffer';
    conn.onopen = () => {
      if (conn === ws) send(JSON.stringify({ role, room, key: hostKey }));
    };
    conn.onmessage = e => {
      if (conn !== ws) return;
      try {
        if (e.data === 'joined') { clearTimeout(timeout); state('waiting'); }
        else if (e.data === 'left') { reset(); state('waiting'); }
        else if (e.data === 'peer') {
          if (status !== 'waiting') throw Error(tr('Connection changed'));
          if (!secret) return connected();
          arm();
          active = channel({ room, secret }, role, send, connected, message);
          active.start();
        } else if (e.data instanceof ArrayBuffer) {
          if (active) active.receive(new Uint8Array(e.data));
          else if (!secret && status === 'online') onMessage?.(new Uint8Array(e.data));
          else throw Error(tr('Unverified connection'));
        } else throw Error(tr('Invalid relay response'));
      } catch (err) {
        reconnect();
        onError?.(err);
      }
    };
    conn.onerror = () => { /* the close event carries a recoverable code */ };
    conn.onclose = e => {
      if (conn !== ws) return;
      if (e.code === 4003 || e.code === 4000) {
        leave();
        state('unauthorized');
        onError?.(Error(tr('Check the relay URL and access key on your Mac')));
      } else reconnect();
    };
  }
  queueMicrotask(open);
  return { post, stop, waitForChunk, reconnect: open, get status() { return status; } };
}
