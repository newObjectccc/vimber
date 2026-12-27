import { asItem } from '../agent-status.js';
import { CHUNK, LIMIT } from './attachments.js';
import { access } from './settings.js';
import { conversationTag } from './wire.js';

// The phone requests the next offset of one offer, only after it has persisted
// the previous one. The native read handle always stays on this Mac.
export function downloads(ctx, selected, post) {
  const discard = handle => handle && ctx.invoke('pocket_apk_discard', { handle }).catch(() => {});
  function cancel(s) {
    const d = s.download;
    if (!d) return;
    s.download = null;
    clearTimeout(d.expiry);
    discard(d.handle);
  }
  async function read(s, msg) {
    const { id, op, tag, key, offset } = msg;
    const selection = s.selection;
    const card = selected(s, selection);
    const file = selection?.apks?.get(key);
    const changed = '安装包或会话已变化，请刷新会话后重试';
    if (!access(s.device).download) throw Error('请在 Mac 上允许下载 Agent 回复中的 APK');
    if (!card || card.id !== id || conversationTag(card) !== tag || !selection.revision ||
        !file || !Number.isSafeInteger(file.size) || file.size < 4 || file.size > LIMIT) throw Error(changed);
    if (!s.download) {
      if (offset !== 0 || msg.revision !== selection.revision) throw Error(changed);
      s.download = { selection, op, key, offset: 0 };
    }
    const d = s.download;
    const current = () => s.download === d && access(s.device).download && selected(s, selection) &&
      selection.revision && selection.apks?.has(key);
    if (d.reading || d.selection !== selection || d.op !== op || d.key !== key || d.offset !== offset)
      throw Error('下载已中断或正在下载其他安装包');
    clearTimeout(d.expiry);
    d.reading = true;
    const item = asItem(card);
    if (!d.handle) {
      d.handle = await ctx.invoke('pocket_apk_begin', { item, key });
      if (!current()) { discard(d.handle); throw Error(changed); }
    }
    const size = Math.min(file.size - offset, CHUNK);
    await s.conn.waitForChunk(size, current, file.size);
    if (!current()) throw Error(changed);
    const part = await ctx.invoke('pocket_apk_chunk', { item, handle: d.handle, offset });
    if (!current()) throw Error(changed);
    d.offset += size;
    d.reading = false;
    post(s, { type: 'apkChunk', id, op, offset, data: part.data, sha256: part.sha256 });
    if (d.offset === file.size) s.download = null;
    else d.expiry = setTimeout(() => { if (s.download === d) cancel(s); }, 45000);
  }
  return { read, cancel };
}
