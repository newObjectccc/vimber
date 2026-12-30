import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/language.js';
import { agentState } from '../src/agent-status.js';
import { age, hasUnread, markRead, observeTurn, replyLabel, restoreReplies } from '../src/replies.js';
import { replyTime } from '../src/canvas-dom.js';
import { fromLayout, toLayout } from '../src/consensus.js';

const start = Date.UTC(2026, 11, 30, 1, 20);
const session = () => ({ id: 'a', agent: 'codex', startedAt: start - 1000 });

test('only completed turns create an unread reply, independent of activity, prompts and failures', () => {
  const c = session();
  for (const event of ['SessionStart', 'task_started', 'PermissionRequest', 'StopFailure', 'turn_aborted', 'Stop', null]) {
    const snap = { exists: true, activity: start, event, eventAt: start, hook: event === 'Stop' ? { error:'401' } : {} };
    observeTurn(c, agentState(c, snap, start, '').status, snap.eventAt, start);
    assert.equal(hasUnread(c), false, event);
  }
  for (const [i, event] of ['Stop', 'task_complete'].entries()) {
    const snap = { exists: true, activity: start, event, eventAt: start + i * 2000 };
    observeTurn(c, agentState(c, snap, start, '').status, snap.eventAt, start + 4000);
    assert.ok(hasUnread(c));
    assert.equal(c.completedAt, snap.eventAt);
    markRead(c, snap.eventAt + 100);
  }
});

test('a new completion between polls replaces the old one, while a repeated or stale completion cannot undo a read', () => {
  const c = session();
  observeTurn(c, 'done', start, start + 2000);
  assert.equal(replyLabel(c, 'done', start + 180000), '未读 · 3 分钟前');
  markRead(c, start + 190000);
  for (const at of [start, start - 50, start + 189000]) {
    observeTurn(c, 'done', at, start + 200000);
    assert.equal(hasUnread(c), false);
  }
  observeTurn(c, 'done', start + 200000, start + 200500);
  assert.ok(hasUnread(c));
  for (const status of ['working', 'waiting', 'error', 'exited']) {
    observeTurn(c, status, start + 300000, start + 300500);
    assert.ok(hasUnread(c));
    assert.equal(c.completedAt, start + 200000);
  }
  markRead(c, start + 400000);
  assert.equal(replyLabel(c, 'working'), '');
});

test('opening a terminal before its first completion poll covers only events already delivered', () => {
  const c = session();
  markRead(c, start + 1000);
  observeTurn(c, 'done', start, start + 1500);
  assert.equal(hasUnread(c), false);
  assert.equal(replyLabel(c, 'done', start + 1500), '刚刚');
  observeTurn(c, 'done', start + 1001, start + 2000);
  assert.ok(hasUnread(c));
  assert.equal(c.completedAt, start + 1001);
});

test('legacy cards with delayed logs stay quiet, notes and unsent drafts have no read history', () => {
  const c = { ...session(), sid: 'existing' };
  const other = [{ kind: 'note' }, { kind: 'markdown' }, { planned: true, draft: 'Next task' }];
  restoreReplies([c, ...other], start + 100);
  observeTurn(c, 'idle', 0, start + 500);
  observeTurn(c, 'done', start, start + 1500);
  assert.equal(hasUnread(c), false);
  for (const card of other) {
    markRead(card, start + 500);
    assert.equal(card.readThrough, undefined);
    assert.equal(hasUnread(card), false);
  }
});

test('a missing timestamp uses the first observed transition, never refresh time or a prior process', () => {
  const c = session();
  observeTurn(c, 'done', start - 10000, start);
  assert.equal(c.completedAt, undefined);
  observeTurn(c, 'working', start, start);
  observeTurn(c, 'done', 0, start + 2000);
  assert.ok(hasUnread(c));
  markRead(c, start + 3000);
  for (const at of [0, null, undefined, NaN]) observeTurn(c, 'done', at, start + 60000);
  assert.equal(c.completedAt, start + 2000);
  assert.equal(hasUnread(c), false);
  observeTurn(c, 'working', 0, start + 61000);
  observeTurn(c, 'done', undefined, start + 62000);
  assert.ok(hasUnread(c));
});

test('old completed cards stay quiet, active turns can finish offline, and read history survives a layout round trip', () => {
  const c = { ...session(), lastStatus:'done' };
  const archived = { ...session(), id:'b', lastStatus:'working', archivedAt:start - 300 };
  const note = { kind:'note', id:'n' };
  restoreReplies([c, archived, note], start + 100);
  assert.deepEqual(note, {kind:'note', id:'n'});
  observeTurn(c, 'idle', 0, start + 200);
  observeTurn(c, 'done', start, start + 300);
  observeTurn(archived, 'done', start, start + 300);
  const layout = fromLayout(JSON.parse(JSON.stringify(toLayout({ cards:[c, note], archive:[archived] }))));
  restoreReplies([...layout.cards, ...layout.archive], start + 60000);
  assert.equal(hasUnread(layout.cards[0]), false);
  assert.equal(hasUnread(layout.archive[0]), true);
  assert.equal(replyLabel(layout.cards[0], 'done', start + 60000), '1 分钟前');
  observeTurn(layout.cards[0], 'done', start + 80000, start + 90000);
  assert.ok(hasUnread(layout.cards[0]));
});

test('elapsed labels update at minute, hour and day boundaries in both languages, with an absolute tooltip', t => {
  t.after(() => setLanguage('zh-CN'));
  const labels = () => [-1, 0, 59999, 60000, 3599999, 3600000, 86400000].map(elapsed => age(start, start + elapsed));
  assert.deepEqual(labels(), ['刚刚','刚刚','刚刚','1 分钟前','59 分钟前','1 小时前','1 天前']);
  setLanguage('en');
  assert.deepEqual(labels(), ['Just now','Just now','Just now','1m ago','59m ago','1h ago','1d ago']);
  const label = replyLabel({ completedAt: start }, 'done', start + 180000);
  assert.equal(label, 'Unread · 3m ago');
  const html = replyTime(start, label, true);
  assert.match(html, /datetime="2026-12-30T01:20:00.000Z"/);
  assert.match(html, /Reply completed at/);
  assert.ok(html.includes(label));
});
