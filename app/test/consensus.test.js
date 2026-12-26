import test from 'node:test';
import assert from 'node:assert/strict';
import { connected, connections, consensusGraph, delivery, fromLayout, toLayout, linkMenu, linkPath, noteBody, pair, setLinked, supported, targets } from '../src/consensus.js';
import { EditHistory, shelve, draftList, distribute } from '../src/canvas.js';

function fixture() {
  const node = (id, x, y) => ({ id, x, y, ws: '/one', title: '共识 <' + id + '>' });
  const a = { ...node('a', 420, 0), agent: 'claude' };
  const b = { ...node('b', 420, 244), agent: 'codex' };
  const n = { ...node('n', 0, 0), kind: 'markdown' };
  const m = { ...node('m', 0, 244), kind: 'markdown' };
  const state = { cards: [b, a], notes: [m, n] };
  return { state, a, b, n, m };
}

test('legacy or imported links without revision stamps cannot claim delivery or break the picker', () => {
  const { state, a, b, n } = fixture();
  a.consensus = b.consensus = [n.id];
  const snapshot = { exists: true, contextReady: true };
  assert.equal(delivery(a, n, n, snapshot), '下次提问生效');
  const menu = linkMenu(state, n, 0, new Map([[n.id, n]]), new Map([['a', snapshot], ['b', snapshot]]));
  assert.match(menu, /下次提问生效/);
  assert.match(menu, /hooks/);
});

test('workspace migration keeps ordering across the file graph, shelf, sticky notes and sessions', () => {
  const { state, a, b, n, m } = fixture();
  const scratch = { id: 'x', ws: n.ws, kind: 'note', body: 'personal' };
  const mixed = { cards: [n, a, scratch], archive: [b, m], ws: n.ws };
  assert.deepEqual(fromLayout(toLayout(mixed)), mixed);
  assert.deepEqual(fromLayout(state).cards, [b, a, m, n]);
  assert.deepEqual(fromLayout({ cards: [a, scratch] }), { cards: [a, scratch], archive: [] });
  const graph = consensusGraph(mixed);
  assert.deepEqual(targets(graph, n), [a]);
  assert.equal(pair(n, scratch), null);
  assert.equal(setLinked(graph, n, scratch, true), false);
  assert.equal(setLinked(graph, n, a, true), true);
  assert.equal(connections(mixed.cards, n.id, [n]).paths, '');
  assert.equal(connections(mixed.cards, n.id, [n]).counts.get(n.id), 1);
  mixed.cards = [b, m];
  assert.deepEqual(graph.cards, [b]);
  assert.deepEqual(graph.notes, [m]);
});

test('undo link and archive together without rewinding a live SID or drafting into the file', () => {
  const { a, b, n } = fixture();
  const canvas = { ws: a.ws, cur: n.id, cards: [a, n, b], archive: [], groups: [], templates: [], batches: {}, marks: {} };
  const graph = consensusGraph(canvas);
  setLinked(graph, a, n, true);
  const history = new EditHistory();
  const before = history.begin(canvas);
  setLinked(graph, a, n, false);
  shelve(canvas, [n]);
  history.commit(canvas, '收起', before, { linked: true });
  assert.deepEqual(connected(graph, a), []);
  a.sid = 'live';
  history.apply(canvas, false, () => {});
  assert.equal(a.sid, 'live');
  assert.deepEqual(connected(graph, a), [n]);
  assert.throws(() => distribute([a, n, b], 'draft'), /请只选择会话/);
  assert.deepEqual(draftList(canvas), []);
  history.apply(canvas, true, () => {});
  assert.deepEqual(connected(graph, a), []);
  assert.deepEqual(canvas.archive, [n]);
});

test('either endpoint can link, and each edge is independent of the others', () => {
  const { state, a, b, n, m } = fixture();
  assert.deepEqual(targets(state, n), [a, b]);
  assert.deepEqual(targets(state, a), [n, m]);
  assert.ok(setLinked(state, a, n, true));
  assert.ok(setLinked(state, n, b, true));
  assert.ok(setLinked(state, m, b, true));
  const version = b.linkVersion;
  assert.equal(setLinked(state, b, m, true), false);
  assert.ok(setLinked(state, b, n, false));
  assert.notEqual(b.linkVersion, version);
  assert.deepEqual(connected(state, n), [a]);
  assert.deepEqual(targets(state, n, true), [a]);
  assert.doesNotMatch(linkMenu(state, n, 0, new Map(), new Map(), false, true), /codex/);
  assert.deepEqual(connected(state, b), [m]);
  assert.equal(pair(n, b).linked, false);
  assert.equal(pair(a, n).linked, true);
});

test('only active cards in the same workspace can be connected', () => {
  const { state, a, b, n, m } = fixture();
  assert.equal(pair(a, b), null);
  assert.equal(pair(n, m), null);
  assert.equal(pair(n, null), null);
  assert.equal(setLinked(state, { ...a }, m, true), false);
  a.ws = '/other';
  assert.equal(setLinked(state, a, n, true), false);
  assert.deepEqual(targets(state, n), [b]);
  b.agent = 'local-custom-cli';
  assert.equal(setLinked(state, b, n, true), false);
  assert.match(linkMenu(state, n, 0, new Map(), new Map(), false), /disabled.*此 CLI 暂不支持/);
  for (const agent of ['claude', 'codex', 'droid', 'pi']) assert.ok(supported({ agent }));
  state.notes = [];
  assert.equal(setLinked(state, a, m, true), false);
});

test('render only visible edges, focus related paths and tolerate stale ids', () => {
  const { state, a, b, n, m } = fixture();
  setLinked(state, a, n, true);
  setLinked(state, b, n, true);
  setLinked(state, a, m, true);
  a.consensus.push('missing');
  const { paths, counts } = connections([a, b, n, m], n.id);
  assert.equal(paths.match(/<path/g).length, 3);
  assert.equal(paths.match(/wire lit/g).length, 2);
  assert.deepEqual([a, b, n, m].map(c => counts.get(c.id)), [2, 1, 2, 1]);
  n.ws = '/other';
  assert.equal(connections([a, b, n], n.id).paths, '');
  assert.equal(connections([a, b], a.id).hasNotes, false);
  for (const [x, y] of [[420, 0], [-420, -60], [0, 244], [0, -488], [840, 0]]) {
    assert.match(linkPath(m, { x, y: m.y + y }), /^M [-.0-9 ]+ C [-.0-9 ]+$/);
  }
});

test('a delivery receipt matches both the saved revision and this link generation', () => {
  const { state, b, n } = fixture();
  const file = { title: 'saved', revision: '1' };
  const snap = { exists: true, contextReady: true };
  const check = () => delivery(b, n, file, snap);
  assert.equal(check(), '未连接');
  setLinked(state, n, b, true);
  assert.match(check(), /\/hooks/);
  snap.receipt = { version: b.linkVersion, files: { n: '1' } };
  assert.equal(check(), '已提供给 CLI');
  snap.receipt.shortened = ['elsewhere'];
  assert.equal(check(), '已提供给 CLI');
  snap.receipt.shortened = [n.id];
  assert.match(check(), /节选/);
  file.revision = '2';
  assert.equal(check(), '下次提问生效');
  file.revision = '1';
  setLinked(state, n, b, false);
  setLinked(state, n, b, true);
  assert.equal(check(), '下次提问生效');
  snap.contextReady = false;
  assert.match(check(), /:restart/);
  snap.dead = true;
  assert.match(check(), /接回/);
  file.title = '';
  assert.equal(check(), '等待保存');
  file.error = 'deleted';
  assert.equal(check(), '文件不可读');
});

test('preview and link menu treat Markdown and user titles as plain text', () => {
  const { state, a, n } = fixture();
  const html = noteBody(n, { lines: ['<img src=x>', 'a & b'], editing: true }, 0);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /a &amp; b/);
  assert.match(html, /仅共享已保存内容/);
  assert.doesNotMatch(html, /<img|<n>/);
  assert.match(noteBody(n, null, 0, '#2 <同名>'), /#2 &lt;同名&gt;/);
  const menu = linkMenu(state, a, 0, new Map(), new Map(), false);
  assert.match(menu, /&lt;n&gt;/);
  assert.match(menu, /&lt;a&gt;/);
  assert.match(menu, /aria-pressed="false"/);
});
