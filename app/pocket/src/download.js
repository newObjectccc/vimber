import { tr, localize } from './i18n.js';
import { CHUNK, LIMIT } from '../../src/mobile/attachments.js';
import { newId } from '../../src/mobile/wire.js';

let invalid, interrupted;
localize(() => {
  invalid = tr('Incomplete APK. Download again.');
  interrupted = tr('Download interrupted. Retry after reconnecting.');
});
const problem = (error, fallback) => typeof error === 'string' ? error : fallback;

// One pull at a time. A late native write, relay frame or picker result cannot
// advance the next transfer. Keep verified bytes if the user cancels the picker.
export function downloader(storage, post, update) {
  let active;
  // Native storage has one slot. Complete an interrupted begin/write and its
  // cleanup before a rapid retry can claim that slot.
  let queue = Promise.resolve();
  const store = fn => {
    const task = queue.then(fn);
    queue = task.catch(() => {});
    return task;
  };
  const view = (d, stage, error = '') => {
    d.stage = stage;
    update({ key: d.key, received: d.offset, stage, error });
  };
  const release = op => store(() => storage.discard(op));
  function cancel(error) {
    const d = active;
    if (!d) return;
    active = null;
    clearTimeout(d.timer);
    if (d.stage === 'receiving') {
      try { post({ type: 'cancelDownload', id: d.id, op: d.op }); } catch { /* Mac expires stale reads. */ }
    }
    release(d.op);
    if (error) view(d, 'failed', error);
    else update(null);
  }
  function request(d) {
    const { key, id, op, tag, revision, offset } = d;
    clearTimeout(d.timer);
    d.timer = setTimeout(() => { if (active === d) cancel(interrupted); }, 35000);
    d.waiting = true;
    try { post({ type: 'download', id, tag, revision, key, op, offset }); }
    catch { cancel(interrupted); }
  }
  async function start({ id, tag, revision }, file) {
    if (active || !storage || !file.key || !Number.isSafeInteger(file.size) || file.size < 4 || file.size > LIMIT) return;
    const d = active = { id, tag, revision, op: newId(), key: file.key, size: file.size, offset: 0 };
    view(d, 'receiving');
    try {
      await store(() => storage.begin(d.op, file));
      if (active === d) request(d);
    } catch (err) {
      if (active === d) cancel(problem(err, tr('Can’t start the download. Check free space on your device.')));
    }
  }
  async function save() {
    const d = active;
    if (d?.stage !== 'ready') return;
    view(d, 'saving');
    try {
      const saved = await storage.save(d.op);
      if (active !== d) return;
      if (!saved) return view(d, 'ready');
      active = null;
      release(d.op);
      view(d, 'saved');
    } catch (err) {
      if (active === d) view(d, 'ready', problem(err, tr('Can’t save here. Choose another location and retry.')));
    }
  }
  async function receive(msg) {
    const d = active;
    if (!d?.waiting || msg.op !== d.op || msg.id !== d.id) return;
    d.waiting = false;
    if (msg.type === 'result') return cancel(msg.error || interrupted);
    const size = Math.min(d.size - d.offset, CHUNK);
    const last = d.offset + size === d.size;
    if (msg.offset !== d.offset || typeof msg.data !== 'string' || msg.data.length !== Math.ceil(size / 3) * 4 ||
        (last ? !/^[a-f0-9]{64}$/.test(msg.sha256) : msg.sha256 != null)) return cancel(invalid);
    try {
      await store(() => storage.write(d.op, d.offset, msg.data, msg.sha256));
      if (active !== d) return;
      d.offset += size;
      if (!last) { view(d, 'receiving'); request(d); return; }
      clearTimeout(d.timer);
      d.stage = 'ready';
      await save();
    } catch (err) {
      if (active === d) cancel(problem(err, invalid));
    }
  }
  return {
    start, receive, save, cancel,
    matches: msg => active && active.op === msg.op && active.id === msg.id,
    disconnect() { if (active?.stage === 'receiving') cancel(interrupted); },
    sync(messages) {
      if (active && !messages.some(m => !m.user && m.apks?.some(f => f.key === active.key))) cancel();
    },
  };
}
