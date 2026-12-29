import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { host } from '../src/mobile/host.js';
import { newId, projectTag } from '../src/mobile/wire.js';
import { readSettings } from '../src/mobile/settings.js';
import { NEW } from '../src/mobile/attachments.js';
import { demoClient } from '../pocket/src/demo.js';

const root = '/Users/test/开发';
const old = '/paired';
const photo = root + '/相册';
const fresh = root + '/山野天气';
const workspace = path => ({ path, name: path.split('/').at(-1) });
const grant = () => ({ room: newId(), secret: newId(), at: 8, name: 'iPhone', scope: old,
  reply: true, approve: false, manage: true, projectRoot: root });
const card = (id, ws) => ({ id, ws, title: id, agent: 'pi', sid: id + '-session', startedAt: 1 });

async function setup(device = grant()) {
  const state = { ws: old, cur: 'a', cards: [card('a', old), card('b', photo)], archive: [],
    workspaces: [old, photo, root + '-other/not-granted', root + '/.hidden', root + '/sub/.nested'].map(workspace) };
  const calls = [], sent = [];
  const ctx = {
    state, rt: {}, snaps: new Map(), statusOf: () => 'done', edit: fn => fn(), persist: async () => true,
    refresh: async () => {}, registerPath: path => state.workspaces.push(workspace(path)),
    async invoke(name, args) {
      calls.push([name, args]);
      if (name === 'pocket_folders') return args.path === root ? ['相册', '山野天气', 'Project A'] : [];
      if (name === 'resolve_dir') return args.input;
      if (name === 'pocket_history') return { revision: '1', messages: [{ text: 'only ' + args.item.id }] };
      assert.fail(name);
    },
  };
  let events;
  const service = host(ctx, { devices: [device] }, () => {}, opts => {
    events = opts;
    return { status: 'online', post: data => sent.push(data), stop() {}, reconnect: assert.fail };
  });
  await service.tick();
  const list = () => sent.findLast(m => m.type === 'list');
  async function send(type, data = {}) {
    const op = data.op || newId();
    await events.onMessage({ type, op, project: list().project, ...data });
    return sent.findLast(m => m.op === op);
  }
  async function browse(folder, data) {
    const result = await send('folders', { folder, ...data });
    assert(result.ok, result.error);
    return result.page;
  }
  const enter = async name => browse((await browse()).items.find(item => item.name === name).id);
  return { device, service, state, ctx, sent, calls, list, send, browse, enter, events };
}

test('old grants and invalid directory settings never open a folder browser', async () => {
  const device = grant();
  delete device.projectRoot;
  const config = d => JSON.stringify({ v: 1, relay: 'wss://example.com/v1', name: 'Mac', hostKey: newId(), devices: [d] });
  assert.equal(readSettings(config(device)).devices[0].projectRoot, undefined);
  assert.equal(readSettings(config(grant())).devices[0].projectRoot, root);
  for (const projectRoot of [true, null, '/', '', '../work', '/tmp/../work', '/root//sub', '/tmp/\n']) {
    assert.throws(() => readSettings(config({ ...device, projectRoot })));
  }
  const { send, sent, list, calls } = await setup(device);
  assert.equal(list().projectRoot, '');
  assert.deepEqual(list().projects.map(p => p.name), ['paired']);
  assert((await send('folders')).error);
  assert((await send('addProject', { folder: photo })).error);
  assert((await send('switchProject', { target: projectTag(device.room, photo) })).error);
  assert.deepEqual(calls, []);
  assert(!JSON.stringify(sent).includes(root));
});

test('project navigation uses offered folders, adds once, keeps Mac focus and scopes every card action', async () => {
  const { state, list, device, send, browse, calls, sent } = await setup();
  const initial = list().project;
  assert.deepEqual(list().projects.map(p => p.name), ['paired', '相册']);
  assert.deepEqual(list().cards.map(c => c.id), ['a']);
  const home = await browse();
  assert.equal(home.parent, null);
  const filtered = await browse(home.id, { query: 'WEATHER' });
  assert.equal(filtered.total, 0);
  const match = await browse(filtered.id, { query: '天气' });
  assert.deepEqual(match.items.map(f => f.name), ['山野天气']);
  const child = await browse(match.items[0].id);
  assert.equal(child.existing, false);
  assert.equal(child.location, '开发/山野天气');
  assert.deepEqual(child.items, []);
  for (const folder of [fresh, '../', home.id, '', null]) {
    assert((await send('addProject', { folder, path: fresh })).error);
  }
  const op = newId();
  const result = await send('addProject', { op, folder: child.id, path: '/other' });
  assert(result.ok && result.added);
  assert.equal(device.scope, old);
  assert.equal(state.ws, old);
  assert.equal(state.cur, 'a');
  assert.equal(state.workspaces.at(-1).path, fresh);
  assert.equal(list().workspace, '山野天气');
  assert.deepEqual(list().cards, []);
  assert((await send('addProject', { op, folder: child.id })).error);
  assert((await send('create', { project: initial, id: NEW, agent: 'pi', text: 'stale' })).error);
  assert((await send('create', { project: null, id: NEW, agent: 'pi', text: 'legacy' })).error);
  assert(!calls.some(([name]) => name === 'pocket_create'));
  const again = await browse();
  const project = await browse(again.items.find(f => f.name === '山野天气').id);
  assert(project.existing);
  assert.equal((await send('addProject', { folder: project.id })).added, false);
  assert.equal(state.workspaces.filter(w => w.path === fresh).length, 1);
  const target = list().projects.find(p => p.name === '相册').id;
  assert((await send('switchProject', { target })).ok);
  assert.deepEqual(list().cards.map(c => c.id), ['b']);
  await send('select', { id: 'a' });
  assert.equal(sent.at(-1).type, 'removed');
  await send('select', { id: 'b' });
  assert.equal(sent.at(-1).messages[0].text, 'only b');
  assert((await send('switchProject', { target: initial })).ok);
  assert.deepEqual(list().cards.map(c => c.id), ['a']);
  assert.doesNotMatch(JSON.stringify(sent), /\/Users\/test|not-granted|\.hidden|\.nested/);
});

test('same-name projects and replacement grants use separate identities even when the labels match', async () => {
  const { state, device, service, browse, list, send } = await setup();
  state.workspaces.push(workspace(root + old));
  await service.tick();
  assert.equal(list().workspace, 'paired（配对项目）');
  const { project, folderGrant, projectRoot } = list();
  const target = list().projects.find(p => p.location === '开发/paired').id;
  assert.notEqual(target, project);
  assert((await send('switchProject', { target })).ok);
  assert.equal(list().workspace, '开发/paired');
  const page = await browse();
  service.update({ ...device, projectRoot: '/Users/other/开发' });
  assert.equal(list().project, project);
  assert.equal(list().projectRoot, projectRoot);
  assert.notEqual(list().folderGrant, folderGrant);
  assert.equal(list().workspace, 'paired');
  assert((await send('addProject', { folder: page.id })).error);
  assert((await send('switchProject', { target })).error);
});

test('a large catalog keeps the paired and current projects and allows opening overflow folders', async () => {
  const { state, service, enter, list, send } = await setup();
  const original = list().project;
  for (let i = 0; i < 1200; i++) state.workspaces.push(workspace(root + '/工程 ' + i));
  state.workspaces.push(workspace(fresh));
  await service.tick();
  assert(list().moreProjects);
  assert(!list().projects.some(p => p.name === '山野天气'));
  const page = await enter('山野天气');
  assert(page.existing);
  assert.equal((await send('addProject', { folder: page.id })).added, false);
  assert.equal(list().workspace, '山野天气');
  assert(list().projects.some(p => p.id === list().project));
  assert(Buffer.byteLength(JSON.stringify(list())) < 350 * 1024);
  assert((await send('switchProject', { target: original })).ok);
  assert.equal(list().project, original);
});

test('revoking a folder grant invalidates selection, stale tokens, late history and in-flight folder results', async () => {
  const { ctx, device, service, sent, list, send, browse } = await setup();
  const target = list().projects[1].id;
  await send('switchProject', { target });
  const page = await browse();
  const releases = [];
  ctx.invoke = name => new Promise(resolve => releases.push(() => resolve(name === 'pocket_history' ?
    { revision: 'private', messages: [{ text: 'private' }] } : ['private'])));
  const reading = send('select', { id: 'b' });
  const folders = send('folders', { folder: page.id });
  service.update({ ...device, projectRoot: undefined });
  assert.equal(releases.length, 2);
  releases.forEach(finish => finish());
  await Promise.all([reading, folders]);
  assert(!JSON.stringify(sent).includes('private'));
  assert.equal(list().workspace, 'paired');
  assert.equal(list().projects.length, 1);
  assert((await send('switchProject', { target })).error);
  assert((await send('addProject', { folder: page.id })).error);
  assert((await send('folders')).error);
});

test('changing projects while an APK is opening releases the old read and rejects late requests', async () => {
  const { ctx, device, list, send, sent, service } = await setup({ ...grant(), download: true });
  const initial = list().project, target = list().projects[1].id;
  const invoke = ctx.invoke, released = [];
  let finish;
  ctx.invoke = async (name, args) => {
    if (name === 'pocket_history') return { revision: 'r', messages: [
      { user: false, text: 'test.apk', apks: [{ key: 'test', name: 'test.apk', size: 8 }] },
    ] };
    if (name === 'pocket_apk_begin') return new Promise(resolve => { finish = resolve; });
    if (name === 'pocket_apk_discard') return released.push(args.handle);
    return invoke(name, args);
  };
  assert((await send('switchProject', { target })).ok);
  await send('select', { id: 'b' });
  const request = { id: 'b', tag: list().cards[0].tag, key: 'test', revision: 'r', offset: 0, project: target };
  const reading = send('download', request);
  assert.equal(typeof finish, 'function');
  service.update({ ...device, projectRoot: undefined });
  finish('handle in old scope');
  await reading;
  assert.equal(list().project, initial);
  assert.deepEqual(released, ['handle in old scope']);
  assert((await send('download', request)).error);
  assert(!sent.some(m => m.type === 'apkChunk'));
});

test('a missing, replaced or unsaved directory leaves the previous project intact', async () => {
  for (const failure of ['removed', 'moved', 'save', 'revoked', 'offline']) {
    const { state, ctx, send, enter, list, service, device, events } = await setup();
    const page = await enter('山野天气');
    const before = structuredClone(state);
    if (failure === 'save') ctx.persist = async () => false;
    else ctx.invoke = async () => {
      if (failure === 'removed') throw Error('missing ' + fresh);
      if (failure === 'revoked') service.update({ ...device, projectRoot: undefined });
      if (failure === 'offline') events.onState('offline');
      return failure === 'moved' ? '/outside' : fresh;
    };
    const result = await send('addProject', { folder: page.id });
    assert(!result?.ok, failure);
    assert.deepEqual(state, before);
    assert.equal(list().workspace, 'paired');
    assert(!result?.error?.includes(root));
  }
});

test('folder pages remain bounded, refresh in place, and can return to the parent', async () => {
  const { ctx, browse } = await setup();
  const names = Array.from({ length: 92 }, (_, i) => 'Folder ' + (100 + i));
  ctx.invoke = async (_, { path }) => path === root ? names : [];
  const first = await browse();
  assert.equal(first.items.length, 80);
  const last = await browse(first.id, { offset: 80 });
  assert.equal(last.items.length, 12);
  const child = await browse(last.items.at(-1).id);
  assert.equal(child.name, 'Folder 191');
  const parent = await browse(child.parent);
  assert.equal(parent.name, '开发');
  names.unshift('New Folder');
  const updated = await browse(parent.id, { query: 'neW' });
  assert.deepEqual(updated.items.map(f => f.name), ['New Folder']);
});

test('offline example can add a project, start a conversation, return to its original drafts and avoid duplicates', async t => {
  const client = demoClient(() => {}, () => {});
  t.after(() => client.close());
  const previous = client.state.project;
  client.begin('pi');
  client.draft('配对项目草稿');
  const root = await client.browse();
  const child = await client.browse(root.items.find(f => f.name === '旅行相册').id);
  await client.openProject({ folder: child.id });
  assert.equal(client.state.cards.length, 0);
  assert(!client.state.drafts[NEW]);
  client.begin('codex');
  client.draft('检查相册');
  assert(client.send());
  await client.openProject({ target: previous });
  assert.equal(client.state.drafts[NEW], '配对项目草稿');
  assert.equal(client.state.newAgent, 'pi');
  await client.openProject({ folder: child.id });
  assert.equal(client.state.projects.length, 2);
  assert.equal(client.state.cards[0].title, '检查相册');
});
