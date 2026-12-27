import { CHUNK } from '../../src/mobile/attachments.js';

function encode(view) {
  let value = '';
  for (let i = 0; i < view.length; i += 16384) value += String.fromCharCode(...view.subarray(i, i + 16384));
  return btoa(value);
}

// Stop-and-wait makes each chunk a bounded allocation and makes cancellation
// unambiguous until the final create/reply is sent. The shared relay accepts
// at most 6 MiB per ten seconds, including the JSON envelope and control traffic.
export function sender(post, progress, done, failed) {
  const recent = [];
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
    progress({ sent: 0, total: batch.total, name: files[0].name });
    post({ type: 'beginUpload', id, op, revision, tag, agent,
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
      progress({ sent: b.sent, total: b.total, name: file.name });
      // Keep a sliding budget even if several small uploads are sent back to back.
      const budget = Math.ceil(size / 3) * 4 + 1024;
      while (b === batch) {
        const now = Date.now();
        while (recent.length && recent[0].at + 10250 <= now) recent.shift();
        if (budget + recent.reduce((n, v) => n + v.bytes, 0) <= 5 * 1024 * 1024) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(500, recent[0].at + 10251 - now)));
      }
      if (batch !== b) return;
      const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
      if (batch !== b) return;
      if (bytes.length !== size) throw Error();
      b.last = { index, offset, size };
      b.reading = false;
      recent.push({ at: Date.now(), bytes: budget });
      post({ type: 'chunk', id: packet.id, op: packet.op, index, offset, data: encode(bytes) });
    } catch {
      if (b === batch) failed('未能读取或传输附件，请检查网络或重新选择文件');
    }
  }
  return { start, received, cancel };
}
