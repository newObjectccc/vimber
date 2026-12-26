import { endpoint, validHostKey } from './wire.js';

export const emptySettings = () => ({ v: 1, name: '我的 Mac', relay: '', hostKey: '', devices: [] });

// Treat incomplete or malformed Keychain data as unavailable. Never turn an
// unexpected stored value (for example the string "false") into a grant.
export function readSettings(raw, local = false) {
  if (raw == null) return emptySettings();
  try {
    const config = JSON.parse(raw);
    const { v, name, relay, hostKey, devices } = config;
    if (v !== 1 || typeof name !== 'string' || !name.trim() || name.length > 32 ||
        endpoint(relay, local) !== relay || !validHostKey(hostKey) ||
        !Array.isArray(devices) || devices.length > 12) throw Error();
    const rooms = new Set();
    for (const d of devices) {
      if (typeof d.scope !== 'string' || !d.scope.startsWith('/') ||
          typeof d.name !== 'string' || !d.name || d.name.length > 32 ||
          !Number.isSafeInteger(d.at) || typeof d.reply !== 'boolean' || typeof d.approve !== 'boolean' ||
          !validHostKey(d.room) || !validHostKey(d.secret) || rooms.has(d.room)) throw Error();
      rooms.add(d.room);
    }
    return config;
  } catch {
    throw Error('配对记录无法读取，已暂停移动端访问。请检查 Mac 钥匙串。');
  }
}
