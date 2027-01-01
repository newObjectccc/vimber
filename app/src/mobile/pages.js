import { asItem } from '../agent-status.js';
import { CHUNK } from './attachments.js';
import { canPreview } from './previews.js';
import { access, sameMediaRoots } from './settings.js';
import { conversationTag } from './wire.js';
import { tr } from './i18n.js';

// HTML and pictures advance in order. Only an opened video can seek.
// The paired device never supplies a path, resource list or native handle.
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
    const video = !!file?.video;
    const changed = video ? tr('Reopen the video from the conversation.') : file?.picture ? tr('Reopen this session and choose the image again.') : tr('Reopen this session and choose the HTML link again.');
    if ((msg.type === 'previewVideo') !== video || !Number.isSafeInteger(offset) || offset < 0 ||
        !card || card.id !== id || conversationTag(card) !== tag || !msg.project ||
        msg.project !== s.project || !canPreview(access(s.device), file) ||
        !selection.revision || selection.revision !== revision) throw Error(changed);
    if (!s.page && index === 0 && offset === 0) {
      const media = video || !!file.picture;
      s.page = { op, key, selection, revision, index, offset, media, roots: media ? s.device.mediaRoots?.slice() : undefined };
    }
    const d = s.page;
    if (!d || d.reading || d.selection !== selection || d.op !== op || d.key !== key ||
        d.index !== index || d.revision !== revision ||
        (video ? offset % CHUNK !== 0 || (d.size !== undefined && offset >= d.size) : d.offset !== offset)) throw Error(changed);
    const current = () => s.page === d && (!d.media || sameMediaRoots(s.device.mediaRoots, d.roots)) && canPreview(access(s.device), file) && selected(s, selection) &&
      selection.revision === revision && selection.pages.has(key) && !s.switching;
    d.reading = true;
    clearTimeout(d.expiry);
    const item = asItem(card);
    if (!d.handle) {
      d.handle = await ctx.invoke('pocket_html_open', { item, key, revision, port: file.port ?? null, picture: !!file.picture,
        thumbnail: !!file.picture && msg.thumbnail === true, video, mediaRoots: d.roots ?? null });
      if (!current()) { release(d.handle); throw Error(changed); }
    }
    const part = await ctx.invoke('pocket_html_chunk', { item, handle: d.handle, index, offset });
    // A native resource read can still be finishing when its device is revoked.
    if (!current()) { release(d.handle); throw Error(changed); }
    if (video) {
      if (part.index !== 0 || part.offset !== offset || !part.mime.startsWith('video/') ||
          (d.size !== undefined && part.size !== d.size)) throw Error(changed);
      d.size = part.size;
    }
    const bytes = Math.min(CHUNK, part.size - offset);
    await s.conn.waitForChunk(bytes, current, index ? Infinity : part.size);
    if (!current()) throw Error(changed);
    if (!video) {
      d.offset += bytes;
      if (d.offset === part.size) { d.index++; d.offset = 0; }
    }
    d.reading = false;
    post(s, { type: video ? 'videoChunk' : 'htmlChunk', id, op, ...part });
    if (d.index > part.count) s.page = null;
    else d.expiry = setTimeout(() => { if (s.page === d) cancel(s); }, video ? 14 * 60 * 1000 : 45000);
  }
  return { read, cancel };
}
