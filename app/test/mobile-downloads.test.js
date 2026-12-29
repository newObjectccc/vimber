import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { CHUNK, LIMIT } from '../src/mobile/attachments.js';
import { downloads } from '../src/mobile/downloads.js';
import { transferBudget } from '../src/mobile/link.js';
import { access, readSettings } from '../src/mobile/settings.js';
import { newId, conversationTag } from '../src/mobile/wire.js';
import { downloader } from '../pocket/src/download.js';
import { insertText } from '../pocket/src/view.js';

const file = { name: '测试 APK.apk', key: 'only-this-file', size: CHUNK + 4 };
const card = { id: 'card', ws: '/shared', sid: 'sid', startedAt: 2, agent: 'codex' };
const target = { id: card.id, tag: conversationTag(card), revision: 'initial' };
const full = Buffer.alloc(CHUNK).toString('base64');
const last = { offset: CHUNK, data: 'YWJjZA==', sha256: '7'.repeat(64) };

test('APK downloads are opt-in per device and independent of reply or upload', () => {
  assert.equal(access({ reply: true, upload: true }).download, false);
  assert.equal(access({ reply: false, download: true }).download, true);
  assert.equal(access({ download: 'true' }).download, false);
  const device = { name: 'phone', scope: card.ws, at: 1, room: newId(), secret: newId(), reply: false, approve: false };
  const load = extra => readSettings(JSON.stringify({ v: 1, name: 'Mac', hostKey: newId(),
    relay: 'wss://relay.invalid/v1', devices: [{ ...device, ...extra }] }));
  assert.equal(access(load({}).devices[0]).download, false);
  assert.equal(access(load({ download: true }).devices[0]).download, true);
  assert.throws(() => load({ download: 'false' }));
});

test('inserting an APK request preserves existing text even with a selection ending at the last character', () => {
  const { text, caret } = insertText('第一行保留结尾', 3, 7, 'apk');
  assert.match(text, /^第一行\n.*APK.*相对路径.*\n保留结尾$/);
  assert.equal(text.slice(caret), '\n保留结尾');
  assert.equal(insertText('', 0, 0, 'apk').text.includes('\n'), false);
});

test('large transfers advance steadily within the existing encrypted relay budget, including control traffic', () => {
  let now = 0;
  const clock = transferBudget(() => now);
  const onWire = CHUNK / 3 * 4 + 700;
  const frames = [];
  for (let i = 0; i < 64; ++i) {
    for (let wait; (wait = clock.delay(CHUNK, LIMIT));) {
      assert.ok(wait > 0 && wait <= 500);
      now += wait;
      assert.ok(now < 50000);
    }
    if (frames.length) assert.ok(now - frames.at(-1).at < 1500);
    const sent = onWire + 2200;
    clock.record(onWire);
    clock.record(2200);
    frames.push({ at: now, sent });
    assert.ok(frames.filter(f => f.at >= now - 10000).reduce((n, f) => n + f.sent, 0) < 6 * 1024 * 1024);
  }
  now += 11000;
  clock.record(onWire);
  assert.equal(clock.delay(CHUNK, CHUNK * 2), 0);
  for (let i = 0; i < 135; ++i) clock.record(50);
  assert.ok(clock.delay(10) > 0);
  now += 11000;
  clock.record(5 * 1024 * 1024);
  assert.ok(clock.delay(10) > 0);
  now += 11000;
  assert.equal(clock.delay(10), 0);
});

function mac(invoke) {
  const packets = [];
  const selection = { revision: target.revision, apks: new Map([[file.key, file]]) };
  const s = { device: { download: true }, conn: { async waitForChunk() {} }, selection };
  const sender = downloads({ invoke }, (session, sel) => sel === session.selection && card,
    (_, msg) => packets.push(msg));
  const request = { ...target, op: newId(), key: file.key, offset: 0 };
  return { s, packets, read: opts => sender.read(s, { ...request, ...opts }), cancel: () => sender.cancel(s) };
}

test('the Mac starts only from a visible offer and derives its own item and handle for every chunk', async () => {
  const calls = [];
  const { s, packets, read } = mac(async (name, args) => {
    calls.push([name, args]);
    return name === 'pocket_apk_begin' ? 'Mac handle' : args.offset ? last : { data: full };
  });
  for (const field of [{ tag: 'old' }, { id: 'another' }, { revision: 'unseen' }, { offset: 1 },
    { key: 'not offered' }, { key: '/other.apk' }]) await assert.rejects(read(field));
  s.device.download = false;
  await assert.rejects(read({}), /允许/);
  s.device.download = true;
  assert.equal(calls.length, 0);
  await read({ path: '/other.apk', handle: 'ignored', size: 99 });
  assert.deepEqual(calls[0], ['pocket_apk_begin', { key: file.key, item: {
    id: card.id, cwd: card.ws, sid: card.sid, agent: card.agent, startedAt: card.startedAt,
  } }]);
  assert.equal(calls[1][1].handle, 'Mac handle');
  await assert.rejects(read({ op: newId(), offset: CHUNK }));
  await assert.rejects(read({ offset: 0 }));
  await read({ offset: CHUNK });
  assert.deepEqual(packets.map(p => [p.type, p.offset, p.sha256]), [
    ['apkChunk', 0, undefined], ['apkChunk', CHUNK, last.sha256],
  ]);
  assert.ok(!JSON.stringify(packets).includes('Mac handle'));
  assert.equal(s.download, null);
});

test('a grant removed while opening a package releases the handle and sends no bytes', async () => {
  let resume;
  const released = [];
  const { s, packets, read, cancel } = mac(async (name, args) => {
    if (name === 'pocket_apk_begin') return new Promise(resolve => { resume = resolve; });
    if (name === 'pocket_apk_discard') released.push(args.handle);
  });
  const pending = read({});
  s.device.download = false;
  cancel();
  resume('pending handle');
  await assert.rejects(pending);
  assert.deepEqual(released, ['pending handle']);
  assert.equal(packets.length, 0);
});

function phone(overrides = {}) {
  const calls = [], packets = [], views = [];
  const flow = downloader({
    async begin(op) { calls.push(['begin', op]); },
    async write(op, offset) { calls.push(['write', op, offset]); },
    async save(op) { calls.push(['save', op]); return true; },
    async discard(op) { calls.push(['discard', op]); },
    ...overrides,
  }, packet => packets.push(packet), view => views.push(view));
  return { flow, calls, packets, state: () => views.at(-1),
    receive: (chunk = {}) => flow.receive({ id: card.id, op: packets[0]?.op, type: 'apkChunk', offset: 0, data: full, ...chunk }) };
}

test('the phone requests the next offset only after writing and can re-open a cancelled picker offline', async () => {
  let resume, saves = 0;
  const { flow, packets, receive, state } = phone({
    async write(op, offset) { if (!offset) await new Promise(resolve => { resume = resolve; }); },
    async save() { return ++saves === 2; },
  });
  await flow.start(target, file);
  await flow.start(target, file);
  assert.equal(packets.length, 1);
  assert.equal('path' in packets[0], false);
  await receive({ op: 'old' });
  await receive({ id: 'different' });
  const writing = receive();
  await setImmediate();
  await receive();
  assert.equal(packets.length, 1);
  resume();
  await writing;
  assert.equal(packets[1].offset, CHUNK);
  await receive(last);
  assert.equal(state().stage, 'ready');
  flow.disconnect();
  await flow.save();
  assert.equal(state().stage, 'saved');
  assert.equal(state().received, file.size);
  assert.equal(packets.length, 2);
});

test('invalid data, missing checksum, revoked offers and interrupted links never launch a picker', async () => {
  for (const fault of ['offset', 'length', 'checksum', 'disconnect', 'history', 'result']) {
    const { flow, packets, calls, receive, state } = phone();
    await flow.start(target, { ...file, size: LIMIT + 1 });
    assert.equal(packets.length, 0);
    await flow.start(target, file);
    if (fault === 'offset') await receive({ offset: 7 });
    if (fault === 'length') await receive({ data: 'wrong' });
    if (fault === 'checksum') { await receive(); await receive({ ...last, sha256: undefined }); }
    if (fault === 'disconnect') flow.disconnect();
    if (fault === 'history') flow.sync([{ user: true, apks: [file] }]);
    if (fault === 'result') await receive({ type: 'result', error: 'Mac 已停止发送' });
    await receive(last);
    await setImmediate();
    assert.equal(state()?.stage, fault === 'history' ? undefined : 'failed');
    assert.equal(packets.at(-1).type, 'cancelDownload');
    assert.equal(calls.at(-1)[0], 'discard');
    assert.equal(calls.some(([name]) => name === 'save'), false);
  }
});

test('cancelling a pending native begin cannot consume the next download slot', async () => {
  let resume, slot;
  const { flow, packets, receive, state } = phone({
    async begin(op) {
      assert.equal(slot, undefined);
      if (!resume) await new Promise(resolve => { resume = resolve; });
      slot = op;
    },
    async discard(op) { assert.equal(slot, op); slot = undefined; },
  });
  const slow = flow.start(target, file);
  await setImmediate();
  flow.cancel();
  const retry = flow.start(target, file);
  resume();
  await Promise.all([slow, retry]);
  const request = packets.at(-1);
  assert.equal(request.type, 'download');
  assert.equal(slot, request.op);
  await receive({ op: packets[0].op });
  assert.equal(state().received, 0);
  flow.cancel();
  await setImmediate();
  assert.equal(slot, undefined);
});
