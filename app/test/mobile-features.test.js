import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EditHistory } from '../src/canvas.js';
import { NEW, CHUNK, LIMIT, filesIssue, supportedLimits, uploadLimits } from '../src/mobile/attachments.js';
import { manageCard, sharedCards, startCard, version } from '../src/mobile/cards.js';
import { streamingText, streamChange } from '../src/mobile/live.js';
import { mobileTitle } from '../src/mobile/title.js';
import { receiver } from '../src/mobile/receive.js';
import { sender } from '../pocket/src/transfer.js';
import { access } from '../src/mobile/settings.js';
import { conversationTag, newId } from '../src/mobile/wire.js';
import { filterCards } from '../pocket/src/view.js';
import { demoClient } from '../pocket/src/demo.js';

function setup() {
  const scope = '/a';
  const c = { id: 'a', agent: 'codex', title: 'Test', sid: 'session', draft: '', ws: scope, x: 12, y: 14, startedAt: 3 };
  const other = { ...c, id: 'b', ws: '/b' };
  const state = { workspaces: [{ path: scope }, { path: '/b' }], cards: [c, other], archive: [], batches: {},
    marks: {}, curByWs: {}, cams: {}, groups: [], templates: [], ws: '/b', cur: 'b' };
  const calls = [];
  const ctx = {
    state, edits: new EditHistory(), rt: { cam: { x: 300, y: 200 } }, snaps: new Map(), statuses: new Map(),
    persist: async () => true, edit: f => f(), statusOf: () => 'done',
    agents: () => [{ id: 'codex', available: true }, { id: 'pi' }, { id: 'user', available: true }],
    async invoke(name, body) {
      calls.push({ name, body });
      if (name === 'pocket_create') return { sid: 'a2', startedAt: 10 };
      if (name === 'pocket_begin') return 'mac-handle';
    },
  };
  const s = { device: { scope, manage: true, erase: true, reply: true, upload: true } };
  const manage = (type, patch) => {
    const archived = !!c.archivedAt;
    return manageCard(ctx, s, { id: c.id, type, tag: conversationTag(c), version: version(c, archived), archived, ...patch }, () => c);
  };
  const create = (agent, text = 'task') => startCard(ctx, s, { agent, text, cwd: '/other' }, () => true);
  return { ctx, s, c, other, calls, manage, create, state };
}

test('titles show the link label before truncation and keep the exact prompt for the CLI', async () => {
  const { create, state, calls } = setup();
  const text = '阅读[文档](https://example.org/path_(v2)?token=1234)后给我结论';
  await create('codex', text);
  assert.equal(state.cards.at(-1).title, '阅读文档后给我结论');
  assert.equal(calls[0].body.text, text);
  assert.equal(mobileTitle('[文档](https://example.or…'), '文档');
  assert.equal(mobileTitle('[https://github.c…'), 'github.c…');
  assert.equal(mobileTitle('Visit [Example](https://example.org/) and https://example.net/'), 'Visit Example and example.net');
  assert.equal(mobileTitle('任务 [2]'), '任务 [2]');
});

test('a URL with a Chinese path stays readable in the title and unchanged in the prompt', async () => {
  const { create, state, calls } = setup();
  const text = '查阅 https://example.org/中文/检查?q=1#note。';
  await create('codex', text);
  assert.equal(state.cards.at(-1).title, '查阅 example.org/中文/检查。');
  assert.equal(calls[0].body.text, text);
  assert.equal(mobileTitle('https://example.org/%E4%B8%AD%E6%96%87/a%2Fb'), 'example.org/中文/a%2Fb');
  assert.equal(mobileTitle('https://example.org/%E2%80%AEhi'), 'example.org/%E2%80%AEhi');
  assert.equal(mobileTitle('https://example.org/%E2%80%A8hi'), 'example.org/%E2%80%A8hi');
  assert.equal(mobileTitle('https://example.org/%E6%96%87%E6%A1%A3v2.html'), 'example.org/文档v2.html');
});

test('old pairings only retain explicitly enabled actions', () => {
  assert.deepEqual(access({ reply: true, approve: true }), { reply: true, interrupt: false, approve: true, upload: false, download: false, images: false, videos: false, html: false, manage: false, erase: false });
  for (const reply of [false, undefined, 'true']) {
    assert.deepEqual(access({ reply, interrupt: true, upload: true, manage: true, erase: true }),
      { reply: false, interrupt: false, approve: false, upload: false, download: false, images: false, videos: false, html: false, manage: false, erase: false });
  }
  assert.equal(access({ reply: true, erase: true }).erase, false);
});

test('creation uses the paired workspace and an installed built-in without moving Mac focus', async () => {
  const { ctx, s, calls, state, create } = setup();
  await assert.rejects(create('pi'));
  await assert.rejects(create('user'));
  s.device.manage = false;
  await assert.rejects(create('codex'));
  s.device.manage = true;
  const { created } = await create('codex');
  assert.match(created, /^c[a-f0-9]{32}$/);
  assert.deepEqual(calls, [{ name: 'pocket_create', body: { item: { id: created, agent: 'codex', cwd: '/a', sid: null, startedAt: 0 },
    text: 'task', upload: undefined } }]);
  assert.equal(state.ws, '/b');
  assert.equal(state.cur, 'b');
  assert.equal(sharedCards(ctx, s.device).at(-1).sid, 'a2');
  ctx.persist = async () => false;
  await assert.rejects(create('codex'), /保存失败/);
  assert.equal(calls.length, 1);
  assert.equal(sharedCards(ctx, s.device).length, 2);
});

test('shelf moves retain session, drafts and project focus, undo failed saves and require disconnect consent', async () => {
  const { ctx, c, s, calls, state, manage } = setup();
  c.consensus = ['one'];
  await assert.rejects(manage('archive'), /确认断开/);
  ctx.persist = async () => false;
  await assert.rejects(manage('archive', { disconnect: true }), /保存失败/);
  assert.deepEqual(c.consensus, ['one']);
  assert.equal(state.archive.length, 0);
  ctx.persist = async () => true;
  c.draft = 'draft';
  await manage('archive', { disconnect: true });
  assert.deepEqual(sharedCards(ctx, s.device, true), [c]);
  assert.deepEqual(sharedCards(ctx, { ...s.device, manage: false }, true), []);
  assert.deepEqual(sharedCards(ctx, s.device), []);
  await manage('restore');
  assert.equal(state.cur, 'b');
  assert.deepEqual([c.draft, c.sid, c.consensus, state.archive.length, calls.length], ['draft', 'session', [], 0, 0]);
});

test('a deletion review never survives changed input, an expired grant, a different launch, a busy Mac or a failed save', async () => {
  for (const mutate of [
    ({ c }) => c.draft = 'typed on desktop', ({ s }) => s.review.expires = 0, ({ c }) => c.sid = 'new conversation',
    ({ s }) => s.device.erase = false, ({ ctx }) => ctx.statusOf = () => 'working',
    ({ ctx }) => ctx.rt.view = { id: 'a' }, ({ ctx }) => ctx.locked = () => true, ({ state }) => state.batches.a = 'edited',
  ]) {
    const f = setup();
    await assert.rejects(f.manage('delete'));
    const { review } = await f.manage('prepareDelete');
    mutate(f);
    await assert.rejects(f.manage('delete', { token: review.token }));
    assert.deepEqual(f.calls, []);
    assert.equal(f.state.cards.length, 2);
  }
  const { ctx, state, manage, calls, c, other } = setup();
  state.batches['a:b'] = 'draft';
  state.marks.x = 'a';
  const { review } = await manage('prepareDelete');
  assert(review.draft);
  ctx.persist = async () => false;
  await assert.rejects(manage('delete', { token: review.token }), /卡片未删除/);
  assert.deepEqual(state.cards, [c, other]);
  assert.equal(state.batches['a:b'], 'draft');
  ctx.persist = async () => true;
  await assert.rejects(manage('delete', { token: review.token }));
  await manage('archive');
  await manage('delete', { token: (await manage('prepareDelete')).review.token });
  assert.deepEqual(state.cards, [other]);
  assert.deepEqual([state.archive, state.batches, state.marks], [[], {}, {}]);
  assert(calls.every(v => v.name === 'pocket_stop' && v.body.item.sid === c.sid));
});

test('upload only accepts bounded files and remains tied to the original grant, action and revision', async () => {
  const sample = { name: 'notes.txt', size: 3 };
  for (const name of ['', '..', 'a/b', 'a\\b', '\tbad', 'x'.repeat(513)]) assert(filesIssue([{ ...sample, name }]));
  for (const size of [0, -1, 1.7, LIMIT + 1]) assert(filesIssue([{ ...sample, size }]));
  assert.equal(filesIssue(Array(20).fill(sample)), '');
  assert.equal(filesIssue([{ ...sample, size: 256 * 1024 * 1024 }]), '');
  assert.match(filesIssue(Array(21).fill(sample)), /20 个/);
  assert.match(filesIssue(Array(7).fill(sample), supportedLimits()), /更新 Mac/);
  assert.equal(filesIssue(Array(7).fill(sample), supportedLimits(uploadLimits)), '');
  assert(filesIssue([sample, { ...sample, size: LIMIT }]));
  const { ctx, s, calls } = setup();
  const store = receiver(ctx, () => true, () => true);
  const action = { op: newId(), id: 'a', tag: 'first', revision: 'one', upload: true };
  try {
    await store.receive(s, { type: 'beginUpload', ...action, files: [sample] });
    for (const patch of [{ id: 'b' }, { op: newId() }, { tag: 'second' }, { revision: 'two' }]) {
      assert.throws(() => store.take(s, { ...action, ...patch }));
    }
    s.device.upload = false;
    await assert.rejects(store.receive(s, { type: 'chunk', ...action, index: 0, offset: 0, data: 'YWJj' }));
    assert.throws(() => store.take(s, action));
  } finally { store.cancel(s); }
  assert.deepEqual(calls.map(c => c.name), ['pocket_begin', 'pocket_discard']);
});

test('sender waits for matching chunk receipts, supports file-only and ignores late callbacks after cancel', async () => {
  const sent = [], progress = [], done = [];
  const flow = sender(m => sent.push(m), p => progress.push(p.sent), p => done.push(p), assert.fail);
  const packet = { op: newId(), id: NEW, agent: 'codex', type: 'create' };
  const files = [new File([new Uint8Array(CHUNK + 3)], 'a.bin'), new File(['xyz'], 'b.txt')];
  flow.start(packet, files);
  await flow.received({ ...packet, op: newId() });
  assert.equal(sent.length, 1);
  for (const [index, offset] of [[undefined, undefined], [0, 0], [0, CHUNK], [1, 0]]) {
    await flow.received({ ...packet, index, offset });
  }
  assert.deepEqual(progress, [0, 0, CHUNK, CHUNK + 3]);
  assert.deepEqual(done, [packet]);
  assert.equal(sent.at(-1).data, 'eHl6');
  flow.start(packet, files);
  const task = flow.received(packet);
  flow.cancel();
  await task;
  assert.equal(sent.at(-1).type, 'cancelUpload');
  assert.equal(done.length, 1);
});

test('a changed recipient on the final receipt can still cancel the staged files', async () => {
  const sent = [];
  const flow = sender(m => sent.push(m), () => {}, () => flow.cancel(), assert.fail);
  const packet = { op: newId(), id: 'a', type: 'reply' };
  flow.start(packet, [new File(['text'], 'a.txt')]);
  await flow.received(packet);
  await flow.received({ ...packet, index: 0, offset: 0 });
  assert.deepEqual(sent.map(s => s.type), ['beginUpload', 'chunk', 'cancelUpload']);
});

test('only a marked in-progress response is shown, without terminal chrome, tool rows or prior turns', () => {
  const frame = answer => '› test\n\x1b[2m• \x1b[0m' + answer + '\n────────\n› draft\nesc to interrupt';
  assert.equal(streamingText('codex', frame('答复\n  第二行')), '答复\n第二行');
  for (const text of ['Ran command', 'Explored', 'hello\n  └ secret output', 'previous\n› new prompt', 'Thinking']) {
    assert.equal(streamingText('codex', frame(text)), '');
  }
  assert.equal(streamingText('codex', frame('body').replace('esc to interrupt', 'done')), '');
  assert.equal(streamingText('codex', '› question\n• unmarked\nesc to interrupt'), '');
  assert.equal(streamingText('pi', { text: '[链接](https://example.org)' }), '[链接](https://example.org)');
  const droid = '\x1b[48;2;215;95;0m \x1b[48;2;38;38;38m  sample prompt\n\n' +
    '\x1b[1m\x1b[38;2;215;95;0m\x1b[49m⛬\x1b[0m  hello\n   第二行\n\n ⠸ Streaming...  (Press ESC to stop)';
  assert.equal(streamingText('droid', droid), 'hello\n第二行');
  assert.equal(streamingText('droid', droid + '\n'.repeat(45)), 'hello\n第二行');
  assert.equal(streamingText('droid', droid.replace('\x1b[49m⛬', '⛬')), 'hello\n第二行');
  assert.equal(streamingText('droid', droid.replace('Streaming', 'Thinking')), '');
  assert.equal(streamingText('droid', '> request\n⛬ hello\n────────\nEsc to cancel'), '');
  assert.equal(streamingText('claude', '❯ help\n\x1b[38;5;231m⏺\x1b[39m hello\nesc to interrupt'), 'hello');
  assert.deepEqual(streamChange('已有','已有文字'), { offset: 2, text: '文字' });
  assert.deepEqual(streamChange('旧','更正'), { offset: 0, text: '更正' });
  assert.equal(streamChange('不变','不变'), null);
});

test('mobile UI demo keeps the chosen files across switches, prompts twice, and hides archived items from recent', t => {
  const client = demoClient(() => {}, () => {});
  t.after(() => client.close());
  client.start();
  client.begin('codex');
  assert.equal(client.attach([new File(['hi'], 'doc.txt')], NEW), '');
  client.begin('pi');
  assert.equal(client.state.attachments[NEW][0].name, 'doc.txt');
  assert.ok(client.send());
  assert.equal(client.state.messages.at(-1).attachments[0].name, 'doc.txt');
  const c = client.state.cards.find(c => c.agent === 'droid');
  client.select(c.id);
  client.manage('archive');
  assert(!filterCards(client.state).some(x => x.id === c.id));
  assert.equal(filterCards(client.state, { status: 'archived' })[0].id, c.id);
  client.select(c.id);
  client.manage('restore');
  assert(!client.manage('delete'));
  client.manage('prepareDelete');
  const token = client.state.deleteReview.token;
  client.cancelReview();
  assert(!client.manage('delete', token));
  client.manage('prepareDelete');
  assert(client.manage('delete', client.state.deleteReview.token));
  assert(!client.state.cards.some(x => x.id === c.id));
});
