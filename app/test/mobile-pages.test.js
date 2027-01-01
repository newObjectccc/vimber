import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK } from '../src/mobile/attachments.js';
import { conversationTag, newId } from '../src/mobile/wire.js';
import { pageSender } from '../src/mobile/pages.js';
import { access, readSettings } from '../src/mobile/settings.js';
import { pageName, pageReader } from '../pocket/src/pages.js';
import { replyPages, renderUser } from '../pocket/src/markdown.js';
import { demoClient } from '../pocket/src/demo.js';

const file = { key: 'page', link: '.report/出行/index.html' };
const server = { key: 'web', link: 'http://localhost:8080/', port: 8080 };
const card = { id: 'card', ws: '/my-project', sid: 'session', startedAt: 2, agent: 'codex' };
const target = { id: card.id, tag: conversationTag(card), revision: 'r' };
const request = { ...target, project: 'current', key: file.key, op: newId(), index: 0, offset: 0 };
const html = Buffer.from('<h1>报告</h1>');
const part = { mime: 'text/html', size: html.length, data: html.toString('base64'), count: 1, index: 0, offset: 0 };

test('HTML is an independent, opt-in read grant with a separate optional static site port', () => {
  assert.equal(access({ reply: true, manage: true, download: true }).html, false);
  assert.equal(access({ html: 'true' }).html, false);
  assert.equal(access({ html: true }).html, true);
  assert.equal(access({ htmlPort: 8080 }).htmlPort, undefined);
  const device = { name: 'phone', scope: card.ws, at: 1, room: newId(), secret: newId(), reply: false, approve: false };
  const load = extra => readSettings(JSON.stringify({ v: 1, name: 'Mac', hostKey: newId(),
    relay: 'wss://relay.invalid/v1', devices: [{ ...device, ...extra }] }));
  assert.equal(access(load({}).devices[0]).html, false);
  assert.equal(access(load({ html: true, htmlPort: 8080 }).devices[0]).htmlPort, 8080);
  for (const bad of [{ html: 1 }, { html: 'false' }, { htmlPort: 8080 }, { html: true, htmlPort: 80 },
    { html: true, htmlPort: '8080' }, { html: true, htmlPort: 65536 }]) assert.throws(() => load(bad));
});

test('The offline demo only previews its bundled release notes and keeps the session draft', () => {
  const demo = demoClient(() => {}, () => {});
  demo.select('demo-2');
  demo.draft('hello');
  demo.preview(file);
  assert.equal(demo.state.page, null);
  demo.preview(demo.state.messages[1].pages[0]);
  assert.match(demo.state.page.html, /<h2>1.8/);
  demo.closePreview();
  assert.equal(demo.state.page, null);
  assert.equal(demo.state.drafts['demo-2'], 'hello');
  demo.close();
});

test('Markdown actions point only to offered indices. Bare files get a separate button and web links keep their viewer', () => {
  const extra = { key: 'second', link: 'file:///work/a%20b.htm' };
  const pages = [file, server, extra];
  const { html, extra: rest } = replyPages('[报告](' + file.link + ') [打开](' + server.link +
    ') [官网](https://example.com/a.html) ' + extra.link, pages);
  assert.match(html, /data-page="0">报告/);
  assert.match(html, /data-page="1">打开/);
  assert.match(html, /data-web-url="https:\/\/example.com\/a.html"/);
  assert.doesNotMatch(html, /data-web-url="http:\/\/localhost|href=|<a |data-page="2"/);
  assert.deepEqual(rest, [extra]);
  assert.equal(pageName(extra.link), 'a b.htm');
  assert.equal(pageName(file.link), '出行/index.html');
  assert.match(replyPages('[文件](' + extra.link + ')', pages).html, /data-page="2">文件/);
  assert.doesNotMatch(renderUser('[用户](.report/出行/index.html)'), /data-page/);
  assert.doesNotMatch(replyPages('<button data-page="0">fake</button> [X](javascript:bad)').html, /<button/);
  assert.match(replyPages('[旧版本](a.html)').html, /data-page="-1"/);
});

function sender(invoke) {
  const sent = [];
  const selection = { revision: 'r', pages: new Map([[file.key, file], [server.key, server]]) };
  const s = { device: { html: true }, conn: { async waitForChunk() {} }, selection, project: 'current' };
  const mac = pageSender({ invoke }, (session, sel) => session.selection === sel && sel && card,
    (_, packet) => sent.push(packet));
  return { mac, s, sent };
}

test('unsolicited paths, stale sessions, wrong ports and missing grants cannot start a native read', async () => {
  const { mac, s } = sender(assert.fail);
  for (const delta of [
    { id: 'another' }, { project: null }, { project: 'wrong' }, { tag: 'wrong' }, { revision: 'stale' },
    { key: '/tmp/a.html' }, { key: server.key, port: 8080 }, { offset: 1 }, { index: 1 },
  ]) await assert.rejects(mac.read(s, { ...request, ...delta }));
  s.device.html = false;
  await assert.rejects(mac.read(s, request));
  assert(!s.page);
});

test('a device cannot provide its own URL or port, or use a closed handle', async () => {
  const calls = [];
  const { mac, s, sent } = sender(async (name, args) => {
    calls.push([name, args]);
    if (name === 'pocket_html_open') return 'private';
    if (name === 'pocket_html_chunk') return part;
  });
  s.device.htmlPort = server.port;
  const msg = { ...request, key: server.key, path: '/bad.html', port: 1234, url: 'https://irrelevant.invalid/' };
  await mac.read(s, msg);
  assert.equal(calls[0][1].port, server.port);
  assert.equal(calls[0][1].path, undefined);
  assert.equal(calls[0][1].url, undefined);
  assert.equal(sent[0].data, part.data);
  assert(!JSON.stringify(sent).includes('private'));
  await assert.rejects(mac.read(s, msg));
  mac.cancel(s);
  assert.equal(calls.at(-1)[0], 'pocket_html_close');
  await assert.rejects(mac.read(s, { ...msg, index: 1 }));
});

test('cancellation, revocation or replacing the session during a native read discards the result', async () => {
  for (const when of ['open', 'chunk', 'budget']) {
    const released = [];
    const { s, mac, sent } = sender(async (name, args) => {
      if (name === 'pocket_html_close') return released.push(args.handle);
      if (name === 'pocket_html_open') {
        if (when === 'open') mac.cancel(s);
        return 'native';
      }
      if (when === 'chunk') s.selection = { ...s.selection };
      return part;
    });
    if (when === 'budget') s.conn.waitForChunk = async () => { s.device.html = false; };
    await assert.rejects(mac.read(s, request));
    mac.cancel(s);
    assert.equal(sent.length, 0);
    assert(released.includes('native'));
  }
});

test('Pocket renders UTF-8 HTML first and accepts exactly the requested chunks of the next picture', async () => {
  const sent = [];
  let page;
  const phone = pageReader(msg => sent.push(msg), next => { page = next; });
  phone.open(target, file);
  const reply = extra => phone.receive({ type: 'htmlChunk', op: sent.at(-1).op, id: card.id, ...extra });
  const bytes = Buffer.from('a'.repeat(CHUNK - 1) + '图文');
  reply({ ...part, size: bytes.length, data: bytes.subarray(0, CHUNK).toString('base64') });
  assert.equal(sent.at(-1).offset, CHUNK);
  assert(!page.html);
  reply({ ...part, size: bytes.length, data: bytes.subarray(CHUNK).toString('base64'), offset: CHUNK });
  assert(page.html.endsWith('图文'));
  assert.equal(page.stage, 'receiving');
  assert.equal(sent.at(-1).index, 1);
  assert.equal(sent.at(-1).offset, 0);
  const response = { ...part, index: 1, mime: 'image/png', size: 3, data: 'AQID' };
  reply(response);
  assert.equal(page.stage, 'ready');
  const picture = await fetch(page.images[0]);
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await picture.arrayBuffer())], [1, 2, 3]);
  phone.close();
  assert.equal(page, null);
  reply(response);
  assert.equal(page, null);
});

test('a retry ignores late replies. Invalid size, MIME, sequence and payload all stop the read', () => {
  let page, packet;
  const phone = pageReader(msg => { packet = msg; }, next => { page = next; });
  for (const delta of [{ mime: 'text/javascript' }, { index: 1 }, { offset: -1 }, { count: 100000 },
    { size: 33 * 1024 ** 2 }, { data: '/-+!' }, { data: 'A===' }, { data: '/w==', size: 1 }]) {
    phone.open(target, file);
    const late = packet;
    phone.open(target, file);
    phone.receive({ ...late, ...part, type: 'htmlChunk' });
    assert(!page.html);
    phone.receive({ ...packet, ...part, ...delta, type: 'htmlChunk' });
    assert.equal(page.stage, 'failed');
    assert.equal(packet.type, 'cancelHtml');
  }
  phone.close();
  assert.equal(page, null);
});
