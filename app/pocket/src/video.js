import { CHUNK } from '../../src/mobile/attachments.js';
import { newId } from '../../src/mobile/wire.js';
import { tr } from './i18n.js';

const interrupted = () => tr('Video interrupted. Check your connection and retry.');

// The player can request a tail index or jump to a different position.
// Allow only one outstanding encrypted frame, even during rapid seeking.
export function videoReader(post, update, player) {
  let active;
  const live = d => active === d && !d.stopped;
  function stop(error) {
    const d = active;
    if (!d) return;
    if (!d.stopped) {
      clearTimeout(d.timer);
      d.stopped = true;
      try { post({ type: 'cancelHtml', op: d.op, id: d.id }); } catch { /* Expires on the host. */ }
      player?.close(d.op).catch(() => {});
    }
    if (error) update({ file: d.file, op: d.op, stage: 'failed', error });
    else { active = null; update(null); }
  }
  function request(d) {
    if (!live(d) || d.pending || !d.queue.length) return;
    const { op, id, tag, revision, file } = d;
    const offset = d.queue.shift();
    d.pending = { offset };
    d.timer = setTimeout(() => { if (live(d)) stop(interrupted()); }, 24000);
    try { post({ type: 'previewVideo', op, id, tag, revision, index: 0, offset, key: file.key }); }
    catch { stop(interrupted()); }
  }
  function open(target, file) {
    stop();
    active = { ...target, file, op: newId(), queue: [0] };
    update({ op: active.op, file, stage: 'receiving', received: 0 });
    request(active);
  }
  const matches = msg => active && !active.stopped && msg.id === active.id && msg.op === active.op;
  async function receive(msg) {
    if (!matches(msg)) return;
    const d = active;
    if (msg.type === 'result') return stop(msg.error || interrupted());
    const { data, mime, offset, size } = msg;
    const length = Math.min(CHUNK, size - offset);
    if (!player || msg.type !== 'videoChunk' || msg.index !== 0 || msg.count !== 0 ||
        !d.pending || d.pending.writing || d.pending.offset !== offset ||
        !Number.isSafeInteger(size) || size < 16 || offset >= size ||
        !['video/mp4', 'video/quicktime', 'video/webm'].includes(mime) ||
        (d.size !== undefined && (d.size !== size || d.mime !== mime)) ||
        typeof data !== 'string' || data.length !== Math.ceil(length / 3) * 4 ||
        !/^[a-zA-Z0-9+/]*={0,2}$/.test(data) || data.endsWith('=') !== (length % 3 !== 0) ||
        data.endsWith('==') !== (length % 3 === 1)) return stop(interrupted());
    d.pending.writing = true;
    try {
      if (d.size === undefined) {
        d.size = size;
        d.mime = mime;
        d.url = await player.begin(d.op, { mime, size, data }, at => {
          if (!live(d) || d.queue.includes(at)) return;
          if (!Number.isSafeInteger(at) || at < 0 || at >= size || at % CHUNK || d.queue.length >= 12)
            return stop(interrupted());
          d.queue.push(at);
          request(d);
        });
      } else {
        const url = await player.write(d.op, offset, data);
        if (url) d.url = url;
      }
      if (!live(d)) return player.close(d.op).catch(() => {});
      clearTimeout(d.timer);
      d.pending = null;
      if (!d.published) {
        d.published = !!d.url;
        update({ op: d.op, file: d.file, stage: d.url ? 'ready' : 'receiving',
          url: d.url, size, received: offset + length });
      }
      request(d);
    } catch { if (live(d)) stop(interrupted()); }
  }
  function sync(files, revision) {
    if (!active) return;
    if (!files.some(f => f.video && f.key === active.file.key)) stop();
    else if (!active.stopped && revision !== active.revision) stop(tr('Reopen the video from the conversation.'));
  }
  return { open, receive, matches, sync, close: () => stop() };
}
