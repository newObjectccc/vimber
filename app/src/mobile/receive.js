import { liveMessages } from './turn-actions.js';
import { tr } from './i18n.js';
import { access } from './settings.js';
import { filesIssue, NEW, CHUNK } from './attachments.js';
import { canCreate } from './cards.js';

// One bounded transfer per paired device. Even a completed upload can only be
// consumed by the exact action, recipient, revision and device that started it.
export function receiver(ctx, online, recipient) {
  const discard = handle => handle && ctx.invoke('pocket_discard', { handle }).catch(() => {});
  function cancel(s) {
    const current = s.upload;
    s.upload = null;
    if (current) {
      clearTimeout(current.expiry);
      discard(current.handle);
    }
  }
  const stillValid = (s, u) => online(s) && s.upload === u && access(s.device).upload &&
    (u.id === NEW ? canCreate(ctx, s.device, u.agent) : recipient(s, u));
  function keepAlive(s, u) {
    clearTimeout(u.expiry);
    u.expiry = setTimeout(() => { if (s.upload === u) cancel(s); }, 45000);
  }
  async function receive(s, m) {
    if (m.type === 'beginUpload') {
      const problem = filesIssue(m.files);
      if (problem) throw Error(problem);
      if (s.upload) throw Error(tr('Another batch of attachments is transferring'));
      const u = { id: m.id, tag: m.tag, revision: m.revision, op: m.op, agent: m.agent, type: m.intent, turn: m.turn, project: m.project, count: m.files.length, writing: true };
      s.upload = u;
      if (!stillValid(s, u)) throw Error(tr('Check file permissions or reopen the session'));
      u.handle = await ctx.invoke('pocket_begin', { files: m.files.map(({ name, size }) => ({ name, size })) });
      if (!stillValid(s, u)) { discard(u.handle); throw Error(tr('Attachment transfer canceled')); }
      u.writing = false;
      keepAlive(s, u);
      return;
    }
    const u = s.upload;
    if (!u || u.writing || u.op !== m.op || u.id !== m.id || !stillValid(s, u) ||
        !Number.isSafeInteger(m.index) || !Number.isSafeInteger(m.offset) ||
        typeof m.data !== 'string' || !m.data.length || m.data.length > CHUNK / 3 * 4)
      throw Error(tr('Session changed or attachment transfer interrupted'));
    u.writing = true;
    await ctx.invoke('pocket_chunk', { handle: u.handle, index: m.index, offset: m.offset, data: m.data });
    if (!stillValid(s, u)) throw Error(tr('Transfer canceled'));
    u.writing = false;
    keepAlive(s, u);
  }
  function take(s, msg) {
    if (!msg.upload) return null;
    const u = s.upload;
    const intent = liveMessages.has(msg.type) ? msg.type : undefined;
    if (!u || u.writing || u.op !== msg.op || u.id !== msg.id || u.agent !== msg.agent ||
        u.tag !== msg.tag || u.revision !== msg.revision || u.turn !== msg.turn ||
        u.type !== intent || !stillValid(s, u))
      throw Error(tr('Transfer expired. Send the attachments again.'));
    clearTimeout(u.expiry);
    s.upload = null;
    return u.handle;
  }
  return { receive, cancel, take, discard };
}
