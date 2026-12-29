import { tr, language } from '../../i18n.js';
// Lazy-loaded only when a user opens an enabled panel. The outer deadline
// covers WASM startup and native operations that may not hit a VM interrupt.
import Worker from './worker.js?worker&inline';
import { record, required } from '../contract.js';
import { BUNDLE_BYTES, byteLength, DATA_BYTES } from './manifest.js';

export function sandbox() {
  const worker = new Worker();
  let pending, closed = false;
  const stop = () => {
    closed = true;
    worker.terminate();
    if (pending) finish(Error(tr('Plugin closed')));
  };
  function finish(error, result) {
    const current = pending;
    if (!current) return;
    pending = null;
    clearTimeout(current.timer);
    if (error) { stop(); current.reject(error); }
    else current.resolve(result);
  }
  worker.onerror = e => {
    e.preventDefault();
    finish(Error(tr('Can’t start the plugin runtime. Reload it.')));
  };
  worker.onmessage = ({ data }) => finish(data.error ? Error(data.error) : null, data);
  function request(payload, timeout) {
    return new Promise((resolve, reject) => {
      if (closed || pending) return reject(Error(tr('Plugin closed or still processing an event')));
      const timer = setTimeout(() => finish(Error(tr('Plugin response timed out and was stopped'))), timeout);
      pending = { timer, resolve, reject };
      worker.postMessage({ ...payload, language });
    });
  }
  return {
    start(code, compileOnly = false) { return request({ code, compileOnly }, 6000); },
    source(code) { return request({code,source:true}, 6000); },
    async step(event) {
      const input = JSON.stringify(event);
      required(byteLength(input) <= 9 * 1024 * 1024, tr('Page input too large. Previous result kept.'));
      const { output } = await request({input}, 5000);
      required(typeof output === 'string' && byteLength(output) <= 8 * 1024 * 1024, tr('Source result too large'));
      const value = JSON.parse(output);
      required(record(value), tr('Invalid source result'));
      return value;
    },
    async send(ctx) {
      const { output } = await request({ input: JSON.stringify(ctx) }, 1200);
      required(typeof output === 'string' && byteLength(output) <= BUNDLE_BYTES, tr('Plugin result too large'));
      const result = JSON.parse(output);
      required(record(result) && Array.isArray(result.ui), tr('Plugin must return an array of UI elements'));
      if (!ctx.permissions.includes('storage')) delete result.storage;
      else required(record(result.storage) && byteLength(JSON.stringify(result.storage)) <= DATA_BYTES, tr('Preferences must be a JSON object up to 64 KB'));
      return result;
    },
    stop,
  };
}
