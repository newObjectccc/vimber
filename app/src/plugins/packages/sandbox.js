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
    if (pending) finish(Error('插件已关闭'));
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
    finish(Error('无法启动插件运行环境，请重新加载'));
  };
  worker.onmessage = ({ data }) => finish(data.error ? Error(data.error) : null, data);
  function request(payload, timeout) {
    return new Promise((resolve, reject) => {
      if (closed || pending) return reject(Error('插件已关闭或仍在处理事件'));
      const timer = setTimeout(() => finish(Error('插件响应超时，已停止')), timeout);
      pending = { timer, resolve, reject };
      worker.postMessage(payload);
    });
  }
  return {
    start(code, compileOnly = false) { return request({ code, compileOnly }, 6000); },
    async send(ctx) {
      const { output } = await request({ input: JSON.stringify(ctx) }, 1200);
      required(typeof output === 'string' && byteLength(output) <= BUNDLE_BYTES, '插件返回值过大');
      const result = JSON.parse(output);
      required(record(result) && Array.isArray(result.ui), '插件需要返回界面数组');
      if (!ctx.permissions.includes('storage')) delete result.storage;
      else required(record(result.storage) && byteLength(JSON.stringify(result.storage)) <= DATA_BYTES, '插件偏好需要是 64 KB 以内的 JSON 对象');
      return result;
    },
    stop,
  };
}
