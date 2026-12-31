import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { host, sharedCards } from '../src/mobile/host.js';
import { readSettings } from '../src/mobile/settings.js';
import { newId } from '../src/mobile/wire.js';

function setup() {
  const device = { room: newId(), scope: '/project', reply: true, approve: true };
  const card = { id: 'aa', ws: '/project', agent: 'claude', sid: 'session', startedAt: 8, title: '任务' };
  const calls = [], messages = [];
  const context = {
    state: { cards: [card], workspaces: [{ path: '/project', name: 'test' }] },
    snaps: new Map([['aa', { exists: true, sid: 'session', screen: 'private', eventAt: 10 }]]),
    statusOf: () => 'done', rt: {}, refresh: async () => {},
    invoke: async (name, args) => {
      calls.push({ name, args });
      if (name === 'pocket_history') return { messages: [{ text: 'reply' }], revision: 'rev' };
      if (name === 'pocket_requests') return [{ id: 'aa', token: 'only-once', command: 'npm test', remaining: 18 }];
    },
  };
  let handlers;
  const controller = host(context, { devices: [device] }, () => {}, options => {
    handlers = options;
    return { post: msg => messages.push(msg), status: 'online', stop() {}, reconnect() {} };
  });
  const send = msg => handlers.onMessage({ id: 'aa', op: newId(), ...msg });
  const select = () => send({ type: 'select' });
  return { context, card, device, send, select, controller, messages, calls };
}

test('only the authorized project and its ordinary session cards appear', async () => {
  const { context, card, device, controller, messages } = setup();
  for (const other of [{ ws: '/other' }, { cwd: '/elsewhere' }, { kind: 'note' }, { kind: 'markdown' }, { stationRun: 'workflow' },
    { planned: true }, { archivedAt: 3 }, { sid: null }, { agent: 'custom' }]) {
    context.state.cards.push({ ...card, id: newId(), title: 'private', ...other });
  }
  assert.deepEqual(sharedCards(context, device), [card]);
  await controller.tick();
  assert.doesNotMatch(JSON.stringify(messages), /private|\/project|session|only-once/);
  context.state.workspaces.length = 0;
  assert.equal(sharedCards(context, device).length, 0);
});

test('Grok shares bound cards only within the authorized project', () => {
  const { context, card, device } = setup();
  card.agent = 'grok';
  assert.deepEqual(sharedCards(context, device), [card]);
  assert.deepEqual(sharedCards(context, { ...device, scope: '/elsewhere' }), []);
  card.sid = null;
  assert.deepEqual(sharedCards(context, device), []);
});

test('Grok creation requires management access and previews use bound messages only', async () => {
  const { context, card, controller, device, messages, calls, send } = setup();
  card.agent = 'grok';
  context.agents = () => [{ id: 'grok', available: true }];
  context.statusOf = () => 'working';
  await controller.tick();
  assert.deepEqual(messages.find(m => m.type === 'list').agents, []);
  controller.update({ ...device, manage: true });
  await send({ type: 'select', stream: true });
  await controller.stream();
  assert.deepEqual(messages.filter(m => m.type === 'list').at(-1).agents, ['grok']);
  assert(calls.some(c => c.name === 'pocket_history' && c.args.item.sid === card.sid));
  assert(!calls.some(c => c.name === 'pocket_frame'));
  assert(!messages.some(m => m.type === 'stream'));
});

test('Grok shares a bound retry count and recovery hint, never the raw error or a different session', async () => {
  const { context, card, controller, messages, send, select, calls } = setup();
  card.agent = 'grok';
  const snap = context.snaps.get(card.id);
  const latest = async () => {
    await controller.tick();
    return messages.filter(m => m.type === 'list').at(-1).cards[0];
  };
  context.statusOf = () => 'working';
  snap.event = 'task_started';
  snap.hook = { networkRetry: 4, reason: 'private URL' };
  assert.equal((await latest()).networkRetry, 4);
  snap.hook.networkRetry = 5;
  assert.equal((await latest()).networkRetry, 5);
  for (const invalid of ['private', -1, 0, 1.5, 10000]) {
    snap.hook.networkRetry = invalid;
    assert.equal((await latest()).networkRetry, undefined);
  }
  snap.hook.networkRetry = 6;
  snap.sid = 'other';
  assert.equal((await latest()).networkRetry, undefined);
  snap.event = 'StopFailure';
  snap.hook = { error: 'network_error', message: 'private URL' };
  context.statusOf = () => 'error';
  assert.equal((await latest()).connectionFailed, undefined);
  snap.sid = card.sid;
  const entry = await latest();
  assert.equal(entry.connectionFailed, true);
  assert.match(entry.reason, /检查 Mac 网络或代理/);
  await select();
  await send({ type: 'reply', text: 'retry', revision: 'rev' });
  assert.ok(!calls.some(c => c.name === 'pocket_reply'));
  assert.doesNotMatch(JSON.stringify(messages), /private/);
  snap.warning = 'unverified';
  assert.equal((await latest()).connectionFailed, undefined);
  snap.warning = null;
  card.agent = 'codex';
  assert.equal((await latest()).connectionFailed, undefined);
});

test('Grok interrupted and failed turns need a local check before mobile reply', async () => {
  for (const status of ['error', 'interrupted', 'done']) {
    const { context, card, controller, messages } = setup();
    card.agent = 'grok';
    context.statusOf = () => status;
    await controller.tick();
    const entry = messages.find(m => m.type === 'list').cards[0];
    if (status === 'done') assert.equal(entry.reason, '');
    else assert.match(entry.reason, /核对 Grok 输入/);
  }
});

test('send resolves trusted Mac context, does not trust remote paths, and submits once', async () => {
  const { send, select, calls, messages, device } = setup();
  await select();
  const action = { op: newId(), type: 'reply', revision: 'rev', text: 'hello', cwd: '/elsewhere', fresh: true };
  await Promise.all([send(action), send(action)]);
  await send({ ...action, op: newId() });
  const deliveries = calls.filter(c => c.name === 'pocket_reply');
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].args.item.cwd, device.scope);
  assert.equal(deliveries[0].args.item.sid, 'session');
  assert.equal(messages.filter(m => m.ok).length, 1);
});

test('read only, attached, superseded and out-of-scope operations fail closed', async () => {
  for (const mutate of [
    s => { s.device.reply = false; }, s => { s.card.sid = 'new'; }, s => { s.card.startedAt++; },
    s => { s.card.ws = '/moved'; }, s => { s.context.rt.view = { id: 'aa' }; },
    s => { s.context.statusOf = () => 'working'; }, s => s.controller.remove(s.device),
  ]) {
    const s = setup();
    await s.select();
    mutate(s);
    await s.send({ type: 'reply', revision: 'rev', text: 'hello' });
    assert.ok(!s.calls.some(c => c.name === 'pocket_reply'));
  }
});

test('permission is bound to an open card and an explicit current single-use request', async () => {
  const s = setup();
  await s.controller.tick();
  await s.select();
  const ask = token => s.send({ type: 'decide', token, allow: true });
  await ask('old');
  s.device.approve = false;
  await ask('only-once');
  s.device.approve = true;
  assert.equal(s.calls.filter(c => c.name === 'pocket_decide').length, 0);
  await Promise.all([ask('only-once'), ask('only-once')]);
  assert.equal(s.calls.filter(c => c.name === 'pocket_decide').length, 1);
});

test('a late history response cannot be sent after revocation or removal', async () => {
  const s = setup();
  let resolve;
  s.context.invoke = () => new Promise(r => { resolve = r; });
  const pending = s.select();
  s.context.state.cards = [];
  resolve({ messages: [{text: 'private'}] });
  await pending;
  assert.doesNotMatch(JSON.stringify(s.messages), /private/);
});

test('offline selection is scoped to the same conversation even after a card is reused', async () => {
  const s = setup();
  await s.controller.tick();
  const first = s.messages.find(m => m.type === 'list').cards[0];
  assert.ok(first.tag && !first.tag.includes(s.card.sid));
  s.card.sid = 'a-different-session';
  await s.send({ type: 'select', tag: first.tag });
  assert.equal(s.messages.at(-1).type, 'removed');
  assert(!s.calls.some(c => c.name === 'pocket_history'));
});

test('invalid stored devices never give a partial or implicit grant', () => {
  const d = { name: 'iPad', scope: '/工程', room: newId(), secret: newId(), reply: true, approve: false, at: Date.now() };
  const config = { v: 1, name: 'Mac', relay: 'wss://relay.example.com/v1', hostKey: newId(), devices: [d] };
  assert.deepEqual(readSettings(JSON.stringify(config)), config);
  assert.equal(readSettings(null).devices.length, 0);
  for (const devices of [[d, d], [{...d, approve: 'false'}], [{...d, scope: ''}], [{...d, secret: 'broken'}]]) {
    assert.throws(() => readSettings(JSON.stringify({ ...config, devices })));
  }
  const local = JSON.stringify({ ...config, relay: 'ws://127.0.0.1:18888/v1' });
  assert.throws(() => readSettings(local));
  assert.equal(readSettings(local, true).name, 'Mac');
});

test('bounded session lists prefer the selection and matching draft tags, never replaced grants', async () => {
  const { context, card, controller, messages, send, select } = setup();
  const current = () => messages.filter(m => m.type === 'list').at(-1);
  await select();
  const tag = current().cards[0].tag;
  for (let i = 0; i < 180; i++) context.state.cards.push({ ...card, id: 'new-' + i, startedAt: 20 + i });
  await controller.tick();
  assert.equal(current().total, 181);
  assert.equal(current().cards.length, 180);
  assert.equal(current().cards.at(-1).id, card.id);
  assert.equal(current().cards[0].id, 'new-179');
  await send({ type: 'select', id: null, keep: [tag] });
  assert.equal(current().cards.at(-1).id, card.id);
  card.sid = 'rebound';
  await controller.tick();
  assert(!current().cards.some(c => c.id === card.id));
  assert.equal(current().cards.at(-1).id, 'new-0');
  card.ws = '/different';
  await send({ type: 'select', keep: [tag] });
  await controller.tick();
  assert.equal(current().total, 180);
  assert(!current().cards.some(c => c.id === card.id));
});

test('a full packet still keeps the active thread with escaped titles and archive pressure', async () => {
  const { context, controller, card, device, messages, select, send } = setup();
  controller.update({ ...device, manage: true, erase: true });
  await select();
  card.title = '\x01'.repeat(120);
  card.branch = '\x02'.repeat(80);
  const others = Array.from({ length: 179 }, (_, i) => ({ ...card, id: 't-' + i, startedAt: i + 11 }));
  context.state.cards.push(...others);
  context.state.archive = others.map(c => ({ ...c, id: 'old-' + c.id, archivedAt: 1234 }));
  await controller.tick();
  const current = messages.filter(m => m.type === 'list').at(-1);
  assert.equal(current.archivedTotal, 179);
  assert(current.archived.length < 120);
  assert.equal(current.cards.at(-1).id, card.id);
  assert(Buffer.byteLength(JSON.stringify(current)) <= 350 * 1024);
  const archivedId = context.state.archive.at(-1).id;
  await send({ type: 'select', id: archivedId });
  const next = messages.filter(m => m.type === 'list').at(-1);
  assert(next.archived.some(c => c.id === archivedId));
  assert(Buffer.byteLength(JSON.stringify(next)) <= 350 * 1024);
});

test('receipt lookups never submit, follow rebindings or cross projects, and expire with the replay window', async () => {
  const { controller, device, messages, calls, card, send, select } = setup();
  await select();
  const { project, cards } = messages.find(m => m.type === 'list');
  const tag = cards[0].tag, op = newId();
  await send({ type: 'reply', tag, project, op, revision: 'rev', text: '仅此一次' });
  const lookup = async (extra = {}) => {
    const before = messages.length;
    await send({ type: 'receipt', tag, project, op, ...extra });
    return messages.slice(before).find(m => m.type === 'result');
  };
  assert((await lookup()).ok);
  assert(!(await lookup({ id: 'not-the-original' })));
  assert(!(await lookup({ project: 'different' })));
  assert(!(await lookup({ tag: 'replaced' })));
  assert(!(await lookup({ op: newId() })));
  const s = controller.connections.get(device.room);
  assert(!JSON.stringify(s.seen.get(op)).includes('仅此一次'));
  card.sid = 'another';
  assert(!(await lookup()));
  card.sid = 'session';
  controller.update({ ...device, reply: false });
  assert(!(await lookup()));
  controller.update(device);
  for (let i = 0; i < 256; i++) await send({ type: 'reply', id: 'unknown' });
  assert.equal(s.seen.size, 256);
  assert(!(await lookup()));
  assert.equal(calls.filter(c => c.name === 'pocket_reply').length, 1);
});

test('late Mac history cannot satisfy a newer completion and a new finish forces a fresh read', async () => {
  const { context, card, select, controller, messages, device } = setup();
  device.approve = false;
  card.completedAt = 11;
  let release;
  context.invoke = async name => {
    assert.equal(name, 'pocket_history');
    return new Promise(resolve => { release = resolve; });
  };
  const request = select();
  assert.ok(release);
  card.completedAt = 12;
  release({ revision: 'old', messages: [{ text: 'old' }], lastReply: 0 });
  await request;
  assert.ok(!messages.some(m => m.type === 'history'));
  const known = [];
  context.invoke = async (name, args) => {
    known.push(args.known);
    return { revision: 'new', messages: [{ text: 'final' }], lastReply: 0 };
  };
  await controller.tick();
  card.completedAt = 13;
  await controller.tick();
  const history = messages.filter(m => m.type === 'history');
  assert.deepEqual(history.map(m => [m.completedAt, m.lastReply]), [[12, 0], [13, 0]]);
  assert.deepEqual(known, [null, null]);
});

test('Pocket distinguishes an actionable approval, a Mac question, and a nonzero exit', async () => {
  const { context, device, controller, messages } = setup();
  context.statusOf = () => 'waiting';
  const snap = context.snaps.get('aa');
  snap.pendingQuestions = 1;
  const current = () => messages.filter(m => m.type === 'list').at(-1).cards[0];
  await controller.tick();
  assert.equal(current().approval, true);
  assert.equal(current().needsMac, undefined);
  device.approve = false;
  context.statusOf = () => 'working';
  await controller.tick();
  assert.equal(current().needsMac, true);
  assert.equal(current().approval, false);
  delete snap.pendingQuestions;
  context.statusOf = () => 'exited';
  snap.exitCode = 0;
  await controller.tick();
  assert.equal(current().failedExit, undefined);
  snap.exitCode = 2;
  await controller.tick();
  assert.equal(current().failedExit, true);
});
