import './fixtures/zh-CN.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoClient } from '../pocket/src/demo.js';
import { markVisibleReply, readMarkers, replyIndex, updateNotice } from '../pocket/src/replies.js';
import { actionLabel, filterCards } from '../pocket/src/view.js';
import { conversationTag, projectTag } from '../src/mobile/wire.js';

const project = projectTag('room', '/Users/name/development');
const card = (id, patch = {}) => ({ id, status: 'done', title: 'Private title ' + id,
  tag: conversationTag({ id, agent: 'codex', sid: id + '-secret' }), ...patch });
const previous = cards => new Map(cards.map(c => [c.id, c]));
const sync = (store, cards, old = [], extra = {}) => {
  store.sync({ cards, total: cards.length, project, ...extra }, cards, previous(old));
  return cards;
};
const storage = () => ({
  contents: null,
  getItem() { return this.contents; },
  setItem(_, val) { this.contents = val; },
  removeItem() { this.contents = null; },
});

test('Pocket imports Mac markers once, then tracks one unread per conversation across reconnects and restarts', () => {
  const disk = storage(), store = readMarkers(disk);
  const [a, b] = sync(store, [card('a', { completedAt: 20 }), card('b', { completedAt: 40, unreadOnMac: true })]);
  assert.equal(a.unread, false);
  assert.equal(b.unread, true);
  assert.doesNotMatch(disk.contents, /title|Users|secret|development|codex/);
  const before = sync(store, [card('a', { completedAt: 30 }), card('b', { completedAt: 40 })], [a, b]);
  assert.deepEqual(before.map(c => c.unread), [true, true]);
  store.read(project, before[0]);
  const restored = readMarkers(disk);
  const after = sync(restored, [card('a', { completedAt: 30, unreadOnMac: true }), card('b', { completedAt: 50, status: 'working' })]);
  assert.deepEqual(after.map(c => c.unread), [false, true]);
  const next = sync(restored, [card('a', { completedAt: 31 }), card('b', { completedAt: 60 })], after);
  assert.equal(filterCards({ cards: next }, { status: 'unread' }).length, 2);
  assert.equal(updateNotice(next, previous(after)).text, '2 个会话有更新');
  restored.clear();
  assert.equal(disk.contents, null);
});

test('read markers survive truncation, stay scoped to project and tag and are pruned on removal', () => {
  const disk = storage(), store = readMarkers(disk);
  const first = card('one', { completedAt: 12, unreadOnMac: true });
  const other = projectTag('room', '/two');
  sync(store, [first]);
  sync(store, [], [first], { total: 181 });
  const [second] = sync(store, [card('one', { completedAt: 12 })], [], { project: other, projects: [{ id: project }] });
  assert.equal(second.unread, false);
  const [back] = sync(store, [card('one', { completedAt: 12 })], [], { projects: [{ id: other }] });
  assert.equal(back.unread, true);
  const [rebound] = sync(store, [card('one', { tag: card('two').tag, completedAt: 12 })], [back]);
  assert.equal(rebound.unread, false);
  assert.deepEqual(JSON.parse(disk.contents), [[project + ':' + rebound.tag, 12]]);
  sync(store, [], [rebound]);
  assert.equal(disk.contents, null);
});

test('disabled or malformed storage and legacy hosts do not prevent reading', () => {
  const store = readMarkers({ getItem() { return 'oops'; }, setItem() { throw Error('full'); } });
  const [first] = sync(store, [card('a', { status: 'working' })]);
  const [ready] = sync(store, [card('a')], [first]);
  assert.equal(first.unread, false);
  assert.equal(ready.unread, true);
  const s = { cards: [ready], id: ready.id, messages: [{ text: 'ready' }], revision: 'r', network: 'online' };
  assert.equal(replyIndex(s, ready), 0);
  const [seen] = markVisibleReply(s, ready, 'r', 0);
  assert.equal(sync(store, [card('a')], [seen])[0].unread, false);
  const [next] = sync(store, [card('a', { completedAt: 123 })], [seen]);
  assert.equal(next.unread, true);
  store.read(project, next);
  assert.equal(sync(store, [card('a', { completedAt: 123, unreadOnMac: true })])[0].unread, false);
});

test('a stale history, unfinished reply, or stale visibility callback never marks a new answer read', () => {
  const c = card('a', { completedAt: 42, unread: true });
  const s = { cards: [c], id: c.id, messages: [{ user: true }, { text: 'final' }, { text: 'progress' }],
    revision: 'v1', network: 'online', lastReply: 1, historyCompletion: 42 };
  assert.equal(replyIndex(s, c), 1);
  for (const patch of [{ id: null }, { revision: null }, { problem: 'offline' }, { network: 'closed' }, { lastReply: 0 },
    { lastReply: null }, { lastReply: undefined }, { lastReply: 7 }, { historyCompletion: 41 },
    { messages: [...s.messages, { user: true }] }]) assert.equal(replyIndex({ ...s, ...patch }, c), -1);
  assert.equal(replyIndex(s, { ...c, archived: true }), -1);
  for (const changed of [{ completedAt: 43 }, { tag: card('other').tag }, { unread: false }])
    assert.equal(markVisibleReply({ ...s, cards: [{ ...c, ...changed }] }, c, 'v1', 1), undefined);
  assert.equal(markVisibleReply(s, c, 'v0', 1), undefined);
  assert.equal(markVisibleReply(s, c, 'v1', 2), undefined);
  assert.equal(markVisibleReply(s, c, 'v1', 1)[0].unread, false);
});

test('quick filters intersect search, agent and branch, excluding archives, retries and normal exits', () => {
  const cards = [
    card('approval', { approval: true, status: 'waiting' }), card('mac', { status: 'waiting' }),
    card('question', { needsMac: true, status: 'working' }), card('failed', { status: 'error', agent: 'grok' }),
    card('blocked', { status: 'blocked' }), card('exit', { status: 'exited', failedExit: true }),
    card('queued', { queuePaused: true }), card('receipt', { unread: true, agent: 'codex', branch: 'abc' }),
    card('ok', { status: 'exited' }), card('retry', { status: 'working', networkRetry: 2, unread: true }),
    card('stopped', { status: 'interrupted' }), card('hidden', { archived: true, approval: true, status: 'error', unread: true }),
  ];
  const s = { cards, issues: { receipt: { uncertain: true } }, previews: {} };
  const ids = (status, query) => filterCards(s, { status, ...query }).map(x => x.id);
  assert.deepEqual(ids('waiting'), ['approval', 'mac', 'question']);
  assert.deepEqual(cards.slice(0, 3).map(actionLabel), ['手机可审批', '需在 Mac 处理', '需在 Mac 处理']);
  assert.deepEqual(ids('issues'), ['failed', 'blocked', 'exit', 'queued', 'receipt']);
  assert.deepEqual(ids('issues', { agent: 'grok' }), ['failed']);
  assert.deepEqual(ids('unread'), ['receipt', 'retry']);
  assert.deepEqual(ids('unread', { query: '未读', agent: 'codex', branch: 'abc' }), ['receipt']);
  assert.deepEqual(ids('unread', { query: 'failed' }), []);
});

test('the offline demo exposes all three lists and only marks the reply that was viewed', () => {
  const demo = demoClient(() => {});
  const count = status => filterCards(demo.state, { status }).length;
  assert.deepEqual(['waiting', 'unread', 'issues'].map(count), [2, 2, 1]);
  const pending = filterCards(demo.state, { status: 'waiting' });
  assert.equal(pending.filter(c => c.asking).length, 1);
  assert.equal(pending.filter(c => c.approval).length, 1);
  demo.select('demo-2');
  const target = demo.state.cards.find(c => c.id === demo.state.id);
  assert.equal(count('unread'), 2);
  demo.readReply(target, demo.state.revision, replyIndex(demo.state, target));
  assert.equal(count('unread'), 1);
  demo.close();
});

test('notifications group new Mac questions, failed exits and paused queues without re-announcing a poll', () => {
  const base = ['work', 'exit', 'queue', 'selected'].map(id => card(id, { status: 'working' }));
  const next = [
    { ...base[0], needsMac: true }, { ...base[1], status: 'exited', failedExit: true },
    { ...base[2], queuePaused: true }, { ...base[3], approval: true },
  ];
  assert.equal(updateNotice(next, previous(base), 'selected').text, '3 个会话有更新');
  assert.equal(updateNotice([next[2]], previous(base)).text, next[2].title + ' 队列已暂停');
  const question = { ...base[0], asking: true };
  assert.equal(updateNotice([question], previous(next)).text, question.title + ' 待回答');
  assert.equal(updateNotice([question], previous([question])), undefined);
  assert.equal(updateNotice(next, previous(next)), undefined);
  assert.equal(updateNotice([{ ...next[0], archived: true }], previous(base)), undefined);
});

test('persistent marker count is bounded even when the Mac offers many different projects', () => {
  const disk = storage(), store = readMarkers(disk);
  const projects = Array.from({ length: 6 }, (_, i) => ({ id: projectTag('room', 'workspace' + i) }));
  const cards = Array.from({ length: 180 }, (_, i) => card(String(i), { completedAt: i + 10 }));
  for (const p of projects) sync(store, cards, [], { project: p.id, projects });
  const saved = JSON.parse(disk.contents);
  assert.equal(saved.length, 1024);
  assert.equal(saved.at(-1)[0], projects.at(-1).id + ':' + cards.at(-1).tag);
  assert(saved.every(([key, val]) => key.length === 49 && Number.isSafeInteger(val)));
});
