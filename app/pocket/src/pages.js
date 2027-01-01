import { CHUNK } from '../../src/mobile/attachments.js';
import { newId } from '../../src/mobile/wire.js';
import { videoReader } from './video.js';
import { tr } from './i18n.js';

const MIB = 1024 * 1024;
export const MAX_IMAGE = 48 * MIB;
const MAX_PAGE = 36 * MIB, MAX_ASSETS = 64 * MIB;
const image = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;
const interrupted = () => tr('Couldn’t finish loading this page. Try again.');

export function pageName(link) {
  if (link.startsWith('http://')) return link.slice(7).split('#')[0];
  const parts = link.split(/[?#]/)[0].split('/');
  const name = /^index\.html?$/i.test(parts.at(-1)) && parts.at(-2) && parts.at(-2) !== '.'
    ? parts.slice(-2).join('/') : parts.at(-1);
  try { return decodeURIComponent(name); } catch { return name; }
}

// One part at a time, first the HTML, then its pictures. Nothing goes into
// the app's storage or through an address opened by the phone's browser.
export function pageReader(post, update, player) {
  const video = videoReader(post, update, player);
  let active;
  function publish(d, stage, error = '') {
    const { op, file, html, images, count, partial, original, originalSize, placeholder } = d;
    update({ op, file, stage, html, images, count, partial, original, originalSize, placeholder, error, received: d.index ? d.total : d.offset, size: d.size });
  }
  function stop(error, keepViewer = false) {
    const d = active;
    if (!d) return;
    clearTimeout(d.timer);
    active = null;
    if (!d.done) {
      try { post({ type: 'cancelHtml', id: d.id, op: d.op }); } catch { /* Mac expires it. */ }
    }
    if (error) {
      if (d.file.picture && error === interrupted()) error = tr('Couldn’t finish loading this image. Try again.');
      active = d;
      d.document = null;
      d.done = true;
      d.chunks = [];
      publish(d, 'failed', error);
    }
    else {
      if (d.placeholder) URL.revokeObjectURL(d.placeholder);
      for (const url of d.images) if (url) URL.revokeObjectURL(url);
      if (!keepViewer) update(null);
    }
  }
  function request(d) {
    d.timer = setTimeout(() => { if (d === active) stop(interrupted()); }, 35000);
    const { op, id, tag, revision, index, offset } = d;
    try {
      post({ type: 'previewHtml', op, id, tag, revision, index, offset, key: d.file.key,
        ...(d.file.picture && !d.original && !offset ? { thumbnail: true } : {}) });
    }
    catch { stop(interrupted()); }
  }
  function open(target, file, original = false) {
    // Transfer ownership of just this preview URL while the original loads.
    let placeholder;
    if (original && file.picture && active?.file.key === file.key &&
        active.id === target.id && active.revision === target.revision) {
      placeholder = active.placeholder || (active.originalSize && active.images[0]);
      active.placeholder = null;
      if (placeholder) active.images = [];
    }
    stop(undefined, !!placeholder);
    video.close();
    if (file.video) return video.open(target, file);
    active = { ...target, file, original, placeholder, op: newId(), index: 0, offset: 0, chunks: [], total: 0, assetBytes: 0, images: [] };
    publish(active, 'receiving');
    request(active);
  }
  const matches = msg => active && !active.done && msg.id === active.id && msg.op === active.op;
  function receive(msg) {
    if (!matches(msg)) return;
    const d = active;
    clearTimeout(d.timer);
    if (msg.type === 'result') return stop(msg.error || interrupted());
    if (msg.type !== 'htmlChunk') return stop(interrupted());
    const { data, mime, index, offset, size, count } = msg;
    const n = Math.min(CHUNK, size - offset);
    const picture = !!d.file.picture;
    const originalSize = msg.originalSize ?? undefined;
    if (originalSize !== undefined && (!picture || d.original || !Number.isSafeInteger(originalSize) ||
        originalSize <= size || originalSize > MAX_IMAGE)) return stop(interrupted());
    const validPart = picture
      ? count === 0 && index === 0 && size > 0 && size <= MAX_IMAGE && /^image\/(png|jpeg|gif|webp)$/.test(mime)
      : index ? image.test(mime) && size <= MAX_IMAGE : mime === 'text/html' && size > 0 && size <= MAX_PAGE;
    if (typeof mime !== 'string' || index !== d.index || offset !== d.offset || !Number.isSafeInteger(count) || count < index || count > 64 ||
        (d.count !== undefined && d.count !== count) || !Number.isSafeInteger(size) || size < 0 ||
        (offset > 0 && (d.size !== size || d.mime !== mime || d.originalSize !== originalSize)) || index && d.assetBytes + size > MAX_ASSETS ||
        !validPart ||
        typeof data !== 'string' || data.length !== Math.ceil(n / 3) * 4 ||
        !/^[a-zA-Z0-9+/]*={0,2}$/.test(data) || data.endsWith('=') !== (n % 3 !== 0) ||
        data.endsWith('==') !== (n % 3 === 1)) return stop(interrupted());
    d.originalSize = originalSize;
    d.count = count;
    d.size = size;
    d.mime = mime;
    d.partial ||= msg.partial;
    // Keep only decoded bytes. A single base64 string for a 48 MiB
    // picture would be duplicated in the DOM and again while zooming.
    const block = atob(data);
    const buffer = new Uint8Array(n);
    for (let i = 0; i < n; i++) buffer[i] = block.charCodeAt(i);
    if (index || picture) d.chunks.push(buffer);
    else {
      d.document ??= new Uint8Array(size);
      d.document.set(buffer, offset);
    }
    d.offset += n;
    if (d.offset === size) {
      if (!index && !picture) {
        try {
          d.html = new TextDecoder('utf-8', { fatal: true }).decode(d.document);
          d.document = null;
        } catch { return stop(interrupted()); }
      } else {
        if (d.placeholder) {
          URL.revokeObjectURL(d.placeholder);
          d.placeholder = null;
        }
        d.assetBytes += size;
        d.images = [...d.images, size ? URL.createObjectURL(new Blob(d.chunks, { type: mime })) : null];
      }
      d.total += size;
      d.offset = 0;
      d.chunks = [];
      d.index++;
      d.done = index === count;
      publish(d, d.done ? 'ready' : 'receiving');
    }
    else if (!index) publish(d, 'receiving');
    if (!d.done) request(d);
  }
  function sync(files, revision) {
    video.sync(files, revision);
    const d = active;
    if (!d) return;
    if (!files.some(f => f.key === d.file.key && !!f.picture === !!d.file.picture)) return stop();
    // A working agent can append messages during a large transfer. Never
    // splice two revisions, and allow an explicit retry if the image remains.
    if (!d.done && revision !== d.revision)
      stop(d.file.picture ? tr('The conversation changed while the image was loading. Try again.') : undefined);
  }
  return { open, sync, matches: msg => matches(msg) || video.matches(msg),
    receive: msg => video.matches(msg) ? video.receive(msg) : receive(msg),
    close() { stop(); video.close(); } };
}
