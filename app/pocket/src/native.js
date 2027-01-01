import { tr, language } from './i18n.js';
import { Channel, convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { onBackButtonPress } from '@tauri-apps/api/app';
import { webURL } from './markdown.js';
import { scan, cancel, Format, checkPermissions, requestPermissions, openAppSettings } from '@tauri-apps/plugin-barcode-scanner';

export const native = isTauri();
// Serialize rapid cancel/retry transitions so an earlier call cannot keep
// the screen on after the final transfer ends. No background wake lock.
let idle = Promise.resolve();
export function transferActive(active) {
  if (native) idle = idle.then(() => invoke('transfer_active', { active })).catch(() => {});
}

export const videoPlayer = __TEST_RELAY__ && !native ? browserVideo() : {
  async begin(op, { size, mime, data }, request) {
    const ranges = new Channel();
    ranges.onmessage = request;
    await invoke('begin_video', { op, size, mime, data, request: ranges });
    return convertFileSrc(op, 'vimbervideo');
  },
  write: (op, offset, data) => invoke('write_video', { op, offset, data }),
  close: op => invoke('close_video', { op }),
};

// Only used by the browser test harness. Real devices have the range
// protocol above and never need a full-file Blob or this fixture size cap.
function browserVideo() {
  const videos = new Map();
  async function write(op, offset, data) {
    const stream = videos.get(op);
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    stream.chunks.push(bytes);
    if (offset + bytes.length < stream.size) return stream.request(offset + bytes.length);
    stream.url = URL.createObjectURL(new Blob(stream.chunks, { type: stream.mime }));
    stream.chunks = [];
    return stream.url;
  }
  return {
    async begin(op, { size, mime, data }, request) {
      if (size > 32 * 1024 * 1024) throw Error();
      videos.set(op, { size, mime, request, chunks: [] });
      return write(op, 0, data);
    },
    write,
    async close(op) {
      const url = videos.get(op)?.url;
      if (url) URL.revokeObjectURL(url);
      videos.delete(op);
    },
  };
}

export const apkStorage = __TEST_RELAY__ && !native ? browserStorage() : {
  begin: (op, { name, size }) => invoke('begin_apk', { op, name, size }),
  write: (op, offset, data, sha256) => invoke('write_apk', { op, offset, data, sha256 }),
  save: op => invoke('save_apk', { op }),
  discard: op => invoke('discard_apk', { op }),
};

// Only the loopback browser test has no native filesystem or document picker.
// Production builds stream to the app cache and never assemble a Blob.
function browserStorage() {
  const files = new Map();
  return {
    async begin(op, file) { files.set(op, { file, chunks: [], offset: 0 }); },
    async write(op, offset, data, sha256) {
      const entry = files.get(op);
      if (entry.offset !== offset) throw Error();
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      entry.chunks.push(bytes);
      entry.offset += bytes.length;
      if (!sha256) return;
      const blob = new Blob(entry.chunks, { type: 'application/vnd.android.package-archive' });
      const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      const sum = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
      if (blob.size !== entry.file.size || sum !== sha256) throw Error();
      entry.blob = blob;
    },
    async save(op) {
      const { blob, file } = files.get(op);
      const a = document.createElement('a');
      a.download = file.name;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return true;
    },
    async discard(op) { files.delete(op); },
  };
}

export async function openWebPage(value) {
  const url = webURL(value);
  if (!url || !native) return false;
  try {
    await invoke('open_web_page', { url, language });
    return true;
  } catch { return false; }
}
// Keep the v1 device identifiers for compatibility with existing Macs.
const android = /Android/i.test(navigator.userAgent);
export const deviceName = !native ? '测试设备' : android
  ? (Math.min(screen.width, screen.height) >= 600 ? 'Android 平板' : 'Android 手机')
  : /iPad|Macintosh/.test(navigator.userAgent) ? 'iPad' : 'iPhone';

let testKey;
export const vault = {
  load: async () => native ? invoke('load_pairing') : testKey,
  async save(value) {
    if (native) return invoke('save_pairing', { value });
    if (!__TEST_RELAY__) throw Error(tr('Use the mobile app'));
    testKey = value;
  },
};

export function backListener(handler) {
  if (!native || !android) return;
  const registration = onBackButtonPress(handler);
  return () => { registration.then(listener => listener.unregister()).catch(() => {}); };
}

export async function cameraAllowed() {
  if (!native) return false;
  let state = await checkPermissions();
  if (state === 'prompt' || state === 'prompt-with-rationale') state = await requestPermissions();
  return state === 'granted';
}
export const settings = () => openAppSettings();
export const stopScan = () => cancel().catch(() => {});
export const scanCode = () => scan({ windowed: true, formats: [Format.QRCode] }).then(r => r.content);
