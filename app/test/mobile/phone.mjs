// Actual client + isolated local relay. Decode the Tauri window screenshot
// instead of reading an internal pairing token from either endpoint.
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { createRelay } from '../../../relay/server.mjs';
import { newId } from '../../src/mobile/wire.js';
import { createClient } from '../../pocket/src/client.js';

const hostKey = newId();
const relay = createRelay({ hostKey });
relay.server.listen(0, '127.0.0.1');
await once(relay.server,'listening');
const [directory, mode, ...agents] = process.argv.slice(2);
const out = obj => console.log(JSON.stringify(obj));
out({ key: hostKey, url: 'ws://127.0.0.1:' + relay.server.address().port + '/v1' });
const lines = createInterface({input:process.stdin});
let store = null;
const client = createClient({
  deviceName: 'iPhone', local: true, vault: { async load() { return store; }, async save(value) { store = value; } },
});
const current = () => client.state, last = () => current().messages.at(-1)?.text;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, ms = 23000) {
  const limit = Date.now()+ms;
  while (!check()) {
    const s = current();
    if (Date.now() > limit || s.issues[s.id]) {
      throw Error(JSON.stringify({ label, stage: s.stage, network: s.network, state: s.cards.map(c => [c.agent,c.status,c.reason]),
        problem: s.problem, error: s.error, issue: s.issues[s.id]?.message, count: s.messages.length }));
    }
    await wait(80);
  }
}
async function run(rect) {
  const screen = PNG.sync.read(readFileSync(join(directory,'pair-qr.png')));
  const scale = screen.width / rect[4];
  const [x,y,w,h] = rect.map(v => Math.round(v*scale));
  const crop = new PNG({width:w,height:h});
  PNG.bitblt(screen,crop,x,y,w,h,0,0);
  const qr = jsQR(new Uint8ClampedArray(crop.data), w,h);
  assert(qr, 'QR not readable');
  client.pair(qr.data);
  out({ code: current().code });
  await until(() => current().cards.length === agents.length, 'expected scoped cards');
  assert(store && !store.includes(hostKey));
  console.error('PASS QR, Mac approval, pairing record, scoped session list');
  const act = async text => {
    await until(() => current().revision && !current().cards.find(c=>c.id === current().id).reason, 'ready to send');
    client.draft(text);
    assert(client.send());
    assert(!client.send());
    await until(() => !current().pending && !current().issues[current().id], 'acknowledgement');
  };
  for (const agent of agents) {
    const id = current().cards.find(c => c.agent === agent).id;
    client.select(id);
    await until(() => current().messages.some(m=>m.user && m.text.includes('Desktop ' + agent)) && last()?.includes('LOCAL_REPLY_OK'), 'original conversation '+agent);
    assert(!JSON.stringify(current().messages).includes('PRIVATE-FIXTURE'));
    const n = current().messages.length;
    await act('Pocket ' + agent);
    await until(() => current().messages.length >= n+2 && last()?.includes('LOCAL_REPLY_OK'), 'continued '+agent);
    assert.equal(current().messages.filter(m => m.user && m.text.includes('Pocket ' + agent)).length, 1);
    console.error('PASS desktop → phone → original ' + agent + ' → phone, one reply');
  }
  client.retry();
  await until(() => current().network === 'online' && current().revision && last()?.includes('LOCAL_REPLY_OK'), 'reconnect');
  console.error('PASS reconnect to selected conversation');
  if (mode === 'fixture') {
    for (const decision of ['allow', 'deny']) {
      await act('review ' + decision);
      await until(() => current().request, 'Claude PermissionRequest');
      assert.equal(current().request.command, 'npm test');
      const token = current().request.token;
      assert(client.decide(token, decision === 'allow'));
      assert(!client.decide(token, decision === 'allow'));
      await until(() => last() === 'Decision ' + decision, 'hook returns ' + decision);
      console.error('PASS one-time Claude hook ' + decision);
    }
  }
  await until(() => current().stage === 'start' && !store, 'device revoked');
  console.error('PASS revocation and credential removal');
}
lines.once('line', async line => {
  try { await run(JSON.parse(line)); }
  catch (err) { console.error(err); process.exitCode=1; }
  finally { client.close(); await relay.close(); lines.close(); }
});
