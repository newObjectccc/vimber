import { asItem } from '../agent-status.js';
import { CHUNK } from './attachments.js';
import { canPreview } from './previews.js';
import { access } from './settings.js';
import { conversationTag } from './wire.js';
import { tr } from './i18n.js';

// Only the Mac sees the native handle. A read advances one document in
// order, without a caller-supplied path, URL or resource list.
export function pageSender(ctx, selected, post) {
  const release = handle => handle && ctx.invoke('pocket_html_close', { handle }).catch(() => {});
  function cancel(s) {
    const d = s.page;
    if (!d) return;
    s.page = null;
    clearTimeout(d.expiry);
    release(d.handle);
  }
  async function read(s, msg) {
    const { op, id, tag, key, revision, index, offset } = msg;
    const selection = s.selection;
    const card = selected(s, selection);
    const file = selection?.pages?.get(key);
    const changed = file?.picture ? tr('Reopen this session and choose the image again.') : tr('Reopen this session and choose the HTML link again.');
    if (!card || card.id !== id || conversationTag(card) !== tag || !msg.project ||
        msg.project !== s.project || !canPreview(access(s.device), file) ||
        !selection.revision || selection.revision !== revision) throw Error(changed);
    if (!s.page && index === 0 && offset === 0) {
      s.page = { op, key, selection, revision, index, offset };
    }
    const d = s.page;
    if (!d || d.reading || d.selection !== selection || d.op !== op || d.key !== key ||
        d.index !== index || d.offset !== offset || d.revision !== revision) throw Error(changed);
    const current = () => s.page === d && canPreview(access(s.device), file) && selected(s, selection) &&
      selection.revision === revision && selection.pages.has(key) && !s.switching;
    d.reading = true;
    clearTimeout(d.expiry);
    const item = asItem(card);
    if (!d.handle) {
      d.handle = await ctx.invoke('pocket_html_open', { item, key, revision, port: file.port ?? null, picture: !!file.picture });
      if (!current()) { release(d.handle); throw Error(changed); }
    }
    const part = await ctx.invoke('pocket_html_chunk', { item, handle: d.handle, index, offset });
    // A native resource read can still be finishing when its device is revoked.
    if (!current()) { release(d.handle); throw Error(changed); }
    const bytes = Math.min(CHUNK, part.size - offset);
    await s.conn.waitForChunk(bytes, current, index ? Infinity : part.size);
    if (!current()) throw Error(changed);
    d.offset += bytes;
    if (d.offset === part.size) { d.index++; d.offset = 0; }
    d.reading = false;
    post(s, { type: 'htmlChunk', id, op, ...part });
    if (d.index > part.count) s.page = null;
    else d.expiry = setTimeout(() => { if (s.page === d) cancel(s); }, 45000);
  }
  return { read, cancel };
}
