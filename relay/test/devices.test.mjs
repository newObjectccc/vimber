// Real desktop coordinator, mobile clients and loopback transport. Only the
// native CLI calls and device vaults are replaced with in-memory fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRelay } from '../server.mjs';
import { createClient } from '../../app/pocket/src/client.js';
import { host } from '../../app/src/mobile/host.js';
import { link } from '../../app/src/mobile/link.js';
import { newId } from '../../app/src/mobile/wire.js';
import { NEW } from '../../app/src/mobile/attachments.js';

async function until(check) {
  const limit = Date.now() + 7000;
  while (!check()) {
    if (Date.now() > limit) throw Error('Timed out waiting for ' + check);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function setup(t, tabletPermissions = {}, apkStorage) {
  const hostKey = newId(), relay = createRelay({ hostKey });
  relay.server.listen(0, '127.0.0.1');
  await once(relay.server, 'listening');
  const address = 'ws://127.0.0.1:' + relay.server.address().port + '/v1';
  const scope = '/shared', socket = url => new WebSocket(url);
  const devices = ['Android 手机', 'iPad'].map(name => ({
    name, room: newId(), secret: newId(), scope, reply: true, approve: true,
  }));
  Object.assign(devices[1], tabletPermissions);
  const snap = { exists: true, sid: 'session', eventAt: 1 };
  const history = [{ user: false, text: '原始回复' }];
  const replies = [], decisions = [];
  let request;
  const context = {
    local: true, rt: {}, snaps: new Map([['card', snap]]),
    state: { workspaces: [{ path: scope, name: '共享工程' }],
      cards: [{ id: 'card', agent: 'claude', ws: scope, sid: snap.sid, startedAt: 1, title: '原会话' }] },
    statusOf: () => request ? 'waiting' : 'done',
    refresh: async () => {},
    async invoke(name, args) {
      switch (name) {
        case 'pocket_history':
          return { revision: String(snap.eventAt), messages: history };
        case 'pocket_reply':
          replies.push(args);
          history.push({ user: true, text: args.text });
          snap.eventAt++;
          return;
        case 'pocket_requests':
          return request ? [request] : [];
        case 'pocket_decide':
          decisions.push(args);
          request = null;
          return;
        default: throw Error('Unexpected native call ' + name);
      }
    },
  };
  const desktop = host(context, { name: 'Mac', relay: address, hostKey, devices },
    () => {}, options => link({ ...options, socket }));
  const clients = devices.map(({ name, room, secret }) => {
    let value = JSON.stringify({ room, secret, relay: address });
    return createClient({ deviceName: name, socket, local: true, apkStorage,
      vault: { async load() { return value; }, async save(next) { value = next; } } });
  });
  t.after(async () => {
    for (const client of clients) client.close();
    for (const device of devices) desktop.remove(device);
    await relay.close();
  });
  const connection = device => desktop.connections.get(device.room)?.conn;
  await until(() => devices.every(d => connection(d).status === 'waiting'));
  await Promise.all(clients.map(c => c.start()));
  await until(() => clients.every(c => c.state.cards.length === 1));
  for (const client of clients) client.select('card');
  await until(() => clients.every(c => c.state.revision === '1'));
  const ask = async () => {
    request = { id: 'card', token: newId(), command: 'npm test', remaining: 25 };
    await desktop.tick();
    return request.token;
  };
  return { clients, desktop, connection, devices, replies, decisions, ask, context };
}

test('only an opted-in device can pull an offered APK, and revocation stops an in-flight native read', async t => {
  const saved = [], dropped = [];
  const { clients: [phone, tablet], devices, desktop, context } = await setup(t, { reply: false }, {
    async begin() {},
    async write(op, offset, data, hash) { saved.push([offset, data, hash]); },
    async save() { return true; },
    async discard(op) { dropped.push(op); },
  });
  const invoke = context.invoke;
  const apk = { name: 'demo.apk', key: 'visible-offer', size: 4 };
  const chunk = { data: 'UEsDBA==', sha256: '0'.repeat(64) };
  let complete, starts = 0, released = 0;
  context.invoke = async (name, args) => {
    if (name === 'pocket_history' && args.download)
      return { revision: '1', messages: [{ user: false, text: 'demo.apk', apks: [apk] }] };
    if (name === 'pocket_apk_begin') {
      assert.equal(args.item.cwd, '/shared');
      assert.equal(args.key, apk.key);
      return 'handle-' + ++starts;
    }
    if (name === 'pocket_apk_chunk') {
      assert.equal(args.offset, 0);
      if (starts === 1) return new Promise(resolve => { complete = resolve; });
      return chunk;
    }
    if (name === 'pocket_apk_discard') { released++; return; }
    return invoke(name, args);
  };
  const grant = download => desktop.update({ ...devices[1], download });
  const offer = () => tablet.state.messages[0]?.apks?.[0];
  grant(true);
  await until(offer);
  assert(!tablet.state.permissions.reply);
  assert(!phone.state.messages[0].apks);
  await phone.download(offer());
  await tablet.download({ ...offer() });
  assert(!tablet.state.download && !phone.state.download);
  assert.equal(starts, 0);
  await tablet.download(offer());
  await until(() => complete);
  grant(false);
  await until(() => dropped.length && released && !offer());
  complete(chunk);
  assert.deepEqual(saved, []);
  grant(true);
  await until(offer);
  await tablet.download(offer());
  await until(() => tablet.state.download?.stage === 'saved');
  assert.equal(starts, 2);
  assert.deepEqual(saved, [[0, chunk.data, chunk.sha256]]);
  assert.equal(phone.state.network, 'online');
});

test('folder access stays on the granted device and drafts follow the matching project, including after reconnect', async t => {
  const { clients: [phone, tablet], devices, desktop, context } = await setup(t, {
    projectRoot: '/work', manage: true, upload: true,
  });
  const invoke = context.invoke;
  context.agents = () => [{ id: 'claude', available: true }];
  context.invoke = async (name, args) => {
    if (name === 'pocket_folders') return args.path === '/work' ? ['Books'] : [];
    if (name === 'resolve_dir') return args.input;
    return invoke(name, args);
  };
  context.edit = fn => fn();
  context.persist = async () => true;
  context.registerPath = path => context.state.workspaces.push({ path, name: 'Books' });
  await desktop.tick();
  await until(() => tablet.state.agents.length);
  const original = tablet.state.project;
  await assert.rejects(phone.browse(), /Allow adding projects on your Mac/);
  tablet.draft('原会话草稿');
  tablet.begin('claude');
  const file = new File(['test'], 'draft.md');
  assert.equal(tablet.attach([file], NEW), '');
  tablet.draft('原项目新会话');
  const top = await tablet.browse();
  const books = await tablet.browse(top.items[0].id);
  await tablet.openProject({ folder: books.id });
  const second = tablet.state.project;
  assert.notEqual(original, second);
  assert.deepEqual(tablet.state.cards, []);
  assert.deepEqual(tablet.state.attachments, {});
  assert.deepEqual(tablet.state.drafts, {});
  assert.equal(tablet.state.id, null);
  tablet.begin('claude');
  tablet.draft('第二个项目');
  tablet.retry();
  await until(() => tablet.state.network === 'online');
  await tablet.openProject({ target: original });
  assert.equal(tablet.state.drafts[NEW], '原项目新会话');
  assert.equal(tablet.state.drafts.card, '原会话草稿');
  assert.equal(tablet.state.attachments[NEW][0], file);
  await tablet.openProject({ target: second });
  assert.equal(tablet.state.drafts[NEW], '第二个项目');
  assert.deepEqual(tablet.state.attachments, {});
  await desktop.tick();
  assert.deepEqual(phone.state.projects.map(p => p.name), ['共享工程']);
  assert.equal(phone.state.revision, '1');
  assert.equal(phone.state.id, 'card');
  desktop.update({ ...devices[1], projectRoot: undefined, upload: false });
  await until(() => tablet.state.project === original && !tablet.state.projectRoot);
  assert.equal(tablet.state.drafts[NEW], '原项目新会话');
  assert.deepEqual(tablet.state.attachments, {});
  await assert.rejects(tablet.openProject({ target: second }));
  desktop.update(devices[1]);
  await until(() => tablet.state.projects.length === 2);
  await tablet.openProject({ target: second });
  assert.deepEqual(tablet.state.drafts, {}, 'no cached drafts after unsharing a project');
  await tablet.start();
  await until(() => tablet.state.project === second && tablet.state.network === 'online');
  assert.equal(tablet.state.workspace, 'Books');
});

test('phone and tablet replying to one revision produce one CLI turn, preserving the other draft', async t => {
  const { clients, replies } = await setup(t);
  clients.forEach((c, i) => c.draft('回复 ' + i));
  for (const client of clients) assert(client.send());
  await until(() => clients.every(c => !c.state.pending && c.state.revision === '2'));
  assert.equal(replies.length, 1);
  const winner = clients.findIndex(c => !c.state.issues.card);
  assert.notEqual(winner, -1);
  assert.equal(replies[0].text, '回复 ' + winner);
  const other = clients[1 - winner];
  assert(other.state.issues.card?.message);
  assert.equal(other.state.drafts.card, '回复 ' + (1 - winner));
  for (const c of clients) {
    assert.equal(c.state.messages.length, 2);
    assert.equal(c.state.messages[1].text, replies[0].text);
  }
});

test('two devices answering the same permission prompt reach the CLI only once', async t => {
  const { clients, decisions, ask } = await setup(t);
  const token = await ask();
  await until(() => clients.every(c => c.state.request?.token === token));
  assert(clients[0].decide(token, true));
  assert(clients[1].decide(token, false));
  await until(() => clients.every(c => !c.state.request && !c.state.pending));
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].token, token);
  const winner = decisions[0].allow ? 0 : 1;
  assert(clients[winner].state.notice);
  assert(clients[1 - winner].state.issues.card?.message);
});

test('revoking an offline read-only tablet leaves the phone connected and hides future turns', async t => {
  const { clients: [phone, tablet], devices, desktop, connection, replies, ask } =
    await setup(t, { reply: false, approve: false });
  tablet.draft('只读');
  assert(!tablet.send());
  const token = await ask();
  await until(() => phone.state.request?.token === token && tablet.state.cards[0].status === 'waiting');
  assert(!tablet.state.request);
  assert(!tablet.decide(token, true));
  tablet.close();
  await until(() => connection(devices[1]).status === 'waiting');
  desktop.remove(devices[1]);
  assert.equal(desktop.connections.size, 1);
  assert(phone.decide(token, false));
  await until(() => !phone.state.pending && !phone.state.cards[0].reason);
  phone.draft('撤销后的新回复');
  assert(phone.send());
  await until(() => phone.state.revision === '2' && !phone.state.pending);
  assert.equal(replies.length, 1);
  assert.equal(phone.state.messages.at(-1).text, '撤销后的新回复');
  // No revocation frame could reach the tablet. Let it reopen using its old
  // local record, and observe the relay rejecting that channel twice.
  await tablet.start();
  await until(() => tablet.state.network === 'offline');
  tablet.retry();
  await until(() => tablet.state.network === 'offline');
  assert.deepEqual(tablet.state.cards, []);
  assert.deepEqual(tablet.state.messages, []);
  assert.equal(phone.state.network, 'online');
});

test('an active editor survives list overflow, leaving the thread, and reconnecting to a capped project', async t => {
  const { clients: [,phone], desktop, context, devices } = await setup(t, { manage: true, upload: true });
  const original = context.state.cards[0];
  const file = new File(['unsent'], 'draft.txt');
  phone.draft('工作中的草稿');
  assert.equal(phone.attach([file], original.id), '');
  const add = i => context.state.cards.push({ ...original, id: 'extra-' + i, startedAt: 10 + i });
  for (let i = 1; i < 180; i++) add(i);
  await desktop.tick();
  await until(() => phone.state.total === 180);
  add(180);
  await desktop.tick();
  await until(() => phone.state.total === 181);
  assert.equal(phone.state.id, original.id);
  assert.equal(phone.state.cards.length, 180);
  assert.equal(phone.state.drafts.card, '工作中的草稿');
  assert.equal(phone.state.attachments.card[0], file);
  phone.select(null);
  await until(() => desktop.connections.get(devices[1].room).selection === null);
  phone.retry();
  await until(() => phone.state.network === 'online');
  add(181);
  await desktop.tick();
  await until(() => phone.state.total === 182);
  assert(phone.state.cards.some(c => c.id === original.id));
  phone.select(original.id);
  await until(() => phone.state.revision);
  assert.equal(phone.state.attachments.card[0], file);
  assert.equal(phone.state.drafts.card, '工作中的草稿');
  desktop.update({ ...devices[1], upload: false });
  await until(() => !phone.state.permissions.upload);
  assert.deepEqual(phone.state.attachments, {});
  original.sid = 'another-session';
  await desktop.tick();
  await until(() => phone.state.id === null);
  assert.deepEqual(phone.state.drafts, {});
});

test('reconnect queries a dropped receipt on the original device without another CLI call', async t => {
  const { clients: [phone], devices: [device], connection, replies } = await setup(t);
  const wire = connection(device), post = wire.post;
  let dropped;
  wire.post = msg => {
    if (!dropped && msg.type === 'result' && msg.ok) { dropped = msg; return; }
    post(msg);
  };
  phone.draft('只运行一次');
  assert(phone.send());
  await until(() => !!dropped);
  phone.retry();
  await until(() => phone.state.issues.card?.uncertain);
  assert(!phone.send());
  await until(() => !phone.state.issues.card && phone.state.revision === '2');
  assert.equal(replies.length, 1);
  assert.equal(phone.state.drafts.card, undefined);
  assert(!phone.send());
  assert(phone.state.notice?.undo);
  phone.undoDelivery();
  assert.equal(phone.state.drafts.card, '只运行一次');
  assert.equal(replies.length, 1);
});

test('two completions and a failure stay discoverable, with independent phone and tablet read positions', async t => {
  const { clients: [phone, tablet], desktop, context } = await setup(t);
  const first = context.state.cards[0];
  const more = ['android', 'cache', 'query'].map((id, i) => ({
    ...first, id, sid: id + '-private', title: id, status: 'working', agent: i === 2 ? 'grok' : 'codex',
  }));
  context.state.cards.push(...more);
  for (const c of more) context.snaps.set(c.id, { exists: true, sid: c.sid, eventAt: 4 });
  context.statusOf = c => c.status || 'done';
  const invoke = context.invoke;
  context.invoke = (name, args) => name === 'pocket_history' && args.item.id !== 'card' ?
    { revision: 'same', lastReply: 1, messages: [{ user: true, text: 'request' }, { text: 'final' }] } : invoke(name, args);
  await desktop.tick();
  await until(() => [phone, tablet].every(d => d.state.cards.length === 4));
  for (const c of more.slice(0, 2)) Object.assign(c, { status: 'done', completedAt: 5 });
  more[2].status = 'error';
  await desktop.tick();
  const unread = d => d.state.cards.filter(c => c.unread).map(c => c.id);
  await until(() => [phone, tablet].every(d => unread(d).length === 2));
  assert.equal(phone.state.notice.batch, true);
  assert.match(phone.state.notice.text, /3/);
  assert.equal(phone.state.cards.find(c => c.status === 'error').id, 'query');
  assert.equal(phone.state.id, 'card');
  const target = phone.state.cards.find(c => c.id === 'android');
  phone.select('android');
  await until(() => phone.state.historyCompletion === 5);
  assert.deepEqual(unread(phone), ['android', 'cache']);
  phone.readReply(target, 'same', 1);
  assert.deepEqual(unread(phone), ['cache']);
  assert.deepEqual(unread(tablet), ['android', 'cache']);
  assert.equal(more[0].readThrough, undefined);
  // Mac reads both. A second completion on the phone must still be found
  // even if the CLI history revision and status remain unchanged.
  more[0].readThrough = more[1].readThrough = 9;
  await desktop.tick();
  await until(() => phone.state.cards.find(c => c.id === 'cache').unreadOnMac === false);
  assert.deepEqual(unread(phone), ['cache']);
  more[0].completedAt = 7;
  await desktop.tick();
  await until(() => phone.state.historyCompletion === 7);
  phone.readReply(target, 'same', 1);
  assert.deepEqual(unread(phone), ['android', 'cache']);
  phone.retry();
  await until(() => phone.state.revision === 'same' && phone.state.network === 'online');
  assert.deepEqual(unread(phone), ['android', 'cache']);
  assert.deepEqual(unread(tablet), ['android', 'cache']);
});

test('a cold Mac reconnect returns directly to the authorized editor even when the first list omits it', async t => {
  const { clients: [, phone], desktop, context, devices: [, device] } = await setup(t, { manage: true, upload: true });
  const card = context.state.cards[0];
  const file = new File(['unsent'], 'pinned.txt');
  phone.draft('原稿');
  assert.equal(phone.attach([file], card.id), '');
  for (let i = 0; i < 181; i++) context.state.cards.push({ ...card, id: 'n-' + i, startedAt: 50 + i });
  await desktop.tick();
  await until(() => phone.state.total === 182);
  const restart = async () => {
    desktop.connections.get(device.room).conn.stop();
    desktop.connections.delete(device.room);
    await until(() => phone.state.network !== 'online');
    desktop.add(device);
  };
  await restart();
  await until(() => phone.state.network === 'online' && phone.state.revision === '1');
  assert.equal(phone.state.id, card.id);
  assert.equal(phone.state.drafts.card, '原稿');
  assert.equal(phone.state.attachments.card[0], file);
  // A new binding can be hidden outside the window as well. A negative
  // selection response must forget the editor, including its parked files.
  card.sid = 'replacement';
  await restart();
  await until(() => phone.state.network === 'online' && phone.state.id === null && !phone.state.resuming);
  assert.deepEqual(phone.state.drafts, {});
  assert.deepEqual(phone.state.attachments, {});
  card.sid = 'session';
  card.startedAt = 500;
  await desktop.tick();
  await until(() => phone.state.cards[0].id === card.id);
  assert.deepEqual(phone.state.drafts, {});
  assert.deepEqual(phone.state.attachments, {});
});
