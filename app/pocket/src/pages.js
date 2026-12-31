import { CHUNK } from '../../src/mobile/attachments.js';
import { newId } from '../../src/mobile/wire.js';
import { tr } from './i18n.js';

const MIB = 1024 * 1024;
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
export function pageReader(post, update) {
  let active;
  function publish(d, stage, error = '') {
    const { op, file, html, images, count, partial } = d;
    update({ op, file, stage, html, images, count, partial, error, ...(file.picture && { received: stage === 'ready' ? d.total : d.offset, size: d.size }) });
  }
  function stop(error) {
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
    else update(null);
  }
  function request(d) {
    d.timer = setTimeout(() => { if (d === active) stop(interrupted()); }, 35000);
    const { op, id, tag, revision, index, offset } = d;
    try { post({ type: 'previewHtml', op, id, tag, revision, index, offset, key: d.file.key }); }
    catch { stop(interrupted()); }
  }
  function open(target, file) {
    stop();
    active = { ...target, file, op: newId(), index: 0, offset: 0, chunks: [], total: 0, images: [] };
    publish(active, 'receiving');
    request(active);
  }
  const matches = msg => active && !active.done && msg.id === active.id && msg.op === active.op;
  function receive(msg) {
    if (!matches(msg)) return;
    const d = active;
    clearTimeout(d.timer);
    if (msg.type === 'result') return stop(msg.error || interrupted());
    const { data, mime, index, offset, size, count } = msg;
    const n = Math.min(CHUNK, size - offset);
    const picture = !!d.file.picture;
    const validPart = picture
      ? count === 0 && index === 0 && size > 0 && size <= 16 * MIB && /^image\/(png|jpeg|gif|webp)$/.test(mime)
      : index ? image.test(mime) && size <= 16 * MIB : mime === 'text/html' && size > 0 && size <= 4 * MIB;
    if (typeof mime !== 'string' || index !== d.index || offset !== d.offset || !Number.isSafeInteger(count) || count < index || count > 64 ||
        (d.count !== undefined && d.count !== count) || !Number.isSafeInteger(size) || size < 0 ||
        (offset > 0 && (d.size !== size || d.mime !== mime)) || d.total + size > 28 * MIB ||
        !validPart ||
        typeof data !== 'string' || data.length !== Math.ceil(n / 3) * 4 ||
        !/^[a-zA-Z0-9+/]*={0,2}$/.test(data) || data.endsWith('=') !== (n % 3 !== 0) ||
        data.endsWith('==') !== (n % 3 === 1)) return stop(interrupted());
    d.count = count;
    d.size = size;
    d.mime = mime;
    d.partial ||= msg.partial;
    if (index || picture) d.chunks.push(data);
    else {
      d.document ??= new Uint8Array(size);
      const block = atob(data);
      for (let i = 0; i < block.length; i++) d.document[offset + i] = block.charCodeAt(i);
    }
    d.offset += n;
    if (d.offset === size) {
      // CHUNK is divisible by three. Only the final block may have padding.
      if (!index && !picture) {
        try {
          d.html = new TextDecoder('utf-8', { fatal: true }).decode(d.document);
          d.document = null;
        } catch { return stop(interrupted()); }
      } else {
        d.images = [...d.images, size ? 'data:' + mime + ';base64,' + d.chunks.join('') : null];
      }
      d.total += size;
      d.offset = 0;
      d.chunks = [];
      d.index++;
      d.done = index === count;
      publish(d, d.done ? 'ready' : 'receiving');
    }
    if (picture && !d.done) publish(d, 'receiving');
    if (!d.done) request(d);
  }
  function sync(files, revision) {
    const d = active;
    if (!d) return;
    if (!files.some(f => f.key === d.file.key && !!f.picture === !!d.file.picture)) return stop();
    // A working agent can append messages during a large transfer. Never
    // splice two revisions, and allow an explicit retry if the image remains.
    if (!d.done && revision !== d.revision)
      stop(d.file.picture ? tr('The conversation changed while the image was loading. Try again.') : undefined);
  }
  return { open, matches, receive, sync, close: () => stop() };
}
