import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

// Only the first frame is readable. Room IDs are random and never appear in
// URLs, HTTP logs or error messages. All subsequent data frames are binary.
const MAX_FRAME = 384 * 1024;
const KEY = /^[A-Za-z0-9_-]{43}$/;
export function createRelay({ hostKey, limit = 256, heartbeat = 25000 }) {
  if (!KEY.test(hostKey)) throw Error('A 32-byte base64url host key is required');
  const key = Buffer.from(hostKey);
  const authorized = candidate => typeof candidate === 'string' && KEY.test(candidate)
    && timingSafeEqual(key, Buffer.from(candidate));
  const rooms = new Map();
  const server = http.createServer({ requestTimeout: 10000, headersTimeout: 8000 }, (req, res) => {
    const ok = req.method === 'GET' && req.url === '/healthz';
    res.writeHead(ok ? 200 : 404, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' });
    res.end(ok ? 'ok\n' : '');
  });
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MAX_FRAME });
  server.maxConnections = limit + 32;
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/v1' || wss.clients.size >= limit) return socket.destroy();
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });
  const pulse = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else { ws.alive = false; ws.ping(); }
    }
  }, heartbeat);
  pulse.unref();

  function signal(socket, type) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(type);
  }

  wss.on('connection', ws => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    const timer = setTimeout(() => ws.terminate(), 8000);
    let room, role, peer, id;
    let budgetStart = Date.now(), frames = 0, bytes = 0;
    ws.on('message', (data, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (!room) {
        if (binary || data.length > 256) return ws.close(4000);
        let join;
        try { join = JSON.parse(data.toString()); } catch { return ws.close(4000); }
        if (!['host', 'phone'].includes(join?.role) || typeof join.room !== 'string' || !KEY.test(join.room)) return ws.close(4000);
        id = join.room;
        role = join.role;
        peer = role === 'host' ? 'phone' : 'host';
        if (role === 'host' && !authorized(join.key)) return ws.close(4003);
        const entry = rooms.get(id);
        if (!entry && role === 'phone') return ws.close(4004);
        if (entry?.[role]) return ws.close(4009);
        clearTimeout(timer);
        room = entry ?? {};
        rooms.set(id, room);
        room[role] = ws;
        signal(ws, 'joined');
        if (room[peer]) { signal(room.host, 'peer'); signal(room.phone, 'peer'); }
        return;
      }
      if (Date.now() - budgetStart > 10000) { frames = bytes = 0; budgetStart = Date.now(); }
      bytes += data.length;
      if (!binary || data.length < 41 || ++frames > 160 || bytes > 6 * 1024 * 1024) return ws.close(4008);
      const target = room[peer];
      if (target?.readyState !== WebSocket.OPEN) return; // no offline queue
      if (target.bufferedAmount > 2 * MAX_FRAME) return target.close(4008);
      target.send(data, { binary: true });
    });
    ws.on('close', () => {
      clearTimeout(timer);
      if (!room || room[role] !== ws) return;
      delete room[role];
      if (role === 'host') {
        rooms.delete(id);
        room.phone?.close(4004);
      } else signal(room.host, 'left');
    });
  });
  return {
    server,
    close() {
      clearInterval(pulse);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.closeAllConnections();
      return new Promise(resolve => server.close(resolve));
    },
  };
}
