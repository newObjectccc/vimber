import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer } from 'node:tls';
import { WebSocket } from 'ws';
import { createRelay } from '../server.mjs';
import { link } from '../../app/src/mobile/link.js';
import { newId } from '../../app/src/mobile/wire.js';

test('production WSS transport through local TLS termination, relay sees only ciphertext', { timeout: 15000 }, async t => {
  // Trust this temporary certificate only in the test clients, never system-wide.
  const dir = mkdtempSync(join(tmpdir(), 'vc-relay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = join(dir, 'test.key'), cert = join(dir, 'test.crt'), conf = join(dir, 'test.cnf');
  writeFileSync(conf, '[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n[dn]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\n');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-config', conf,
    '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const ca = readFileSync(cert), hostKey = newId();
  const relay = createRelay({ hostKey });
  relay.server.listen(0, '127.0.0.1');
  await once(relay.server, 'listening');
  const peers = new Set(), receivedFrames = [];
  const tls = createServer({ key: readFileSync(key), cert: ca }, client => {
    const upstream = net.createConnection({ host: '127.0.0.1', port: relay.server.address().port });
    peers.add(client); peers.add(upstream);
    for (const s of [client, upstream]) {
      s.on('error', () => s.destroy());
      s.once('close', () => { peers.delete(s); client.destroy(); upstream.destroy(); });
    }
    client.pipe(upstream).pipe(client);
  });
  tls.listen(0, '127.0.0.1');
  await once(tls, 'listening');
  let mac, phone;
  t.after(async () => {
    mac?.stop(); phone?.stop();
    for (const socket of peers) socket.destroy();
    tls.close();
    await relay.close();
  });
  const socket = url => {
    const ws = new WebSocket(url, { ca });
    ws.on('message', (data, binary) => { if (binary) receivedFrames.push(Buffer.from(data)); });
    return ws;
  };
  const settings = { relay: `wss://127.0.0.1:${tls.address().port}/v1`, secret: newId(), room: newId(), socket };
  const sample = '仅在本机验证的一条私密消息';
  const reply = await new Promise((resolve, reject) => {
    mac = link({ ...settings, hostKey, onError: reject,
      onState(state) {
        if (state === 'waiting' && !phone) {
          phone = link({ ...settings, onError: reject,
            onState(s) { if (s === 'online') phone.post({ sample }); },
            onMessage: resolve,
          });
        }
      },
      onMessage(value) { mac.post({ received: value.sample }); },
    });
  });
  assert.deepEqual(reply, { received: sample });
  assert.ok(receivedFrames.length >= 4);
  assert.equal(receivedFrames.some(buf => [sample, settings.secret, hostKey].some(v => buf.includes(v))), false);
  const resp = await fetch(`http://127.0.0.1:${relay.server.address().port}/healthz`);
  assert.equal(resp.status, 200);
  assert.equal(await resp.text(), 'ok\n');
});
