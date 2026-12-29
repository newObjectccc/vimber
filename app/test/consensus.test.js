import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { connected, connections, consensusGraph, delivery, deliveryHint, deliveryState, deliverySummary, fromLayout, toLayout, filterLinkTargets, linkRows, linkPath, noteBody, pair, setLinked, supported, targets } from '../src/consensus.js';
import { cardTitles, EditHistory, shelve, draftList, distribute } from '../src/canvas.js';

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
  const menu = linkRows(n, targets(state, n), a.id, new Map([[n.id, n]]), new Map([['a', snapshot], ['b', snapshot]]));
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
  assert.doesNotMatch(linkRows(n, targets(state, n, true), a.id, new Map(), new Map()), /codex/);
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
  assert.match(linkRows(n, targets(state, n), b.id, new Map(), new Map()), /disabled.*此 CLI 暂不支持/);
  for (const agent of ['claude', 'codex', 'droid', 'pi', 'qwen', 'copilot', 'opencode', 'mimo', 'kimi', 'gemini', 'zcode']) assert.ok(supported({ agent }));
  for (const agent of ['grok', 'dsh', 'devin', 'cursor-agent', 'crush', 'aider', 'constructor', undefined]) assert.equal(supported({ agent }), false);
  assert.equal(supported({ agent: 'claude', kind: 'markdown' }), false);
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

test('every CLI reports how it really receives context and what the user still has to do', () => {
  const { state, a: card, n } = fixture();
  const file = { title: 'saved', revision: '1' };
  setLinked(state, card, n, true);
  const check = (agent, snap) => {
    card.agent = agent;
    const args = [card, n, file, { exists: true, contextReady: true, ...snap }];
    return [deliveryState(...args), delivery(...args), deliveryHint(...args)];
  };
  const receipt = { version: card.linkVersion, files: { n: '1' } };
  for (const agent of ['qwen', 'copilot', 'kimi', 'gemini', 'zcode']) {
    assert.deepEqual(check(agent), ['next_prompt', '下次提问生效', undefined]);
    assert.equal(check(agent, { receipt })[0], 'supplied');
  }
  // These CLIs reread the files and never confirm a revision.
  for (const agent of ['opencode', 'mimo']) {
    assert.deepEqual(check(agent, { sharedFiles: { n: true } }), ['live', '每次提问自动读取', undefined]);
    assert.equal(check(agent, { sharedFiles: { n: false } })[0], 'on_demand');
    assert.equal(check(agent, { sharedFiles: { other: true } })[0], 'next_prompt');
    assert.equal(check(agent)[0], 'next_prompt');
  }
  const closed = { contextReady: false, sharedFiles: { n: true } };
  for (const agent of ['qwen', 'copilot', 'opencode', 'mimo']) {
    const [state, label, hint] = check(agent, closed);
    assert.equal(state, 'reopen_required');
    assert.doesNotMatch(label, /:restart/);
    assert.match(hint, /另开会话.*README/);
  }
  for (const agent of ['kimi', 'gemini', 'zcode']) {
    const [state, label, hint] = check(agent, closed);
    assert.equal(state, 'setup_required');
    assert.match(label, /hook/);
    assert.match(hint, /README/);
  }
  for (const agent of ['claude', 'codex', 'droid', 'pi']) assert.equal(check(agent, closed)[0], 'restart_required');
  // After exit, only a session with an ID can come back. A planned one has not started yet.
  for (const ended of [{ dead: true }, { exists: false }]) {
    assert.equal(check('opencode', ended)[0], 'inactive');
    card.startedAt = 1;
    assert.equal(check('opencode', ended)[0], 'reopen_required');
    assert.equal(deliveryState(card, n, file, undefined), 'inactive');
    card.sid = 'known';
    assert.equal(check('claude', ended)[0], 'inactive');
    card.startedAt = card.sid = undefined;
  }
  // The hook ran, so this wrapper is connected whatever its launch looked like.
  assert.equal(check('kimi', { contextReady: false, receipt })[0], 'supplied');
  assert.match(check('grok')[2], /手动/);
});

test('a session header names what still needs attention before what already works', () => {
  const { a: card } = fixture();
  card.agent = 'opencode';
  const notes = ['full', 'long', 'new', 'gone'].map(id => ({ id, ws: card.ws, kind: 'markdown' }));
  const files = new Map(notes.map(({ id }) => [id, id === 'gone' ? { error: 'deleted' } : { title: id, revision: '1' }]));
  const snap = { exists: true, contextReady: true, sharedFiles: { full: true, long: false } };
  const summary = ids => {
    card.consensus = ids;
    return deliverySummary(card, notes.filter(note => ids.includes(note.id)), files, snap);
  };
  assert.equal(summary(['full']), '每次提问自动读取');
  assert.equal(summary(['full', 'long']), '内容较长 · 按需读取');
  assert.equal(summary(['full', 'long', 'new']), '下次提问生效');
  assert.equal(summary(['full', 'long', 'gone']), '文件不可读');
  assert.equal(summary([]), undefined);
  card.agent = 'claude';
  card.linkVersion = 'v';
  snap.receipt = { version: 'v', files: { full: '1', long: '1' }, shortened: ['long'] };
  assert.equal(summary(['full']), '已提供给 CLI');
  assert.equal(summary(['full', 'long']), '已提供 · 含节选');
});

test('link search combines title and agent terms, preserves visual order and respects project and unlink scope', () => {
  const { state, a, b, n, m } = fixture();
  a.title = '接口测试';
  b.title = '接口联调';
  b.draft = n.body = '草稿私密内容';
  n.title = '发布约定';
  state.cards.push({ ...b, ws: '/other', id: 'other' });
  setLinked(state, n, a, true);
  const list = targets(state, n);
  assert.equal(filterLinkTargets(list, '　 '), list);
  assert.deepEqual(filterLinkTargets(list, '接口'), [a, b]);
  assert.deepEqual(filterLinkTargets(list, ' ＣoＤex　 接口 '), [b]);
  assert.deepEqual(filterLinkTargets(list, '接口 claUDe'), [a]);
  assert.deepEqual(filterLinkTargets(list, '草稿'), []);
  assert.deepEqual(filterLinkTargets(targets(state, n, true), 'codex'), []);
  assert.deepEqual(filterLinkTargets(targets(state, a), '约定 发'), [n]);
  assert.deepEqual(filterLinkTargets(targets(state, a), '草稿'), []);
  assert.deepEqual(filterLinkTargets(targets(state, a, true), m.title), []);
});

test('a duplicate title number selects the same ID in filtered and unfiltered results', () => {
  const { state, a, b, n } = fixture();
  b.title = a.title;
  b.agent = a.agent;
  const title = cardTitles(state.cards), list = targets(state, n);
  assert.deepEqual(filterLinkTargets(list, '#2 共识', title), [a]);
  const rows = linkRows(n, list, a.id, new Map(), new Map(), false, title);
  assert.match(rows, /class="link-row sel" data-target="a" aria-current="true" title="#2 /);
  assert.match(rows, /class="link-row" data-target="b" aria-current="false" title="#1 /);
});

test('preview and link menu treat Markdown and user titles as plain text', () => {
  const { state, a, n } = fixture();
  const html = noteBody(n, { lines: ['<img src=x>', 'a & b'], editing: true }, 0);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /a &amp; b/);
  assert.match(html, /仅共享已保存内容/);
  assert.doesNotMatch(html, /<img|<n>/);
  assert.match(noteBody(n, null, 0, '#2 <同名>'), /#2 &lt;同名&gt;/);
  n.id = 'a"b';
  const menu = linkRows(a, targets(state, a), n.id, new Map(), new Map());
  assert.match(menu, /&lt;n&gt;/);
  assert.match(menu, /data-target="a&quot;b"/);
  assert.doesNotMatch(menu, /<n>/);
  assert.match(menu, /aria-pressed="false"/);
});
