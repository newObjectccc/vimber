import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK } from '../src/mobile/attachments.js';
import { canPreview, previewFiles } from '../src/mobile/previews.js';
import { pageSender } from '../src/mobile/pages.js';
import { access, readSettings } from '../src/mobile/settings.js';
import { conversationTag, newId } from '../src/mobile/wire.js';
import { pageReader } from '../pocket/src/pages.js';
import { replyPages, renderUser, webURL } from '../pocket/src/markdown.js';

const card = { id: 'card', ws: '/project', sid: 'session', startedAt: 2, agent: 'codex' };
const target = { id: card.id, tag: conversationTag(card), revision: 'r' };
const file = { key: 'v', link: '~/Movies/preview.mp4', video: true };
const request = { ...target, op: newId(), type: 'previewVideo', project: 'p', key: 'v', offset: 0, index: 0 };
const size = 24000 * CHUNK + 7;
const first = { index: 0, count: 0, mime: 'video/mp4', size, offset: 0, data: Buffer.alloc(CHUNK, 1).toString('base64') };
const last = { ...first, offset: size - 7, data: Buffer.from('the end').toString('base64') };

test('video links require their own explicit grant and keep private directories off the wire', () => {
  const files = previewFiles([{ videos: [file] }, { user: true, videos: [file] }]);
  assert.deepEqual(files, [file]);
  const device = { name: 'phone', scope: card.ws, at: 1, room: newId(), secret: newId(), reply: false, approve: false };
  const read = fields => readSettings(JSON.stringify({ v: 1, name: 'Mac', relay: 'wss://relay.invalid/v1',
    hostKey: newId(), devices: [{ ...device, ...fields }] })).devices[0];
  const grants = { html: true, images: true, upload: true, download: true, manage: true };
  assert.equal(canPreview(access(read(grants)), file), false);
  const video = access(read({ videos: true, mediaRoots: ['/my/Movies', '/my/Pictures'] }));
  assert(canPreview(video, file));
  assert(!canPreview(video, { picture: true }) && !canPreview(video, { key: 'html' }));
  assert(!Object.hasOwn(video, 'mediaRoots'));
  assert(!canPreview(video, { ...file, picture: true }));
  for (const fields of [{ videos: 'true' }, { videos: 1 }, { mediaRoots: ['/Movies'] }, { videos: true, mediaRoots: [] }, { images: true, mediaRoots: '/Movies' },
    ...['/', '/a/.secret', '/a/../tmp', '', null, 123].map(path => ({ videos: true, mediaRoots: [path] }))])
    assert.throws(() => read(fields));
  const link = '[Play](' + file.link + ')';
  assert.match(replyPages(link, files).html, /videoLink.*data-page="0"/);
  assert.match(replyPages(link).html, /data-video=.*data-page="-1"/);
  assert.doesNotMatch(renderUser(link), /data-page|data-video/);
  assert.equal(webURL('http://vimbervideo.localhost/op'), null);
  assert.match(replyPages('[Film](https://example.org/film.mp4)').html, /data-web-url=/);
});

test('an opened video can seek, never borrow another grant or override the desktop root', async () => {
  const calls = [], sent = [];
  const host = pageSender({ async invoke(name, args) {
    calls.push([name, args]);
    if (name === 'pocket_html_open') return 'native';
    if (name === 'pocket_html_chunk') return args.offset ? last : first;
  } }, () => card, (_s, msg) => sent.push(msg));
  const device = { images: true, html: true, mediaRoots: ['/safe'] };
  const s = { device, project: 'p', selection: { revision: 'r', pages: new Map([[file.key, file]]) },
    conn: { async waitForChunk() {} } };
  await assert.rejects(host.read(s, request));
  device.videos = true;
  for (const delta of [{ type: 'previewHtml' }, { offset: CHUNK }, { key: '/tmp/private.mp4' }])
    await assert.rejects(host.read(s, { ...request, ...delta }));
  assert.equal(calls.length, 0);
  await host.read(s, { ...request, mediaRoots: ['/'], path: '/elsewhere' });
  assert.deepEqual(calls[0][1].mediaRoots, ['/safe']);
  assert.equal(calls[0][1].video, true);
  assert(!calls[0][1].path);
  assert(!JSON.stringify(sent).includes('/safe'));
  for (const offset of [-1, NaN, 1, size, size + CHUNK - 7, '0'])
    await assert.rejects(host.read(s, { ...request, offset }));
  await host.read(s, { ...request, offset: last.offset });
  assert.equal(sent[1].type, 'videoChunk');
  assert.equal(sent[1].data, last.data);
  s.conn.waitForChunk = async () => { device.mediaRoots = ['/changed']; };
  await assert.rejects(host.read(s, request));
  host.cancel(s);
  assert.equal(calls.at(-1)[0], 'pocket_html_close');
  assert.equal(sent.length, 2);
});

test('the player can request a tail index before the middle and drop stale or canceled replies', async () => {
  let page, seek;
  const sent = [], calls = [];
  const reader = pageReader(packet => sent.push(packet), value => { page = value; }, {
    async begin(op, meta, request) { calls.push(0); seek = request; return 'native:' + op; },
    async write(op, offset) { calls.push(offset); },
    async close() { calls.push('closed'); },
  });
  reader.open(target, file);
  const response = part => ({ ...sent.at(-1), type: 'videoChunk', ...part });
  await reader.receive(response(first));
  assert.equal(page.stage, 'ready');
  assert.equal(sent.length, 1);
  seek(last.offset);
  seek(0);
  assert.equal(sent.length, 2);
  await reader.receive(response(last));
  assert.equal(sent.at(-1).offset, 0);
  const late = response(first);
  reader.sync([file], 'changed');
  assert.equal(page.stage, 'failed');
  assert.equal(sent.at(-1).type, 'cancelHtml');
  reader.open(target, file);
  await reader.receive(late);
  assert.equal(page.stage, 'receiving');
  reader.close();
  seek(CHUNK);
  assert.equal(page, null);
  assert.deepEqual(calls, [0, last.offset, 'closed', 'closed']);
});

test('invalid MIME, size, payload and cross-type packets never reach native playback', async () => {
  let page, packet;
  const reader = pageReader(p => { packet = p; }, value => { page = value; }, {
    begin: assert.fail, async close() {},
  });
  for (const delta of [{ mime: 'text/html' }, { mime: 'image/svg+xml' }, { offset: 1 }, { data: '' },
    { type: 'htmlChunk' }, { size: 0 }, { size: Number.MAX_SAFE_INTEGER + 1 }, { count: 1 }]) {
    reader.open(target, file);
    await reader.receive({ ...packet, ...first, type: 'videoChunk', ...delta });
    assert.equal(page.stage, 'failed');
    assert.equal(packet.type, 'cancelHtml');
  }
  reader.close();
});
