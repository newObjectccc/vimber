import { tr } from './i18n.js';
import nacl from 'tweetnacl';

const encode = new TextEncoder(), decode = new TextDecoder('utf-8', { fatal: true });
const bytes = value => encode.encode(JSON.stringify(value));
const parse = data => JSON.parse(decode.decode(data));
const random = size => nacl.randomBytes(size);
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((len, p) => len + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
};
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const token = s => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s) && b64(un64(s)) === s;
export const newId = () => b64(random(32));
export const validHostKey = token;
// A canvas card may later point to a different underlying CLI conversation.
// Preserve the identity across restarts without exposing its provider session ID.
export const conversationTag = card => b64(nacl.hash(bytes([card.id, card.agent, card.sid])).subarray(0, 18));
// A label for matching drafts, never an authorization. Only the Mac maps
// this device's offered IDs back to its open, authorized project paths.
export const projectTag = (room, path) => b64(nacl.hash(bytes(['project', room, path])).subarray(0, 18));
export const PAIR_TTL = 2 * 60 * 1000;
const MAX_PACKET = 384 * 1024;
export function endpoint(input, local = false) {
  const url = new URL(input);
  const test = local && url.protocol === 'ws:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!test && url.protocol !== 'wss:') || url.username || url.password || url.search || url.hash ||
      !['/', '/v1'].includes(url.pathname)) throw Error(tr('Use wss://example.com/v1 for the relay URL'));
  return url.origin + '/v1';
}

export function invitation(relay, local = false) {
  const keys = nacl.box.keyPair();
  const offer = { v: 1, relay: endpoint(relay, local), room: newId(), challenge: newId(),
    key: b64(keys.publicKey), until: Date.now() + PAIR_TTL };
  return { offer, keys, text: 'vc1:' + b64(bytes(offer)) };
}

export function readInvitation(text, local = false) {
  let offer;
  try {
    if (text.length > 2048 || !/^vc1:[\w-]+$/.test(text)) throw Error();
    offer = parse(un64(text.slice(4)));
    if (offer.v !== 1 || !token(offer.room) || !token(offer.challenge) || !token(offer.key)
      || !Number.isSafeInteger(offer.until) || offer.relay !== endpoint(offer.relay, local)) throw Error();
  } catch { throw Error(tr('Scan the pairing code shown in Vimber on your Mac')); }
  if (offer.until < Date.now() || offer.until > Date.now() + PAIR_TTL + 30000) throw Error(tr('Pairing code expired or device clocks differ. Generate another code on your Mac.'));
  return offer;
}

function box(body, publicKey, secretKey) {
  const nonce = random(nacl.box.nonceLength);
  return join(nonce, nacl.box(bytes(body), nonce, publicKey, secretKey));
}
function unbox(packet, publicKey, secretKey) {
  const plaintext = nacl.box.open(packet.subarray(24), packet.subarray(0, 24), publicKey, secretKey);
  if (!plaintext) throw Error(tr('Pairing verification failed'));
  return parse(plaintext);
}
function checkClock(offer) {
  if (Date.now() >= offer.until) throw Error(tr('Pairing code expired. Scan again.'));
}
export function mobileRequest(offer, device) {
  const keys = nacl.box.keyPair();
  const code = String(new DataView(random(4).buffer).getUint32(0) % 1000000).padStart(6, '0');
  const hello = { name: device, code, challenge: offer.challenge, room: offer.room };
  const request = () => {
    checkClock(offer);
    return join(keys.publicKey, box(hello, un64(offer.key), keys.secretKey));
  };
  function receive(packet) {
    checkClock(offer);
    const result = unbox(packet, un64(offer.key), keys.secretKey);
    if (result.code !== code || result.challenge !== offer.challenge) throw Error(tr('Pairing verification failed'));
    if (result.denied) throw Error(tr('Your Mac canceled pairing'));
    if (!token(result.room) || !token(result.secret)) throw Error(tr('Incomplete pairing information'));
    return { room: result.room, secret: result.secret, relay: offer.relay };
  }
  return { request, code, receive };
}

export function desktopRequest({ offer, keys }, packet) {
  checkClock(offer);
  if (packet.length > 1024 || packet.length < 73) throw Error(tr('Invalid request'));
  const publicKey = packet.slice(0, 32);
  const req = unbox(packet.subarray(32), publicKey, keys.secretKey);
  if (req.challenge !== offer.challenge || req.room !== offer.room || !/^\d{6}$/.test(req.code)
    || typeof req.code !== 'string' || !['iPhone', 'iPad', 'Android 手机', 'Android 平板', '测试设备'].includes(req.name))
    throw Error(tr('Invalid pairing information'));
  let completed = false;
  return {
    code: req.code, name: req.name,
    answer(device) {
      checkClock(offer);
      if (completed) throw Error(tr('Already processed'));
      completed = true;
      const answer = device ? { room: device.room, secret: device.secret } : { denied: true };
      return box({ ...answer, challenge: offer.challenge, code: req.code }, publicKey, keys.secretKey);
    },
  };
}

// Fresh challenges from both endpoints bind each record to a single connection.
// An old channel can never deliver a previously valid message to a new one.
export function channel(device, role, send, ready, receive) {
  const key = un64(device.secret);
  const self = newId(), host = role === 'host';
  let other, sent = 0, received = 0, active = false;
  function write(type, body) {
    const nonce = random(nacl.secretbox.nonceLength);
    const plain = bytes({ type, room: device.room, role, self, other, seq: sent + 1, body });
    if (plain.length + 40 > MAX_PACKET) throw Error(tr('Sync payload too large'));
    send(join(nonce, nacl.secretbox(plain, nonce, key)));
    sent++;
  }
  return {
    start() { if (host) write('challenge'); },
    post(body) {
      if (!active) throw Error(tr('Disconnected'));
      write('data', body);
    },
    receive(packet) {
      if (packet.length > MAX_PACKET) throw Error(tr('Sync payload too large'));
      const data = nacl.secretbox.open(packet.subarray(24), packet.subarray(0, 24), key);
      if (!data) throw Error(tr('Connection verification failed'));
      const msg = parse(data);
      if (!token(msg.self) || msg.room !== device.room || msg.role !== (host ? 'phone' : 'host')
        || (other && msg.self !== other) || msg.seq !== received + 1) throw Error(tr('Connection changed'));
      if (!host && !other && msg.type === 'challenge' && msg.other === undefined) {
        received++; other = msg.self; write('reply'); return;
      }
      if (msg.other !== self) throw Error(tr('Connection expired'));
      received++;
      if (!active && (host ? msg.type === 'reply' : other && msg.type === 'ready')) {
        other = msg.self;
        if (host) write('ready');
        active = true;
        ready();
      } else if (active && msg.type === 'data') receive(msg.body);
      else throw Error(tr('Unexpected connection state'));
    },
  };
}
