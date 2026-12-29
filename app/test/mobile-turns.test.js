import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { host } from '../src/mobile/host.js';
import { access, readSettings } from '../src/mobile/settings.js';
import { newId } from '../src/mobile/wire.js';
import { builtinAgents } from '../src/agent-status.js';
import { demoClient } from '../pocket/src/demo.js';

async function fixture(t, agent = 'codex', grants = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: 10000 });
  const card = { id: 'cc', agent, ws: '/code', sid: 'original', startedAt: 50, title: 'Example' };
  const device = { name: 'Pocket', room: newId(), secret: newId(), at: 100, scope: card.ws,
    reply: true, approve: false, interrupt: true, ...grants };
  const state = { cards: [card], workspaces: [{ path: card.ws, name: 'code' }] };
  const snap = { eventAt: 9999, exists: true, sid: card.sid };
  const calls = [], out = [], peers = new Map();
  const record = { status: 'working', data: { revision: 'r1', turn: 'local-only', messages: [{ text: 'original', user: true }] } };
  const ctx = { state, rt: {}, snaps: new Map([[card.id, snap]]), statusOf: () => record.status,
    refresh: async () => {},
    async invoke(name, args) {
      calls.push({ name, ...args });
      if (record.intercept) await record.intercept(name, args);
      if (name === 'pocket_history') return args.known === record.data.revision ? null : record.data;
      if (name === 'pocket_requests') return record.approvals || [];
      if (name === 'pocket_turn' && args.intent !== 'queue') return 'stopped-revision';
      if (name === 'pocket_begin') return 'staged-file';
    } };
  const hub = host(ctx, { devices: [device] }, () => {}, handlers => {
    const messages = handlers.room === device.room ? out : [];
    const conn = { status: 'online', post: m => messages.push(m), stop() {}, reconnect() { throw Error('unexpected transport error'); } };
    peers.set(handlers.room, { ...handlers, messages, conn });
    return conn;
  });
  const tick = async (ms = 1000) => {
    t.mock.timers.tick(ms);
    await hub.tick();
    await settle();
    await hub.tick();
    await settle();
  };
  const peer = peers.get(device.room);
  const latest = type => out.findLast(m => m.type === type);
  const send = async (type, body = {}) => {
    const list = latest('list'), history = latest('history');
    const packet = { id: card.id, op: newId(), tag: list?.cards[0]?.tag, project: list?.project,
      revision: history?.revision, turn: history?.turn, type, ...body };
    await peer.onMessage(packet);
    await settle();
    return out.findLast(m => m.op === packet.op);
  };
  const queue = text => send('queue', { text });
  const change = (status, revision, turn = 'local-only', text = 'original') => {
    record.status = status;
    snap.eventAt = Date.now();
    record.data = { revision, turn, messages: [{ text, user: true }] };
  };
  const replies = () => calls.filter(c => c.name === 'pocket_reply');
  const actions = () => calls.filter(c => c.name === 'pocket_turn');
  await tick();
  await send('select');
  return { hub, ctx, card, device, snap, record, calls, out, peer, peers, latest, send, queue, change, replies, actions, tick };
}

test('interrupt requires a new explicit grant and a boolean in Keychain', () => {
  assert(!access({ reply: true }).interrupt);
  assert(!access({ reply: false, interrupt: true }).interrupt);
  assert(!access({ reply: true, interrupt: 'true' }).interrupt);
  const d = { name: 'phone', scope: '/code', room: newId(), secret: newId(), at: 1, reply: true, approve: false };
  const settings = JSON.stringify({ v: 1, name: 'Mac', relay: 'wss://relay.example.org/v1', hostKey: newId(), devices: [d] });
  assert(!access(readSettings(settings).devices[0]).interrupt);
  assert.throws(() => readSettings(settings.replace('"reply":true', '"reply":true,"interrupt":"true"')));
});

for (const agent of builtinAgents) test(agent + ' uses the bound turn across streaming revisions and only one priority send', async t => {
  const f = await fixture(t, agent);
  const { turn, revision } = f.latest('history');
  assert(turn);
  assert(!JSON.stringify(f.out).includes('local-only'));
  f.change('working', 'r2');
  await f.tick();
  assert.equal(f.latest('history').turn, turn);
  const op = newId();
  assert((await f.send('now', { text: 'urgent', op, turn, revision })).ok);
  assert.deepEqual(f.actions().map(a => [a.intent, a.turn]), [['now', 'local-only']]);
  assert.deepEqual(f.replies().map(r => [r.text, r.item.sid, r.revision]), [['urgent', 'original', 'stopped-revision']]);
  assert((await f.send('now', { text: 'again', op })).uncertain);
  assert.equal(f.replies().length, 1);
  assert(!f.calls.some(c => c.name === 'pocket_stop'));
});

test('old pairings can queue but cannot interrupt, even by forging the action', async t => {
  const f = await fixture(t, 'pi', { interrupt: undefined });
  assert((await f.send('pause', { text: '' })).error);
  assert((await f.send('now', { text: 'bypass' })).error);
  assert((await f.queue('later')).ok);
  assert.deepEqual(f.actions().map(a => a.intent), ['queue']);
  f.hub.update({ ...f.device, reply: false });
  assert((await f.queue('not allowed')).error);
  f.change('done', 'latest');
  await f.tick();
  assert.equal(f.replies().length, 0);
  assert(!f.latest('list').cards[0].queued);
});

test('a late confirmation cannot interrupt a new turn, project, tag or launch', async t => {
  const f = await fixture(t);
  const turn = f.latest('history').turn;
  f.change('working', 'r2', 'next');
  await f.tick();
  for (const body of [{ turn }, { turn: null }, { tag: newId() }, { project: null }, { project: newId() }])
    assert((await f.send('pause', { ...body, text: '' })).error);
  f.card.startedAt += 10;
  assert((await f.send('now', { text: 'no' })).error);
  assert.equal(f.actions().length, 0);
});

test('approval, questions, attached terminals and offline sessions cannot receive interrupt keys', async t => {
  const f = await fixture(t, 'claude', { approve: true });
  f.record.approvals = [{ id: f.card.id, token: 'approve' }];
  await f.tick();
  assert((await f.queue('no')).error);
  f.record.approvals = [];
  await f.tick();
  for (const bad of [{ inputMode: 'question' }, { pendingQuestions: 2 }, { warning: 'unknown' },
    { event: 'UiPrompt' }, { event: 'PermissionRequest' }, { exists: false }, { dead: true }, { sid: 'new' }]) {
    const old = { ...f.snap };
    Object.assign(f.snap, bad);
    assert((await f.send('pause', { text: '' })).error);
    for (const key in bad) delete f.snap[key];
    Object.assign(f.snap, old);
  }
  f.ctx.rt.view = { id: f.card.id };
  assert((await f.send('now', { text: 'no' })).error);
  assert.equal(f.actions().length, 0);
  assert((await f.queue('when detached')).ok);
  f.change('done', 'r2');
  await f.tick();
  assert.equal(f.replies().length, 0);
  f.ctx.rt.view = null;
  await f.tick();
  assert.equal(f.replies().length, 1);
});

test('a pending approval blocks dispatch but the owner can still withdraw a prompt', async t => {
  const f = await fixture(t, 'claude', { approve: true });
  assert((await f.queue('edit later')).ok);
  const key = f.latest('queue').queue.items[0].key;
  f.record.approvals = [{ id: f.card.id, token: 'approve' }];
  f.change('done', 'r2');
  await f.tick();
  assert(f.latest('approval').request);
  assert.equal(f.replies().length, 0);
  assert.equal((await f.send('unqueue', { key, recover: true })).recovered, 'edit later');
  assert.equal(f.latest('queue').queue, null);
  f.record.approvals = [];
  await f.tick();
  assert.equal(f.replies().length, 0);
  assert(!f.calls.some(c => c.name === 'pocket_decide'));
});

test('upload permission revocation discards queued files without submitting a partial message', async t => {
  const f = await fixture(t, 'pi', { upload: true });
  const op = newId();
  assert.equal((await f.send('beginUpload', { op, intent: 'queue', files: [{ name: 'sample.txt', size: 1 }] })).type, 'received');
  assert((await f.send('queue', { text: 'review file', op, upload: true })).ok);
  assert.equal(f.latest('queue').queue.items[0].files, 1);
  f.hub.update({ ...f.device, upload: false });
  f.change('done', 'finish');
  await f.tick();
  assert.equal(f.replies().length, 0);
  assert.equal(f.latest('queue').queue, null);
  assert.deepEqual(f.calls.filter(c => c.name === 'pocket_discard').map(c => c.handle), ['staged-file']);
});

for (const risk of ['approval', 'revoked', 'attached', 'replacement', 'new work']) test('recheck before draining after ' + risk, async t => {
  const f = await fixture(t);
  assert((await f.queue('hold')).ok);
  f.change('done', 'finish');
  f.record.intercept = name => {
    if (name !== 'pocket_history') return;
    f.record.intercept = null;
    if (risk === 'approval') f.snap.pendingQuestions = 1;
    if (risk === 'revoked') f.hub.update({ ...f.device, reply: false });
    if (risk === 'attached') f.ctx.rt.view = { id: f.card.id };
    if (risk === 'replacement') f.card.startedAt += 1;
    if (risk === 'new work') f.record.status = 'working';
  };
  await f.tick();
  assert.equal(f.replies().length, 0);
});

test('the Mac drains in order while the phone is offline, only after confirming the previous message', async t => {
  const f = await fixture(t);
  for (const text of ['one', 'two']) assert((await f.queue(text)).ok);
  f.peer.conn.status = 'offline';
  f.peer.onState('offline');
  f.change('working', 'r2');
  await f.tick();
  assert.equal(f.replies().length, 0);
  f.change('done', 'finish');
  await f.tick();
  await f.tick();
  assert.deepEqual(f.replies().map(r => r.text), ['one']);
  f.change('working', 'new', 'next-turn', 'one');
  await f.tick();
  await f.tick();
  assert.equal(f.replies().length, 1);
  f.change('done', 'again', 'next-turn', 'one');
  await f.tick();
  await f.tick();
  assert.deepEqual(f.replies().map(r => [r.text, r.revision]), [['one', 'finish'], ['two', 'again']]);
  assert(!JSON.stringify(f.ctx.state).includes('one'));
});

test('a second phone cannot see, delete or preempt another device’s queued draft', async t => {
  const f = await fixture(t);
  const result = await f.queue('personal draft');
  const other = { ...f.device, room: newId(), secret: newId() };
  f.hub.add(other);
  const p = f.peers.get(other.room);
  await f.tick();
  const { cards, project } = p.messages.find(m => m.type === 'list');
  const { id, tag } = cards[0];
  await p.onMessage({ type: 'select', id, tag, project });
  const { turn } = p.messages.find(m => m.type === 'history');
  for (const type of ['unqueue', 'now', 'pause', 'queue']) {
    const op = newId();
    await p.onMessage({ type, turn, project, tag, id, op, key: result.op, text: type === 'pause' ? '' : 'other' });
    assert(p.messages.find(m => m.op === op).error);
  }
  assert(!JSON.stringify(p.messages).includes('personal draft'));
  assert.equal(f.latest('queue').queue.items[0].text, 'personal draft');
});

test('pausing holds queued prompts until explicit resume and preserves ordering', async t => {
  const f = await fixture(t);
  const one = await f.queue('one');
  await f.queue('two');
  assert((await f.send('pause', { text: '' })).ok);
  f.change('interrupted', 'stopped-revision');
  await f.tick();
  assert(f.latest('queue').queue.reason);
  assert.equal(f.replies().length, 0);
  assert((await f.send('resumeQueue', { key: one.op })).ok);
  await f.tick();
  assert.deepEqual(f.replies().map(r => r.text), ['one']);
});

test('priority goes first and does not lose a pending follow-up', async t => {
  const f = await fixture(t);
  await f.queue('next');
  assert((await f.send('now', { text: 'first' })).ok);
  f.change('interrupted', 'stop');
  await f.tick();
  assert.equal(f.replies().length, 1);
  f.change('working', 'progress', 'new', 'first');
  await f.tick();
  f.change('done', 'final', 'new', 'first');
  await f.tick();
  assert.deepEqual(f.replies().map(r => r.text), ['first', 'next']);
});

test('a failed or uncertain send cannot automatically replay and its text can be recovered', async t => {
  const f = await fixture(t);
  const item = await f.queue('retain this');
  f.record.intercept = name => { if (name === 'pocket_reply') throw { uncertain: true }; };
  f.change('done', 'done');
  await f.tick();
  await f.tick();
  assert(f.latest('queue').queue.items[0].failed);
  assert((await f.send('resumeQueue', { key: item.op })).error);
  assert.equal((await f.send('unqueue', { key: item.op, recover: true })).recovered, 'retain this');
  await f.tick();
  assert.equal(f.replies().length, 1);
});

test('queue cap, cancel, expiration and identity changes fail closed', async t => {
  const f = await fixture(t);
  for (let i = 0; i < 5; i++) assert((await f.queue('item ' + i)).ok);
  assert((await f.queue('extra')).error);
  const key = f.latest('queue').queue.items[0].key;
  assert((await f.send('unqueue', { key, recover: true })).recovered === 'item 0');
  assert((await f.send('unqueue', { key })).error);
  await f.tick(6 * 3600 * 1000);
  assert(f.latest('queue').queue.items.every(i => i.failed));
  f.change('done', 'r2');
  await f.tick();
  assert.equal(f.replies().length, 0);
  f.card.sid = 'replacement';
  await f.tick();
  assert(!f.latest('list').cards[0].queued);
});

for (const change of ['revoked', 'replaced', 'approval', 'attached']) test('recheck after interrupt if ' + change, async t => {
  const f = await fixture(t);
  f.record.intercept = name => {
    if (name !== 'pocket_turn') return;
    if (change === 'revoked') f.hub.update({ ...f.device, interrupt: false });
    if (change === 'replaced') f.card.sid = 'other';
    if (change === 'approval') f.snap.pendingQuestions = 1;
    if (change === 'attached') f.ctx.rt.view = { id: f.card.id };
  };
  assert((await f.send('now', { text: 'urgent' })).error);
  assert.equal(f.replies().length, 0);
});

test('an intervening desktop turn never consumes a queued message silently', async t => {
  const f = await fixture(t);
  assert((await f.queue('hold')).ok);
  f.change('done', 'r2', 'different', 'from Mac');
  await f.tick();
  assert(f.latest('queue').queue.reason);
  await f.tick();
  assert.equal(f.replies().length, 0);
});

test('demo stops streaming without discarding edits and models the queue lifecycle', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = demoClient(() => {}, () => {});
  const id = client.state.cards.find(c => c.status === 'working').id;
  client.select(id);
  client.draft('one');
  assert(client.control('queue'));
  client.draft('keep');
  assert(client.control('pause'));
  assert.equal(client.state.drafts[id], 'keep');
  assert(client.state.queue.reason);
  assert.equal(client.send(), false);
  t.mock.timers.tick(16000);
  assert(client.control('resumeQueue'));
  assert.equal(client.state.messages.at(-1).text, 'one');
  assert(client.control('now'));
  t.mock.timers.tick(3000);
  assert.equal(client.state.messages.filter(m => m.user && m.text === 'keep').length, 1);
  assert.equal(client.state.cards.find(c => c.id === id).status, 'done');
  client.close();
});
