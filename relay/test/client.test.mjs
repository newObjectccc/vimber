// Actual mobile client, real WebSocket frames, loopback relay and a scripted
// desktop. No model credentials, user workspaces or external services.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRelay } from '../server.mjs';
import { createClient } from '../../app/pocket/src/client.js';
import { link } from '../../app/src/mobile/link.js';
import { newId } from '../../app/src/mobile/wire.js';

async function until(check) {
  const limit = Date.now() + 7000;
  while (!check()) {
    if (Date.now() > limit) throw Error('Timed out waiting for ' + check);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
async function setup(t) {
  const hostKey = newId(), relay = createRelay({ hostKey });
  relay.server.listen(0, '127.0.0.1');
  await once(relay.server, 'listening');
  const address = 'ws://127.0.0.1:' + relay.server.address().port + '/v1';
  const credentials = { room: newId(), secret: newId(), relay: address };
  const seen = [];
  const transport = { socket: url => new WebSocket(url), local: true };
  const desktop = link({ ...transport, ...credentials, hostKey, onMessage: packet => seen.push(packet) });
  let saved = JSON.stringify(credentials);
  const client = createClient({ ...transport, deviceName: 'Android 平板',
    vault: { async load() { return saved; }, async save(value) { saved = value; } } });
  t.after(async () => { client.close(); desktop.stop(); await relay.close(); });
  await until(() => desktop.status === 'waiting');
  await client.start();
  const state = () => client.state;
  await until(() => state().network === 'online');
  const post = (type, body) => desktop.post({ type, id: 'card', ...body });
  const publish = (tag = 'first', rights = true) => post('list', {
    workspace: '工程', permissions: { reply: rights, approve: rights }, name: 'Mac', total: 1,
    cards: [{ id: 'card', tag, title: '当前会话', agent: 'claude', status: 'done', reason: '' }],
  });
  const history = (revision, text = '继续') => post('history', {
    revision, messages: [{ user: true, text }, { user: false, text: '原始答复' }],
  });
  publish();
  await until(() => state().cards.length === 1);
  client.select('card');
  await until(() => seen[0]?.type === 'select');
  assert.equal(seen[0].tag, 'first');
  history('one');
  await until(() => state().revision === 'one');
  return { client, state, desktop, publish, history, post, seen, saved: () => saved };
}

test('same conversation keeps drafts across reconnects, replacement cannot inherit them', async t => {
  const { client, state, publish, history, seen, post, saved } = await setup(t);
  client.draft('只给原会话');
  client.retry();
  assert.equal(client.send(), false);
  await until(() => seen.filter(m => m.type === 'select').length === 2);
  publish();
  history('two');
  await until(() => state().revision === 'two');
  assert.equal(state().drafts.card, '只给原会话');
  assert.equal(state().previews.card, '原始答复');
  publish('replaced');
  await until(() => state().id === null);
  assert.deepEqual(state().drafts, {});
  assert.deepEqual(state().messages, []);
  assert.deepEqual(state().previews, {});
  assert.equal(seen.some(m => m.type === 'reply'), false);
  post('revoked');
  await until(() => state().stage === 'start');
  assert.equal(saved(), null);
  assert.deepEqual(state().cards, []);
});

test('unknown delivery requires manual acknowledgement, no retries send messages', async t => {
  const { client, state, publish, history, seen } = await setup(t);
  client.draft('不要自动重试');
  assert(client.send());
  assert(!client.send());
  await until(() => seen.some(m => m.type === 'reply'));
  client.retry();
  await until(() => state().issues.card?.uncertain && state().network === 'online');
  publish();
  history('two', '不要自动重试');
  await until(() => state().revision === 'two');
  assert(!client.send());
  assert.equal(seen.filter(m => m.type === 'reply').length, 1);
  assert.equal(state().drafts.card, '不要自动重试');
  client.acknowledge();
  assert(!client.send(), 'a generic dismiss cannot decide whether a submission arrived');
  const op = state().issues.card.delivery.op;
  client.resolveDelivery('different', 'edit');
  assert(!client.send());
  client.resolveDelivery(op, 'delivered');
  assert(!state().issues.card);
  assert(!state().drafts.card);
  assert(!client.send());
  client.undoDelivery();
  assert.equal(state().drafts.card, '不要自动重试');
  assert.equal(seen.filter(m => m.type === 'reply').length, 1);
});

test('not delivered returns to editing without sending or accepting a stale receipt', async t => {
  const { client, state, seen, post } = await setup(t);
  client.draft('先核对原会话');
  assert(client.send());
  const op = state().pending.op;
  post('result', { op, uncertain: true });
  await until(() => state().issues.card?.uncertain);
  assert(!client.send());
  client.resolveDelivery(op, 'edit');
  assert.equal(state().drafts.card, '先核对原会话');
  client.draft('修改后的第二条');
  post('result', { op, ok: true });
  post('approval', { request: { token: 'after' } });
  await until(() => state().request);
  assert(!state().issues.card);
  assert.equal(state().drafts.card, '修改后的第二条');
  assert.equal(seen.filter(m => m.type === 'reply').length, 1);
});

test('resolving a lost upload only removes the original files and leaves later edits intact', async t => {
  const { client, state, post } = await setup(t);
  post('list', { permissions: { reply: true, upload: true }, cards: state().cards, total: 1 });
  await until(() => state().permissions.upload);
  const first = new File(['original'], 'a.txt'), next = new File(['later'], 'a.txt');
  client.draft('第一条');
  assert.equal(client.attach([first], 'card'), '');
  assert(client.send());
  const op = state().pending.op;
  post('result', { op, uncertain: true });
  await until(() => state().issues.card?.uncertain);
  client.draft('下一条');
  assert.equal(client.attach([first, next], 'card'), '');
  post('result', { op, ok: true });
  await until(() => !state().issues.card);
  assert.equal(state().drafts.card, '下一条');
  assert.deepEqual(state().attachments.card, [next]);
  assert.equal(state().attachments.card[0], next);
  client.undoDelivery();
  assert.equal(state().attachments.card[0], first);
  assert.equal(state().attachments.card[1], next);
  client.draft('保留我的改动');
  client.undoDelivery();
  assert.equal(state().drafts.card, '保留我的改动');
});

test('an identical earlier message cannot acknowledge a new send on the old revision', async t => {
  const { client, state, post, history, seen } = await setup(t);
  client.draft('继续');
  assert(client.send());
  client.draft('下一条草稿');
  await until(() => seen.some(m => m.type === 'reply'));
  post('result', { ok: true, op: state().pending.op });
  await until(() => !state().pending);
  assert.equal(state().outgoing.card, '继续');
  history('one');
  post('approval', { request: { token: 'pause' } });
  await until(() => state().request);
  assert.equal(state().outgoing.card, '继续');
  assert.equal(state().drafts.card, '下一条草稿');
  history('two');
  await until(() => state().revision === 'two');
  assert(!state().outgoing.card);
});

test('one-time decisions require a live token and a late result cannot clear the next prompt', async t => {
  const { client, state, post, publish, seen } = await setup(t);
  post('approval', { request: { token: 'first' } });
  await until(() => state().request);
  assert(!client.decide('different', true));
  assert(client.decide('first', false));
  assert(!client.decide('first', true));
  await until(() => seen.some(m => m.type === 'decide'));
  post('approval', { request: { token: 'second' } });
  post('result', { ok: true, op: state().pending.op });
  await until(() => !state().pending);
  assert.equal(state().request.token, 'second');
  publish('first', false);
  await until(() => !state().permissions.reply);
  assert(!client.decide('second', true));
  post('approval', { request: null });
  await until(() => !state().request);
  client.draft('只读');
  assert(!client.send());
  assert.equal(seen.filter(m => m.type === 'decide').length, 1);
});

test('vault not accessible or malformed requires explicit recovery, never speculative pairing', async () => {
  for (const raw of [null, '{}', '{', undefined]) {
    const client = createClient({
      vault: { async load() { if (raw === undefined) throw Error('locked'); return raw; }, async save() {} },
      socket: () => { assert.fail('must not connect'); },
    });
    await client.start();
    assert.equal(client.state.stage, raw === null ? 'start' : 'locked');
    await client.remove();
    assert.equal(client.state.stage, 'start');
    client.pair('invalid');
    assert.equal(client.state.stage, 'start');
    assert(client.state.error);
    client.close();
  }
});

test('a truncated legacy list suspends an editor until its exact identity is offered again', async t => {
  const { client, state, post } = await setup(t);
  const list = (cards, total, upload = true, reply = true) => post('list', {
    permissions: { reply, upload }, cards, total, name: 'Mac', workspace: '工程',
  });
  const original = state().cards[0];
  const recent = [{ ...original, id: 'other', tag: 'other-tag' }];
  list([original], 1);
  await until(() => state().permissions.upload);
  client.draft('保留文字');
  const file = new File(['payload'], 'file.txt');
  assert.equal(client.attach([file], 'card'), '');
  const omit = async () => {
    list(recent, 2);
    await until(() => state().cards[0].id === 'other');
    assert(!client.send());
    assert.deepEqual(state().drafts, {});
    assert.deepEqual(state().attachments, {});
  };
  const recover = async (card = original) => {
    list([card], 1);
    await until(() => state().cards[0].id === 'card');
  };
  await omit();
  await recover();
  assert.equal(state().drafts.card, '保留文字');
  assert.equal(state().attachments.card[0], file);
  await omit();
  list(recent, 2, false);
  await until(() => !state().permissions.upload);
  await recover();
  assert.equal(state().drafts.card, '保留文字');
  assert.deepEqual(state().attachments, {});
  await omit();
  await recover({ ...original, tag: 'replacement' });
  assert.deepEqual(state().drafts, {});
  client.select('card');
  client.draft('不恢复');
  await omit();
  list(recent, 1);
  await until(() => state().total === 1);
  await recover({ ...original, tag: 'replacement' });
  assert.deepEqual(state().drafts, {});
});

test('revoking replies releases any uncertain draft and blocks stale editor events or undo after re-grant', async t => {
  const { client, state, post, publish } = await setup(t);
  client.draft('original');
  assert(client.send());
  const op = state().pending.op;
  post('result', { op, uncertain: true });
  await until(() => state().issues.card?.delivery);
  publish('first', false);
  await until(() => !state().permissions.reply);
  assert.equal(state().drafts.card, undefined);
  assert.equal(state().issues.card, undefined);
  client.draft('stale event');
  publish('first', true);
  post('result', { op, ok: true });
  post('history', { revision: 'after', messages: [] });
  await until(() => state().revision === 'after');
  client.undoDelivery();
  assert.deepEqual(state().drafts, {});
  assert.deepEqual(state().attachments, {});
  assert(!state().notice?.undo);
});
