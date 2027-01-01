// Actual client + isolated local relay. Decode the Tauri window screenshot
// instead of reading an internal pairing token from either endpoint.
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { createRelay } from '../../../relay/server.mjs';
import { newId } from '../../src/mobile/wire.js';
import { createClient } from '../../pocket/src/client.js';
import { replyIndex } from '../../pocket/src/replies.js';
import { NEW } from '../../src/mobile/attachments.js';

const hostKey = newId();
const relay = createRelay({ hostKey });
relay.server.listen(0, '127.0.0.1');
await once(relay.server,'listening');
const [directory, project, mode, ...agents] = process.argv.slice(2);
const out = obj => console.log(JSON.stringify(obj));
out({ key: hostKey, url: 'ws://127.0.0.1:' + relay.server.address().port + '/v1' });
const lines = createInterface({input:process.stdin});
let store = null;
const features = !!process.env.VC_TEST_FEATURES;
const frames = new Map();
let copy, length, expected;
const client = createClient({
  apkStorage: {
    async begin(op, file) {
      const data = readFileSync(join(project, 'build', 'Pocket 试用.apk'));
      assert.equal(file.name, 'Pocket 试用.apk');
      assert.equal(file.size, data.length);
      expected = createHash('sha256').update(data).digest('hex');
      copy = createHash('sha256');
      length = 0;
    },
    async write(op, offset, data, sha256) {
      assert.equal(offset, length);
      const bytes = Buffer.from(data, 'base64');
      copy.update(bytes);
      length += bytes.length;
      if (sha256) assert.equal(sha256, expected);
    },
    async save() {
      assert.equal(copy.digest('hex'), expected);
      console.error('PASS Codex APK', length, 'bytes, SHA-256', expected);
      return true;
    },
    async discard() {},
  },
  deviceName: 'iPhone', local: true, vault: { async load() { return store; }, async save(value) { store = value; } },
  update(s) {
    if (!s.stream) return;
    if (!frames.has(s.id)) frames.set(s.id, new Set());
    frames.get(s.id).add(s.stream);
  },
});
const current = () => client.state, last = () => current().messages.at(-1)?.text;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, ms = 23000) {
  const limit = Date.now()+ms;
  while (!check()) {
    const s = current();
    if (Date.now() > limit || s.issues[s.id]) {
      throw Error(JSON.stringify({ label, stage: s.stage, network: s.network, state: s.cards.map(c => [c.agent,c.status,c.reason]),
        problem: s.problem, error: s.error, issue: s.issues[s.id]?.message, count: s.messages.length,
        queue: s.queue?.reason, pending: s.pending?.type, transfer: s.transfer?.sent, frames: frames.get(s.id)?.size, new: s.id === NEW,
        selected: !!s.id, handling: s.cards.find(c => c.id === s.id)?.binding }));
    }
    await wait(80);
  }
}
async function checkPreview(agent, id) {
  const offers = current().messages.at(-1).pages;
  const page = offers.find(p => p.link === '.report/example/index.html');
  if (mode === 'fixture') {
    const other = offers.find(p => p.link.endsWith('/private/index.html'));
    assert(other);
    client.preview(other);
    await until(() => current().page?.stage === 'failed', 'refuse report outside current project');
    assert(!current().page.html);
    client.closePreview();
    console.error('PASS refused another project’s linked report');
  }
  assert.equal(page?.link, '.report/example/index.html');
  client.draft('Keep this draft');
  client.preview(page);
  await until(() => ['ready', 'failed'].includes(current().page?.stage), 'HTML preview');
  const view = current().page;
  assert.equal(view.stage, 'ready', view.error);
  assert.match(view.html, /手机预览/);
  assert.match(view.html, /color:seagreen/);
  assert.doesNotMatch(view.html, /no_script|<script/);
  assert.deepEqual(Buffer.from(await (await fetch(view.images[0])).arrayBuffer()),
    readFileSync(join(project, '.report/example/icon.png')));
  client.closePreview();
  assert.equal(current().page, null);
  assert.equal(current().id, id);
  assert.equal(current().drafts[id], 'Keep this draft');
  client.draft('');
  console.error('PASS paired HTML preview, relative CSS and exact PNG bytes, no scripts, draft retained', agent);
}

async function manage(agent) {
  const fixture = mode === 'fixture';
  const count = current().cards.length;
  const card = () => current().cards.find(c => c.id === current().id);
  const active = () => card() && !card().reason && current().revision && !current().pending;
  assert(current().agents.includes(agent), 'agent not offered: ' + agent);
  client.begin(agent);
  assert.equal(current().id, NEW);
  const png = new PNG({ width: 16, height: 16 });
  png.data.fill(127);
  const files = [
    new File([PNG.sync.write(png)], 'photo.png', { type: 'image/png' }),
    new File([Buffer.alloc(230000, 71)], 'notes.txt', { type: 'text/plain' }),
    ...Array.from({ length: 10 }, (_, i) => new File(['row ' + i], 'item-' + i + '.txt')),
  ];
  assert.equal(client.attach(files, NEW), '');
  client.draft('Mobile task ' + agent);
  assert(client.send());
  client.cancelUpload();
  assert.equal(current().pending, null);
  assert.equal(current().attachments[NEW].length, files.length);
  assert.equal(current().drafts[NEW], 'Mobile task ' + agent);
  client.acknowledge();
  assert(client.send());
  assert(!client.send());
  await until(() => current().id && current().id !== NEW && card(), 'created ' + agent);
  const { id } = card();
  await until(() => active() && last()?.includes(fixture ? 'ALL_BYTES_OK' : 'LOCAL_REPLY_OK'), 'new conversation ' + agent, 42000);
  const msg = current().messages.find(m => m.user && m.text.includes('Mobile task'));
  assert.deepEqual(msg?.attachments.map(({ name, size }) => ({ name, size })), files.map(({ name, size }) => ({ name, size })));
  assert(msg.attachments[0].picture && !msg.attachments[1].picture);
  assert(!JSON.stringify(msg).includes('/uploads/'));
  const picture = current().messages.flatMap(m => m.pictures || []).find(f => f.link === '.report/example/icon.png');
  assert(picture?.key, 'visible project screenshot offered');
  for (const [key, bytes] of [
    [msg.attachments[0].picture, Buffer.from(await files[0].arrayBuffer())],
    [picture.key, readFileSync(join(project, '.report/example/icon.png'))],
  ]) {
    client.draft('Keep my draft');
    assert(client.preview({ key, link: '/private/ignored.png' }));
    await until(() => ['ready', 'failed'].includes(current().page?.stage), 'conversation image');
    const page = current().page;
    assert.equal(page.stage, 'ready', page.error);
    assert(page.file.picture && !page.html);
    assert.deepEqual(Buffer.from(await (await fetch(page.images[0])).arrayBuffer()), bytes);
    client.closePreview();
    assert.equal(current().drafts[id], 'Keep my draft');
    client.draft('');
  }
  console.error('PASS sent attachment and linked picture returned byte-for-byte, draft intact', agent);
  assert.equal(msg.text, 'Mobile task ' + agent);
  assert.equal(current().cards.length, count + 1);
  assert.equal(current().stream, '');
  const patches = Array.from(frames.get(id) || []);
  console.error('new', agent, 'live previews', patches.map(s => s.length));
  assert(patches.length >= 2 && patches.every(t => !/PRIVATE-FIXTURE|esc to interrupt/.test(t)), 'live assistant text');
  console.error('PASS cancel and retry, create once, PNG + multi-chunk bytes and streamed text before final', agent);
  await checkPreview(agent, id);
  if (agent === 'codex') {
    const file = current().messages.at(-1).apks?.[0];
    assert(file?.key && current().permissions.download);
    await client.download(file);
    await until(() => ['saved', 'failed'].includes(current().download?.stage), 'APK transfer',
      85000 + Math.ceil(file.size / 1024 ** 2) * 5000);
    assert.equal(current().download.stage, 'saved', current().download.error);
    assert.equal(length, file.size);
  }
  const tag = card().tag;
  frames.delete(id);
  const file = new File(['original reply'], 'reply.md');
  assert.equal(client.attach([file], id), '');
  assert(client.send());
  await until(() => active() && current().messages.some(m => m.user && m.attachments?.[0]?.name === file.name)
    && last()?.includes(fixture ? 'FILE_OK' : 'LOCAL_REPLY_OK'), 'attachment-only reply ' + agent, 35000);
  assert(!current().outgoing[id]);
  const follow = [...(frames.get(id) || [])];
  console.error('continued', agent, 'live previews', follow.map(s => s.length));
  assert(follow.length >= 2, 'live assistant text on follow-up');
  assert.equal(current().stream, '');
  console.error('PASS file-only reply with live updates to the original conversation', agent);
  assert(client.manage('archive'));
  await until(() => !current().id && current().cards.find(c => c.id === id)?.archived, 'archived');
  client.select(id);
  await until(() => current().revision && last()?.includes('LOCAL_REPLY_OK'), 'read archive');
  assert(!client.send());
  assert(client.manage('restore'));
  await until(() => active() && !card().archived, 'restored');
  assert.equal(card().tag, tag);
  assert(!client.manage('delete'));
  assert(client.manage('prepareDelete'));
  await until(() => current().deleteReview, 'delete review');
  const cancelled = current().deleteReview.token;
  client.cancelReview();
  assert(!client.manage('delete', cancelled));
  assert(card());
  assert(client.manage('prepareDelete'));
  await until(() => current().deleteReview, 'second delete review');
  assert.notEqual(current().deleteReview.token, cancelled);
  assert(client.manage('delete', current().deleteReview.token));
  await until(() => !current().pending && !current().cards.find(c => c.id === id), 'deleted');
  assert.equal(current().cards.length, count);
  console.error('PASS archive, restore same session, cancel and confirm deletion', agent);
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
  assert(!current().permissions.manage && !current().permissions.upload && !current().permissions.download && !current().permissions.html && !current().permissions.images && !current().permissions.erase);
  assert(!current().projectRoot);
  assert(!current().permissions.interrupt);
  console.error('PASS QR, Mac approval, pairing record, scoped session list');
  const act = async text => {
    const ready = () => current().revision && !current().cards.find(c => c.id === current().id).reason;
    await until(ready, 'ready to send');
    if (mode !== 'fixture') {
      // Real CLIs can append transcript metadata after the answer. Exercise the
      // user-facing refresh before composing, never retry a possibly sent turn.
      // Claude also redraws its permission footer after the tool reply.
      await wait(mode === 'approval' ? 2200 : 1000);
      client.refresh();
      await until(ready, 'read the current revision');
    }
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
    const card = () => current().cards.find(c => c.id === id);
    const previous = card().completedAt || 0;
    await act('Pocket ' + agent);
    await until(() => current().messages.length >= n+2 && last()?.includes('LOCAL_REPLY_OK'), 'continued '+agent);
    assert.equal(current().messages.filter(m => m.user && m.text.includes('Pocket ' + agent)).length, 1);
    console.error('PASS desktop → phone → original ' + agent + ' → phone, one reply');
    await until(() => card().completedAt > previous && replyIndex(current(), card()) >= n,
      'unread final answer for ' + agent);
    const index = replyIndex(current(), card());
    assert(current().messages[index].text.includes('LOCAL_REPLY_OK'));
    client.readReply(card(), current().revision, index);
    assert.equal(card().unread, false);
    console.error('PASS', agent, 'unread maps to the new final answer');
  }
  client.retry();
  await until(() => current().network === 'online' && current().revision && last()?.includes('LOCAL_REPLY_OK'), 'reconnect');
  console.error('PASS reconnect to selected conversation');
  if (process.env.VC_TEST_QUESTIONS) {
    const mode = process.env.VC_TEST_QUESTIONS;
    const id = current().id;
    assert(!current().permissions.approve);
    await act('POCKET_QUESTION_TEST');
    const answer = async rows => {
      await until(() => !!current().question || current().questionError, 'reading questions');
      const form = current().question;
      assert(form, JSON.stringify(current().questionError));
      assert.equal(form.questions.length, rows.length);
      assert.equal(current().request, null);
      assert(!client.decide(form.token, true));
      client.draft('未发送的草稿');
      assert(!client.send());
      assert(client.answer(form.token, rows));
      assert(!client.answer(form.token, rows));
      await until(() => !current().pending, 'question acknowledgement');
      assert(!current().questionError, current().questionError?.message || 'answer unavailable');
      assert(!client.answer(form.token, rows));
      assert.equal(current().drafts[id], '未发送的草稿');
      console.error('PASS phone answered', form.questions.map(q => q.title), 'without approval or draft loss');
    };
    const custom = { picks: [], text: '保留浅色主题' };
    if (mode === 'single') await answer([custom]);
    else if (mode.endsWith('-group')) await answer([{ picks: [0, 1] }, custom]);
    else await answer(mode === 'form' ? [{ picks: [1] }, custom] : [{ picks: [1] }]);
    if (mode === 'async') await answer([custom]);
    writeFileSync(join(project, '.questions-verified'), '');
    await until(() => !current().cards.find(c => c.id === id).asking && last()?.includes('LOCAL_REPLY_OK'), 'CLI resumed');
    assert(!JSON.stringify(current().messages).includes('questionItemId'));
  }
  if (mode === 'fixture' || mode === 'approval') {
    for (const decision of ['allow', 'deny']) {
      if (mode === 'approval') {
        const ready = once(lines, 'line');
        out({ review: decision });
        assert.equal((await ready)[0], 'ready');
      }
      await act('review ' + decision);
      await until(() => current().request, 'Claude PermissionRequest');
      const expected = mode === 'approval' ? 'printf checked > vc-test-' + decision + '.txt' : 'npm test';
      assert.equal(current().request.command, expected);
      const token = current().request.token;
      assert(client.decide(token, decision === 'allow'));
      assert(!client.decide(token, decision === 'allow'));
      if (mode === 'approval') {
        await until(() => !current().pending && !current().request && last()?.includes('LOCAL_REPLY_OK') &&
          current().messages.some(m => m.user && m.text.includes('review ' + decision)), 'Claude received ' + decision);
      } else await until(() => last() === 'Decision ' + decision, 'hook returns ' + decision);
      console.error('PASS one-time Claude hook ' + decision);
    }
  }
  if (process.env.VC_TEST_TURNS) {
    await until(() => current().permissions.interrupt && current().permissions.upload, 'added interrupt grant');
    assert(current().turnControls);
    for (const agent of agents) {
      const id = current().cards.find(c => c.agent === agent).id;
      const card = () => current().cards.find(c => c.id === id);
      const count = text => current().messages.filter(m => m.user && m.text === text).length;
      const action = async (type, key) => {
        assert(client.control(type, key), agent + ' ' + type);
        assert(!client.control(type, key), 'no double taps');
        await until(() => !current().pending && !current().issues[id], agent + ' ' + type + ' receipt');
      };
      const hold = async mode => {
        const text = 'TURN_TEST_' + agent + '_' + mode;
        await act(text);
        await until(() => current().turn && count(text) === 1 && !current().outgoing[id] && card().status === 'working', agent + ' busy');
      };
      const received = async text => {
        await until(() => count(text) && card().status === 'done' && last()?.includes('LOCAL_REPLY_OK') &&
          !current().outgoing[id] && !current().queue, agent + ' delivered ' + text, 29000);
        assert.equal(count(text), 1);
      };
      client.select(id);
      const steering = ['codex', 'pi', 'droid'].includes(agent);
      if (steering) {
        await hold('steer');
        assert.equal(card().steer, true);
        const text = 'STEER_TEST_' + agent + ' 先检查手机界面' +
          (agent === 'droid' ? '' : '，再验证弱网下首屏加载是否流畅。'.repeat(9) + '\n\n最后给出结论。');
        client.draft(text);
        if (agent !== 'droid') assert.equal(client.attach([new File(['original reply'], 'reply.md')], id), '');
        const start = Date.now();
        await action('steer');
        assert(!current().drafts[id]);
        assert(Date.now() - start < 9000, 'must submit while first response is still held');
        assert.notEqual(card().status, 'interrupted');
        await received(text);
        if (agent !== 'droid') assert.equal(current().messages.find(m => m.user && m.text === text).attachments[0].name, 'reply.md');
        console.error('PASS', agent, 'live input, no forced stop, recorded once');
      }
      if (agent === 'droid' && mode === 'fixture') {
        await hold('legacy');
        client.draft('Legacy delivery');
        assert(client.control('steer'));
        await until(() => !current().pending, 'unsupported live editor response');
        assert.equal(current().issues[id]?.needsStop, current().turn);
        assert(!current().issues[id]?.uncertain);
        assert.equal(current().drafts[id], 'Legacy delivery');
        assert.equal(card().status, 'working');
        assert.equal(count('Legacy delivery'), 0);
        await action('now');
        await received('Legacy delivery');
        console.error('PASS old Droid does not interrupt until explicit confirmation');
      }
      await hold('queue');
      client.draft('REMOVE_THIS');
      if (!steering) assert(!client.control('steer'), 'do not steer a queue-only CLI');
      await action('queue');
      await action('unqueue', current().queue.items[0].key);
      for (const word of ['FIRST', 'SECOND']) {
        client.draft(word);
        if (word === 'FIRST') assert.equal(client.attach([new File(['original reply'], 'reply.md')], id), '');
        await action('queue');
        assert(!current().drafts[id]);
      }
      client.retry();
      await until(() => current().network === 'online' && current().queue?.items.length === 2, 'queue after reconnect');
      await received('SECOND');
      assert.equal(count('REMOVE_THIS'), 0);
      assert.equal(count('FIRST'), 1);
      assert.equal(current().messages.find(m => m.user && m.text === 'FIRST').attachments[0].name, 'reply.md');
      assert.deepEqual(current().messages.filter(m => m.user).slice(-2).map(m => m.text), ['FIRST', 'SECOND']);
      console.error('PASS', agent, 'FIFO, attachment, cancel, reconnect, exactly once');
      await hold('pause');
      client.draft('HELD');
      await action('queue');
      client.draft('AFTER STOP');
      await action('pause');
      await until(() => card().status === 'interrupted' && !card().reason, agent + ' interrupted');
      assert.equal(current().drafts[id], 'AFTER STOP');
      assert.equal(count('AFTER STOP'), 0);
      await act('AFTER STOP');
      await until(() => count('AFTER STOP') && card().status === 'done' && !!current().queue?.reason, agent + ' manual reply');
      assert.equal(count('HELD'), 0);
      await action('unqueue', current().queue.items[0].key);
      await received('AFTER STOP');
      console.error('PASS', agent, 'stop, keep draft, continue original session');
      await hold('now');
      client.draft('PRIORITY');
      assert.equal(client.attach([new File(['original reply'], 'reply.md')], id), '');
      const started = Date.now();
      await action('now');
      await received('PRIORITY');
      assert.equal(current().messages.find(m => m.user && m.text === 'PRIORITY').attachments[0].name, 'reply.md');
      assert(Date.now() - started < 9000, 'must interrupt the pending 10s turn');
      console.error('PASS', agent, 'interrupt and send now, once in', Date.now() - started, 'ms');
    }
  }
  if (features) {
    await until(() => current().permissions.manage && current().permissions.upload && current().permissions.download && current().permissions.html && current().permissions.images && current().permissions.erase, 'new grants');
    console.error('PASS Mac granted extra actions on the paired phone without re-pairing');
    const original = current().project;
    if (mode === 'fixture') {
      assert.equal(current().projectRoot, '共享目录');
      client.begin(agents[0]);
      client.draft('属于配对项目');
      const root = await client.browse();
      assert.deepEqual(root.items.map(f => f.name), ['移动 试用']);
      const parent = await client.browse(root.items[0].id);
      const child = await client.browse(parent.items[0].id);
      assert.equal(child.location, '共享目录/移动 试用/旅行相册');
      assert(!child.existing);
      await client.openProject({ folder: child.id });
      assert.equal(current().workspace, '旅行相册');
      assert.equal(current().cards.length, 0);
      assert(!current().drafts[NEW]);
      const selected = current().project;
      client.retry();
      await until(() => current().network === 'online', 'reconnected to added project');
      await client.openProject({ target: original });
      assert.equal(current().drafts[NEW], '属于配对项目');
      assert.equal(current().cards.length, agents.length);
      await client.openProject({ target: selected });
      assert(!current().drafts[NEW]);
      console.error('PASS folder grant, nested selection, empty project, reconnect, switch and isolated drafts');
    }
    for (const agent of agents) await manage(agent);
    if (mode === 'fixture') {
      await client.openProject({ target: original });
      assert.equal(current().drafts[NEW], '属于配对项目');
    }
  }
  writeFileSync(join(project, '.phone-verified'), 'ok', { flag: 'wx' });
  await until(() => current().stage === 'start' && !store, 'device revoked');
  console.error('PASS revocation and credential removal');
}
lines.once('line', async line => {
  try { await run(JSON.parse(line)); }
  catch (err) { console.error(err); process.exitCode=1; }
  finally { client.close(); await relay.close(); lines.close(); }
});
