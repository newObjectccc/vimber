import { liveMessages } from '../../src/mobile/turn-actions.js';
import { tr } from './i18n.js';
import { CHUNK } from '../../src/mobile/attachments.js';

function encode(view) {
  let value = '';
  for (let i = 0; i < view.length; i += 16384) value += String.fromCharCode(...view.subarray(i, i + 16384));
  return btoa(value);
}

// Stop-and-wait makes each chunk a bounded allocation and makes cancellation
// unambiguous until the final create/reply is sent.
export function sender(post, progress, done, failed, waitForChunk) {
  let batch;
  const cancel = () => {
    if (!batch) return;
    const { packet: { id, op } } = batch;
    batch = null;
    try { post({ type: 'cancelUpload', id, op }); } catch { /* Mac expires the handle. */ }
  };
  const start = (packet, files) => {
    const { id, op, revision, tag, agent } = packet;
    batch = { packet, files, total: files.reduce((n, f) => n + f.size, 0), sent: 0, index: 0, offset: 0 };
    progress({ sent: 0, total: batch.total, name: files[0].name, index: 0, count: files.length });
    post({ type: 'beginUpload', id, op, revision, tag, agent,
      ...(liveMessages.has(packet.type) && { intent: packet.type, turn: packet.turn }),
      files: files.map(({ name, size }) => ({ name, size })) });
  };
  async function received(msg) {
    const b = batch;
    if (!b || b.reading || msg.op !== b.packet.op || msg.id !== b.packet.id ||
        msg.index !== b.last?.index || msg.offset !== b.last?.offset) return;
    b.reading = true;
    try {
      if (b.last) {
        b.sent += b.last.size;
        b.offset += b.last.size;
        if (b.offset === b.files[b.index].size) { b.index++; b.offset = 0; }
      }
      if (b.index === b.files.length) {
        // The client checks the target one last time. Keep the handle
        // cancellable if a new revision arrived during the last chunk.
        done(b.packet);
        if (batch === b) batch = null;
        return;
      }
      const { index, offset, packet } = b;
      const file = b.files[index];
      const size = Math.min(CHUNK, file.size - offset);
      progress({ sent: b.sent, total: b.total, name: file.name, index, count: b.files.length });
      await waitForChunk?.(size, () => batch === b, b.total);
      if (batch !== b) return;
      const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
      if (batch !== b) return;
      if (bytes.length !== size) throw Error();
      b.last = { index, offset, size };
      b.reading = false;
      post({ type: 'chunk', id: packet.id, op: packet.op, index, offset, data: encode(bytes) });
    } catch {
      if (b === batch) failed(tr('Can’t read or transfer the attachments. Check your connection or choose the files again.'));
    }
  }
  return { start, received, cancel };
}
