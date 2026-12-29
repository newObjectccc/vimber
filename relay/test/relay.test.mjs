import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRelay } from '../server.mjs';
import { newId, channel, invitation, mobileRequest, desktopRequest, readInvitation, endpoint } from '../../app/src/mobile/wire.js';
import { link } from '../../app/src/mobile/link.js';

async function fixture(t) {
  const hostKey = newId(), room = newId(), secret = newId();
  const relay = createRelay({ hostKey });
  t.after(() => relay.close());
  relay.server.listen(0, '127.0.0.1');
  await once(relay.server, 'listening');
  const url = `ws://127.0.0.1:${relay.server.address().port}/v1`;
  const options = { relay: url, room, secret, local: true, socket: url => new WebSocket(url) };
  const connect = extra => {
    const conn = link({ ...options, ...extra });
    t.after(() => conn.stop());
    return conn;
  };
  return { hostKey, options, connect, url, room };
}
async function wait(fn) {
  const limit = Date.now() + 5000;
  while (!fn()) {
    if (Date.now() > limit) throw Error('timeout');
    await new Promise(r => setTimeout(r, 10));
  }
}
test('QR has no permanent key, binds one request, and expires', () => {
  const invite = invitation('wss://relay.example.com');
  const parsed = readInvitation(invite.text);
  const first = mobileRequest(parsed, 'iPhone'), other = mobileRequest(parsed, 'iPad');
  const request = desktopRequest(invite, first.request());
  assert.equal(first.code, request.code);
  const device = { room: newId(), secret: newId() };
  const result = request.answer(device);
  assert.deepEqual(first.receive(result), { ...device, relay: parsed.relay });
  assert.throws(() => request.answer(device));
  assert.throws(() => other.receive(result));
  invite.offer.until = 0;
  assert.throws(() => desktopRequest(invite, first.request()), /Pairing code expired/);
  assert.throws(() => readInvitation(invitation('ws://localhost:1234', true).text));
  for (const bad of ['ws://server', 'wss://a:b@localhost', 'http://127.0.0.1', 'wss://server/?key=123', 'wss://server/wrong']) {
    assert.throws(() => endpoint(bad));
  }
});

test('only the two authenticated endpoints accept fresh, ordered messages', () => {
  const d = { room: newId(), secret: newId() };
  const toPhone = [], toHost = [], events = [];
  const host = channel(d, 'host', m => toPhone.push(m), () => {}, m => events.push(m));
  const phone = channel(d, 'phone', m => toHost.push(m), () => {}, () => {});
  assert.throws(() => phone.post('early'));
  host.start();
  phone.receive(toPhone.shift());
  host.receive(toHost.shift());
  phone.receive(toPhone.shift());
  phone.post('private message');
  const frame = toHost.shift();
  assert.equal(Buffer.from(frame).includes('private message'), false);
  host.receive(frame);
  assert.throws(() => host.receive(frame));
  const afterReconnect = channel(d, 'host', () => {}, () => {}, () => {});
  assert.throws(() => afterReconnect.receive(frame));
  assert.deepEqual(events, ['private message']);
});

test('relay joins, pairs over WebSockets, reconnects, never queues a send', async t => {
  const { hostKey, connect, url } = await fixture(t);
  const invite = invitation(url, true);
  const phone = mobileRequest(readInvitation(invite.text, true), 'Android 平板');
  let challenge, paired;
  const macPair = connect({ room: invite.offer.room, hostKey, secret: null,
    onMessage: packet => { challenge = desktopRequest(invite, packet); } });
  await wait(() => macPair.status === 'waiting');
  const mobPair = connect({ room: invite.offer.room, secret: null,
    onState: s => { if (s === 'online') mobPair.post(phone.request()); },
    onMessage: packet => { paired = phone.receive(packet); } });
  await wait(() => challenge);
  assert.equal(challenge.code, phone.code);
  const device = { room: newId(), secret: newId(), relay: url };
  macPair.post(challenge.answer(device));
  await wait(() => paired);
  assert.deepEqual(paired, device);
  macPair.stop(); mobPair.stop();
  const received = [], sent = [];
  const host = connect({ ...device, hostKey, onMessage: msg => received.push(msg) });
  await wait(() => host.status === 'waiting');
  const client = connect({ ...paired, onMessage: msg => sent.push(msg) });
  await wait(() => client.status === 'online');
  client.post({ text: '在同一个会话继续' });
  await wait(() => received.length);
  host.post({ status: 'working' });
  await wait(() => sent.length);
  client.stop();
  await wait(() => host.status === 'waiting');
  assert.throws(() => host.post({ status: 'stale' }));
  const next = connect({ ...paired, onMessage: msg => sent.push(msg) });
  await wait(() => next.status === 'online');
  next.post({ text: '确认' });
  await wait(() => received.length === 2);
  assert.deepEqual(received, [{ text: '在同一个会话继续' }, { text: '确认' }]);
  assert.deepEqual(sent, [{ status: 'working' }]);
});

test('relay rejects invalid join, unknown room, duplicate role and plaintext', async t => {
  const { url, hostKey, room } = await fixture(t);
  const join = async args => {
    const ws = new WebSocket(url);
    t.after(() => ws.terminate());
    await once(ws, 'open');
    ws.send(JSON.stringify({ room, ...args }));
    return ws;
  };
  for (const [req, code] of [[{ role: 'host', key: newId() }, 4003], [{ role: 'phone' }, 4004], [{ role: 'apt' }, 4000]]) {
    assert.equal((await once(await join(req), 'close'))[0], code);
  }
  const host = await join({ role: 'host', key: hostKey });
  assert.equal(String((await once(host, 'message'))[0]), 'joined');
  const dupe = await join({ role: 'host', key: hostKey });
  assert.equal((await once(dupe, 'close'))[0], 4009);
  host.send('unexpected');
  assert.equal((await once(host, 'close'))[0], 4008);
});
