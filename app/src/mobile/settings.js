import { tr } from './i18n.js';
import { endpoint, validHostKey } from './wire.js';

export const emptySettings = () => ({ v: 1, name: tr('My Mac'), relay: '', hostKey: '', devices: [] });

// Only the Mac can grant a directory. Existing devices have no such grant.
export const validProjectRoot = p => typeof p === 'string' && p.startsWith('/') &&
  p.slice(1).split('/').every(part => part && part !== '.' && part !== '..' && !/[\x00-\x1f\x7f]/.test(part));

export const validMediaRoot = p => validProjectRoot(p) && !p.split('/').some(s => s.startsWith('.'));

export const sameMediaRoots = (a, b) => a === b || !!(a && b && a.length === b.length && a.every((v, i) => v === b[i]));

export const validHtmlPort = n => Number.isInteger(n) && n >= 1024 && n <= 65535;

// An older pairing granted only reply and/or approval. Upgrading either
// endpoint must never silently grant file writes, launches or deletion.
export function access(device) {
  const reply = device.reply === true;
  const manage = reply && device.manage === true;
  return { reply, interrupt: reply && device.interrupt === true, approve: device.approve === true, manage, upload: reply && device.upload === true,
    download: device.download === true, images: device.images === true, videos: device.videos === true, html: device.html === true,
    ...(device.html === true && validHtmlPort(device.htmlPort) ? { htmlPort: device.htmlPort } : {}),
    erase: manage && device.erase === true };
}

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
          (d.projectRoot !== undefined && !validProjectRoot(d.projectRoot)) ||
          typeof d.name !== 'string' || !d.name || d.name.length > 32 ||
          !Number.isSafeInteger(d.at) || typeof d.reply !== 'boolean' || typeof d.approve !== 'boolean' ||
          ['manage', 'upload', 'download', 'images', 'videos', 'html', 'erase', 'interrupt'].some(k => d[k] !== undefined && typeof d[k] !== 'boolean') ||
          (d.mediaRoots !== undefined && (!(d.images || d.videos) || !Array.isArray(d.mediaRoots) ||
            !d.mediaRoots.length || !d.mediaRoots.every(validMediaRoot))) ||
          (d.htmlPort !== undefined && (!d.html || !validHtmlPort(d.htmlPort))) ||
          !validHostKey(d.room) || !validHostKey(d.secret) || rooms.has(d.room)) throw Error();
      rooms.add(d.room);
    }
    return config;
  } catch {
    throw Error(tr('Can’t read pairing records. Mobile access is paused. Check Mac Keychain.'));
  }
}
