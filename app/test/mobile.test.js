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
