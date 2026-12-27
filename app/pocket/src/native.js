import { invoke, isTauri } from '@tauri-apps/api/core';
import { onBackButtonPress } from '@tauri-apps/api/app';
import { webURL } from './markdown.js';
import { scan, cancel, Format, checkPermissions, requestPermissions, openAppSettings } from '@tauri-apps/plugin-barcode-scanner';

export const native = isTauri();
export async function openWebPage(value) {
  const url = webURL(value);
  if (!url || !native) return false;
  try {
    await invoke('open_web_page', { url });
    return true;
  } catch { return false; }
}
const android = /Android/i.test(navigator.userAgent);
export const deviceName = !native ? '测试设备' : android
  ? (Math.min(screen.width, screen.height) >= 600 ? 'Android 平板' : 'Android 手机')
  : /iPad|Macintosh/.test(navigator.userAgent) ? 'iPad' : 'iPhone';

let testKey;
export const vault = {
  load: async () => native ? invoke('load_pairing') : testKey,
  async save(value) {
    if (native) return invoke('save_pairing', { value });
    if (!__TEST_RELAY__) throw Error('需要使用手机 App');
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
