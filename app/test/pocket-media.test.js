import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK, pickedFiles, uploadLimits } from '../src/mobile/attachments.js';
import { access, readSettings } from '../src/mobile/settings.js';
import { conversationTag, newId } from '../src/mobile/wire.js';
import { canPreview, previewFiles } from '../src/mobile/previews.js';
import { pageSender } from '../src/mobile/pages.js';
import { pageReader } from '../pocket/src/pages.js';
import { linkedSession, readablePath, renderReply, renderUser, replyPages } from '../pocket/src/markdown.js';

const sid = '01234567-89ab-cdef-0123-456789abcdef';
const card = { id: 'a', agent: 'codex', sid, ws: '/project', startedAt: 4 };
const tag = conversationTag(card);
const target = { id: card.id, revision: 'r', tag };
const picture = { link: '.report/测 试/a.png', key: 'photo' };
const upload = { name: 'IMG.png', size: 82, picture: 'sent' };
const history = [{ user: true, attachments: [upload, { name: 'memo.md', size: 64 }], pictures: [picture] },
  { user: false, pages: [{ key: 'html', link: 'index.html' }], pictures: [picture] }];

test('mixed selection preserves current files, accepts valid items in order and explains every limit', () => {
  const file = { name: 'text.txt', size: 1 };
  const huge = { name: 'movie.mov', size: uploadLimits.bytes };
  const first = [file];
  const mixed = pickedFiles(first, [upload, { name: 'empty.jpg', size: 0 }, huge, file]);
  assert.match(mixed.issue, /Added 2, skipped 2.*empty.jpg/);
  assert.deepEqual(mixed.files, [file, upload, file]);
  assert.deepEqual(first, [file]);
  assert.deepEqual(pickedFiles(first, []), { files: first, issue: '' });
  assert.match(pickedFiles(first, [huge]).issue, /256 MiB/);
  const legacy = pickedFiles(first, Array(8).fill(file), { count: 6, bytes: 24 * 1024 ** 2 });
  assert.equal(legacy.files.length, 6);
  assert.match(legacy.issue, /Update Vimber/);
  assert.match(pickedFiles([], [{ name: '../file', size: 1 }]).issue, /Invalid filename/);
});

test('image viewing is separate from upload, HTML, project and download grants', () => {
  const files = previewFiles(history);
  assert.deepEqual(files.map(f => f.key), ['sent', 'html', 'photo']);
  const old = access({ html: true, reply: true, upload: true, manage: true, download: true });
  assert(!old.images && !canPreview(old, files[0]) && !canPreview(old, files[2]));
  assert(canPreview(old, files[1]));
  const images = access({ images: true });
  assert(canPreview(images, files[0]) && !canPreview(images, files[1]) && canPreview(images, files[2]));
  assert(!images.upload && !images.reply);
  const device = { name: 'phone', scope: card.ws, at: 1, room: newId(), secret: newId(), reply: false, approve: false };
  const load = images => readSettings(JSON.stringify({ v: 1, name: 'Mac', hostKey: newId(),
    relay: 'wss://relay.invalid/v1', devices: [{ ...device, images }] }));
  assert.equal(access(load(undefined).devices[0]).images, false);
  assert.equal(access(load(true).devices[0]).images, true);
  for (const invalid of ['false', 'true', 1, null]) assert.throws(() => load(invalid));
});

test('only a visible image offer with an active grant can start or continue a stream', async () => {
  const op = newId();
  const request = { ...target, op, key: picture.key, index: 0, offset: 0, project: 'p', port: 8080, path: 'arbitrary' };
  for (const when of ['open', 'chunk', 'budget', 'success']) {
    const sent = [], calls = [];
    const s = { project: 'p', device: { html: true }, selection: { revision: 'r', pages: new Map(previewFiles(history).map(f => [f.key, f])) },
      conn: { async waitForChunk() { if (when === 'budget') s.device.images = false; } } };
    const mac = pageSender({ async invoke(name, args) {
      calls.push(name);
      if (name === 'pocket_html_open') {
        assert.equal(args.port, null);
        assert(args.picture && !args.path);
        if (when === 'open') s.device.images = false;
        return 'native-handle';
      }
      if (name === 'pocket_html_chunk') {
        if (when === 'chunk') s.device.images = false;
        return { size: 3, data: 'AQID', count: 0, mime: 'image/png', index: 0, offset: 0 };
      }
    } }, (_s, selection) => selection === s.selection && card, (_, msg) => sent.push(msg));
    await assert.rejects(mac.read(s, { ...request, picture: true }));
    s.device.images = true;
    s.device.html = false;
    for (const delta of [{ key: 'html' }, { tag: 'other' }, { revision: 'old' }, { project: 'other' }, { key: 'x' }])
      await assert.rejects(mac.read(s, { ...request, ...delta }));
    assert.equal(calls.length, 0);
    if (when === 'success') {
      await mac.read(s, request);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].data, 'AQID');
      assert(!JSON.stringify(sent[0]).includes('native-handle'));
    } else {
      await assert.rejects(mac.read(s, request));
      assert(!sent.length);
    }
    mac.cancel(s);
  }
});

test('image chunks preserve bytes and progress, never render HTML, and drop canceled packets', async () => {
  let state, request;
  const client = pageReader(packet => { request = packet; }, value => { state = value; });
  const photo = { ...picture, picture: true };
  const bytes = Buffer.alloc(CHUNK + 5, 107);
  const part = { count: 0, mime: 'image/png', size: bytes.length, data: bytes.subarray(0, CHUNK).toString('base64') };
  const reply = changes => client.receive({ ...request, ...part, type: 'htmlChunk', ...changes });
  client.open(target, photo);
  reply({});
  assert.equal(state.received, CHUNK);
  assert.equal(state.stage, 'receiving');
  assert.equal(request.offset, CHUNK);
  reply({ data: bytes.subarray(CHUNK).toString('base64') });
  assert.equal(state.stage, 'ready');
  assert(!state.html);
  const url = state.images[0];
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes);
  client.open(target, photo);
  await assert.rejects(fetch(url));
  const canceled = request;
  client.close();
  assert.equal(request.type, 'cancelHtml');
  client.receive({ ...canceled, ...part });
  assert.equal(state, null);
  for (const bad of [{ size: 0, data: '' }, { count: 1 }, { mime: 'text/html' }, { mime: 'image/svg+xml' },
    { mime: 'text/javascript' }, { size: 48 * 1024 ** 2 + 1 }, { offset: 1 }]) {
    client.open(target, photo);
    reply(bad);
    assert.equal(state.stage, 'failed');
    assert(!state.images.length && !state.html);
  }
  client.close();
});

test('a changing conversation interrupts a partial picture, preserves retry and dismisses removed offers', () => {
  let state, request;
  const reader = pageReader(packet => { request = packet; }, value => { state = value; });
  const photo = { ...picture, picture: true };
  reader.open(target, photo);
  const stale = { ...request, type: 'htmlChunk', count: 0, size: 3, mime: 'image/png', data: 'AQID' };
  reader.sync([photo], target.revision);
  assert.equal(state.stage, 'receiving');
  reader.sync([photo], 'new');
  assert.equal(request.type, 'cancelHtml');
  assert.match(state.error, /conversation changed/);
  assert.equal(state.stage, 'failed');
  reader.open({ ...target, revision: 'new' }, photo);
  assert.notEqual(request.op, stale.op);
  assert.equal(request.revision, 'new');
  reader.receive(stale);
  assert.equal(state.stage, 'receiving');
  reader.receive({ ...stale, op: request.op });
  reader.sync([photo], 'newer');
  assert.equal(state.stage, 'ready');
  reader.sync([], 'newest');
  assert.equal(state, null);
});

test('conversation links preserve destinations without automatic requests, nested controls or scriptable URLs', () => {
  const text = '![截图](.report/测%20试/a.png) [查看](.report/测%20试/a.png) ![缺少](x.jpg)';
  const { html, extra } = replyPages(text, [{ ...picture, picture: true }]);
  assert.equal((html.match(/data-page="0"/g) || []).length, 2);
  assert.match(html, /data-picture="x.jpg" data-page="-1"/);
  assert.deepEqual(extra, []);
  assert.equal(replyPages('`.report/测 试/a.png`', [picture]).extra.length, 1);
  for (const render of [renderReply, renderUser]) {
    const image = render('[![图](https://imgs.example.org/p.png)](https://docs.example.org)');
    assert.equal((image.match(/<button /g) || []).length, 1);
    assert.match(image, /data-web-url="https:\/\/docs.example.org\/"/);
    const raw = render('![外部](https://img.example.org/p.png) [文档](./资料%20a.pdf) [危险](javascript:bad) [应用](intent://a)');
    assert.doesNotMatch(raw, /<img |<a | href=|<script|data-\w+="(?:javascript|intent):/);
    assert.match(raw, /data-web-url="https:\/\/img.example.org\/p.png"/);
    assert.match(raw, /data-reference="\.\/%E8%B5%84%E6%96%99%20a.pdf"/);
    assert.doesNotMatch(render('http://localhost:8080/doc [端口](http://127.0.0.1:4400/)'), /data-web-url/);
  }
  assert.equal(readablePath('./docs/%E8%AF%B4%E6%98%8E.pdf'), './docs/说明.pdf');
  assert.equal(readablePath('https://a.org/%20'), 'https://a.org/%20');
  assert.equal(readablePath('a%0Ab'), 'a%0Ab');
});

test('Codex links resolve only to a unique matching shared tag and never execute a custom protocol', () => {
  const url = 'codex://threads/' + sid;
  const shared = { id: card.id, agent: 'codex', tag };
  assert.equal(linkedSession([shared], url), shared);
  for (const list of [[], [shared, shared], [{ ...shared, agent: 'claude' }], [{ ...shared, tag: 'stale' }]])
    assert.equal(linkedSession(list, url), null);
  assert.equal(linkedSession([shared], url + '/other'), null);
  for (const render of [renderUser, renderReply]) {
    const output = render('查看 [会话](' + url + ') ' + url + '。');
    assert.equal((output.match(/data-reference="codex:/g) || []).length, 2);
    assert.doesNotMatch(output, /href=|data-web-url/);
    assert.doesNotMatch(render('`' + url + '`'), /data-reference/);
  }
});

test('large pictures show a quick view first and keep it during an original transfer or retry', async () => {
  let state, request;
  const events = [];
  const reader = pageReader(packet => { request = packet; }, page => { state = page; events.push(page?.stage); });
  const file = { ...picture, picture: true };
  const reply = (bytes, fields) => reader.receive({ ...request, type: 'htmlChunk', count: 0, mime: 'image/jpeg',
    size: bytes.length, data: bytes.toString('base64'), ...fields });
  const bytes = Buffer.from('quick');
  const originalSize = 27 * 1024 * 1024;
  reader.open(target, file);
  assert.equal(request.thumbnail, true);
  reply(bytes, { originalSize });
  const preview = state.images[0];
  assert.equal(state.originalSize, originalSize);
  reader.open(target, file, true);
  assert(!request.thumbnail);
  assert.deepEqual(events, ['receiving', 'ready', 'receiving']);
  assert.equal(state.placeholder, preview);
  assert.equal(await (await fetch(preview)).text(), 'quick');
  reply(Buffer.from('bad'), { originalSize });
  assert.equal(state.stage, 'failed');
  reader.open(target, file, true);
  reply(Buffer.alloc(CHUNK), { mime: 'image/png', size: CHUNK + 1 });
  assert.equal(state.stage, 'receiving');
  assert.equal(state.placeholder, preview);
  reply(Buffer.from('!'), { mime: 'image/png', size: CHUNK + 1 });
  assert.equal(state.stage, 'ready');
  assert.equal(state.placeholder, null);
  await assert.rejects(fetch(preview));
  const original = state.images[0];
  assert.equal((await (await fetch(original)).arrayBuffer()).byteLength, CHUNK + 1);
  reader.close();
  await assert.rejects(fetch(original));

  reader.open(target, file);
  reply(bytes, { originalSize });
  const active = state.images[0];
  reader.open(target, file, true);
  reader.sync([], 'new');
  assert.equal(state, null);
  await assert.rejects(fetch(active));
  for (const invalid of ['1234', 0, 49 * 1024 * 1024]) {
    reader.open(target, file);
    reply(bytes, { originalSize: invalid });
    assert.equal(state.stage, 'failed');
  }
  reader.close();
});
