import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sidebarModel, halfPageIndex, sidebarCursor } from '../src/sidebar.js';
import { emptyFilter, filterBar, sidebarFilters, statusOptions } from '../src/sidebar-filters.js';
import { sessionIndex } from '../src/session-switcher.js';
import { sessionLabels } from '../src/agent-status.js';
import { fromLayout, toLayout } from '../src/consensus.js';
import { revealRow, rowWindow, followingRow, rowPosition } from '../src/list-window.js';
import { guide } from '../src/keys.js';

test('keyboard order and counts include folded, archived, hidden and mixed projects correctly', () => {
  const state = {
    workspaces: [{ path: '/a' }, { path: '/b' }, { path: '/c' }],
    folded: { '/b': true }, shownWorkspaces: ['/c'],
    cards: [
      { id: 'right', ws: '/a', x: 380, y: 0, kind: 'note' },
      { id: 'later', ws: '/a', x: 0, y: 230, kind: 'markdown' },
      { id: 'hidden', ws: '/b', x: 0, y: 0, waiting: true },
      { id: 'left', ws: '/a', x: 0, y: 0 },
      { id: 'removed', ws: '/d', x: 0, y: 0 },
    ],
    archive: [{ id: 'first', ws: '/a', waiting: true }, { id: 'second', ws: '/a' }, { id: 'old', ws: '/b' }],
  };
  const plugins = [{ type: 'plugin', key: 'plugin:work-station' }];
  const host = { statusOf: c => c.waiting ? 'waiting' : 'idle', snaps: new Map() };
  const { groups, rows, indices } = sidebarModel(state, plugins, host);
  assert.deepEqual(rows.map(r => r.key), ['plugin:work-station', 'ws:/a', 'left', 'right', 'later', 'first', 'second', 'ws:/b', 'ws:/c']);
  assert.deepEqual(groups.map(({ head, start, size }) => [head.count, head.waiting, start, size]),
    [[3, 1, 2, 5], [1, 1, 8, 0], [0, 0, 9, 0]]);
  for (const [i, row] of rows.entries()) {
    assert.equal(indices.get(row.key), i);
    if (row.c) assert.equal(groups[row.group].head.ws, row.ws);
  }
  assert.equal(plugins.length, 1);
  state.folded['/b'] = false;
  assert.equal(sidebarModel(state, [], host).rows.at(-2).key, 'old');
});

function mixedSidebar() {
  const card = (id, status, ws = '/a', extra = {}) => ({ id, status, ws, x: 0, y: 0, ...extra });
  const state = {
    workspaces: ['/a','/b','/c'].map(path => ({ path, name: path.slice(1) })),
    folded: {}, shownWorkspaces: ['/a'], ws: '/a', cur: 'ok',
    cards: [
      card('md', null, '/a', { kind: 'markdown' }), card('ok', 'done'), card('ask', 'waiting'),
      card('bad', 'error', '/b', { x: 380 }), card('live', 'working', '/b'), card('boot', 'starting'),
      card('note', null, '/c', { kind: 'note' }), card('removed', 'working', '/gone'),
      card('failed', 'exited'), card('normal', 'exited'), card('sleep', 'saved'),
      card('station', 'saved', '/b', { stationRun: 'run' }), card('todo', 'planned'),
    ],
    archive: [
      card('shelf', 'working'), card('shelfAsk', 'blocked', '/b'),
      card('old-note', null, '/a', { kind: 'note' }), card('old-md', null, '/c', { kind: 'markdown' }),
    ],
  };
  const host = { statusOf: c => { assert.ok(!c.kind); return c.status; },
    snaps: new Map([['failed', { exitCode: 1 }], ['normal', { exitCode: 0 }]]) };
  const entries = [{ type: 'plugin', key: 'plugin:tools' }], filter = sidebarFilters(state);
  const model = () => sidebarModel(state, entries, host, filter);
  const keys = () => model().rows.map(r => r.key);
  return { state, host, filter, model, keys };
}

test('a running card with several questions counts once in each filter, including on the shelf', () => {
  const { state, host, filter, model, keys } = mixedSidebar();
  const before = structuredClone(state);
  host.snaps.set('live', { pendingQuestions: 2 });
  host.snaps.set('shelf', { pendingQuestions: 1 });
  const strip = () => sessionIndex(state, host, false).counts;
  assert.deepEqual(strip(), { all: 12, pending: 6, running: 3, unread: 0, archived: 2 });
  filter.apply('pending');
  assert.equal(model().counts.pending, 6);
  assert.deepEqual(model().groups.map(g => g.head.waiting), [3, 3]);
  for (const scope of ['pending', 'running']) {
    if (scope === 'running') filter.apply(scope);
    for (const id of ['live', 'shelf']) assert.equal(keys().filter(k => k === id).length, 1);
  }
  host.snaps.delete('live');
  host.snaps.delete('shelf');
  assert.equal(strip().pending, 4);
  assert.equal(model().counts.running, 3);
  assert.deepEqual(state, before);
});

test('sessions-only removes notes and consensus from both shelves without changing the canvas or plugin list', () => {
  const { state, filter, model, keys } = mixedSidebar();
  const before = structuredClone(state), original = keys();
  filter.apply('sessions');
  assert.deepEqual(keys(), original.filter(key => !['md','old-md','note','old-note','ws:/c'].includes(key)));
  assert.deepEqual(model().groups.map(g => [g.head.count, g.head.waiting, g.size]), [[8,2,8],[4,2,4]]);
  assert.equal(keys()[0], 'plugin:tools');
  assert.deepEqual(state, { ...before, sideSessionsOnly: true });
  assert.ok(fromLayout(toLayout(state)).sideSessionsOnly);
  filter.apply('sessions');
  assert.deepEqual(keys(), original);
});

test('an offset note cannot reorder the sessions left behind by a filter', () => {
  const { state, filter, keys } = mixedSidebar();
  state.cards = [
    { id:'note', ws:'/a', kind:'note', x:0, y:0 },
    { id:'right', ws:'/a', status:'done', x:760, y:80 },
    { id:'left', ws:'/a', status:'done', x:380, y:160 },
  ];
  state.archive = [];
  assert.deepEqual(keys().slice(2,5), ['note','right','left']);
  filter.apply('done');
  assert.deepEqual(keys().slice(2), ['right','left']);
});

test('status results and counts agree with the title bar across hidden projects and archived sessions', () => {
  const { state, host, filter, model, keys } = mixedSidebar();
  for (const c of [...state.cards, ...state.archive]) {
    if (['ok', 'live', 'shelfAsk', 'md', 'old-note', 'removed'].includes(c.id)) c.completedAt = 100;
  }
  const all = sessionIndex(state, host, false).counts;
  const counts = model().counts;
  for (const [key, count] of Object.entries(all)) assert.equal(counts[key], count);
  assert.deepEqual(all, { all: 12, pending: 4, running: 3, unread: 3, archived: 2 });
  assert.deepEqual(model().groups.map(g => g.head.unread), [1, 2, 0]);
  for (const [scope, expected] of Object.entries({
    unread: ['ok','live','shelfAsk'],
    pending: ['ask','failed','bad','shelfAsk'], running: ['boot','shelf','live'],
    archived: ['shelf','shelfAsk'], planned: ['todo','station'], saved: ['sleep'],
    done: ['ok'], starting: ['boot'], working: ['shelf','live'], exited: ['failed','normal'],
    error: ['bad'], blocked: ['shelfAsk'], waiting: ['ask'], idle: [], interrupted: [],
  })) {
    filter.apply(scope);
    const result = model();
    assert.deepEqual(result.rows.filter(r => r.c).map(r => r.key), expected, scope);
    assert.deepEqual(result.counts, counts);
    assert.equal(counts[scope] || 0, expected.length);
    assert.ok(result.groups.every(g => g.size && g.size === g.head.count));
    assert.ok(!keys().includes('ws:/c'));
    result.rows.forEach((r, i) => assert.equal(result.indices.get(r.key), i));
    assert.match(statusOptions(result), new RegExp('data-action="' + scope + '" aria-checked="true"'));
  }
  for (const key of Object.keys(sessionLabels)) assert.match(statusOptions(model()), new RegExp('data-action="' + key + '"'));
});

test('a status temporarily exposes folded matches and restores both fold and sessions-only preferences', () => {
  const { state, filter, keys, model } = mixedSidebar();
  state.folded['/b'] = true;
  const original = keys();
  filter.apply('running');
  assert.deepEqual(keys(), ['plugin:tools','ws:/a','boot','shelf','ws:/b','live']);
  filter.folded['/a'] = true;
  assert.deepEqual(keys(), ['plugin:tools','ws:/a','ws:/b','live']);
  assert.deepEqual(state.folded, { '/b': true });
  assert.equal(model().groups[0].head.count, 2);
  filter.apply('all');
  assert.deepEqual(keys(), original);
  filter.apply('sessions');
  const onlySessions = keys();
  filter.apply('pending');
  assert.ok(keys().includes('bad'));
  assert.equal(sidebarFilters(fromLayout(toLayout(state))).status, 'all');
  filter.apply('all');
  assert.deepEqual(keys(), onlySessions);
  filter.apply('pending');
  filter.apply('sessions');
  assert.deepEqual(keys(), original);
});

test('live status changes leave the cursor on a heading or empty state, never on an unrelated session', () => {
  const { state, filter, model } = mixedSidebar();
  filter.apply('pending');
  assert.equal(sidebarCursor(model(), 'ask', '/a'), 'ask');
  state.cards.find(c => c.id === 'ask').status = 'done';
  assert.equal(sidebarCursor(model(), 'ask', '/a'), 'ws:/a');
  state.cards.find(c => c.id === 'failed').status = 'done';
  assert.equal(sidebarCursor(model(), 'ws:/a', '/a'), 'ws:/b');
  filter.apply('idle');
  assert.equal(sidebarCursor(model(), 'ok', '/a'), null);
  assert.match(emptyFilter(model()), /暂无「空闲」会话/);
  assert.match(emptyFilter(model()), /清除状态筛选/);
  assert.match(filterBar(model()), /data-side-filter="all"/);
  state.cards.find(c => c.id === 'ok').status = 'idle';
  assert.equal(emptyFilter(model()), '');
  assert.equal(sidebarCursor(model(), null, '/a'), 'ws:/a');
  assert.equal(sidebarCursor(model(), 'plugin:tools', '/a'), 'plugin:tools');
  assert.equal(state.cur, 'ok');
});

test('a project of only notes has a way out of sessions-only mode', () => {
  const { state, filter, model, keys } = mixedSidebar();
  state.cards = state.cards.filter(c => c.kind);
  state.archive = [];
  filter.apply('sessions');
  assert.match(emptyFilter(model()), /显示全部卡片/);
  assert.deepEqual(keys(), ['plugin:tools']);
  filter.apply('sessions');
  assert.ok(keys().includes('note'));
  assert.equal(emptyFilter(model()), '');
  filter.apply('sessions');
  state.workspaces = [];
  assert.equal(sidebarCursor(model(), null, null), 'plugin:tools');
  assert.equal(emptyFilter(model()), '');
});

test('viewport includes partial rows with a bounded margin even at large scroll offsets', () => {
  for (const height of [87, 151.2, 240, 554, 1200]) {
    for (const pitch of [20, 23, 25.2, 33.6]) {
      for (const total of [0, 1, 3, 20, 1000, 100000]) {
        for (const top of [-height * 3, -1, 0, 1.5, total * pitch / 2, total * pitch - height, total * pitch + height]) {
          const [first, end] = rowWindow(total, pitch, top, height);
          assert.ok(first >= 0 && first <= end && end <= total);
          assert.ok(end - first <= Math.ceil(height * 3 / pitch) + 1);
          for (let i = Math.max(0, Math.floor(top / pitch)); i < Math.min(total, Math.ceil((top + height) / pitch)); i++) {
            assert.ok(i >= first && i < end);
          }
        }
      }
    }
  }
  assert.deepEqual(rowWindow(1000, 23, 150, 0), [0, 0]);
  assert.deepEqual(rowWindow(20, 23, -900, 200), [0, 0]);
  assert.deepEqual(rowWindow(20, 23, 900, 200), [0, 0]);
});

test('a fixed pool absorbs short reversals at either end without remounting', () => {
  const range = top => rowWindow(1000, 23, top, 552);
  for (const i of [0, 18, 24]) assert.deepEqual(range(23 * i), [0, 72]);
  assert.deepEqual(range(23 * 25), [1, 73]);
  for (const i of [960, 976]) assert.deepEqual(range(23 * i), [928, 1000]);
  assert.deepEqual(rowWindow(5, 23, 0, 552), [0, 5]);
});

test('resizing keeps a manual reading position distinct from a clamped keyboard jump', () => {
  const list = { scrollTop: 925, clientHeight: 75, scrollHeight: 1000 };
  assert.equal(followingRow(list, 925), true);
  assert.equal(followingRow(list, 940), true);
  assert.equal(followingRow(list, 0), false);
  assert.equal(followingRow(list, null), false);
  list.scrollTop = 500;
  assert.equal(followingRow(list, 925), false);
  assert.equal(rowPosition(12599.75, 25.2), 500);
  assert.equal(rowPosition(12599.75, 25.2) * 33.6, 16800);
  assert.equal(rowPosition(2005, 20), 100.25);
});

test('nearest edge respects the sticky project heading and fractional viewport size', () => {
  const list = { scrollTop: 130, getBoundingClientRect: () => ({ height: 240.5625 }) };
  revealRow(list, 200, 29, 31);
  assert.equal(list.scrollTop, 130);
  revealRow(list, 159.4, 29, 31);
  assert.equal(list.scrollTop, 128);
  revealRow(list, 340, 29, 31);
  assert.equal(list.scrollTop, 129);
  revealRow(list, 39999.5, 25.2);
  assert.equal(list.scrollTop, 39785);
});

test('a half page follows actual positions through plugins, toolbar, projects and sessions', () => {
  const positions = [0, 43, 86, 129, 172, 260, 291, 314, 337, 360, 383, 406, 429, 452];
  const jump = (i, dir, height = 240) => halfPageIndex(i, dir, positions.length, height, n => positions[n]);
  assert.equal(jump(0, 1), 3);
  assert.equal(jump(3, -1), 0);
  assert.equal(jump(3, 1), 5);
  assert.equal(jump(6, 1), 11);
  assert.equal(jump(11, -1), 6);
  assert.equal(jump(0, -1), 0);
  assert.equal(jump(11, 1), 13);
  assert.equal(jump(13, 1), 13);
  assert.equal(jump(4, 1, 40), 5);
});

test('sidebar hints keep navigation visible on every row type', () => {
  for (const row of ['plugin', 'ws', 'open', 'old']) {
    const tips = guide({ pane: 'side', mode: 'normal', toks: [] }, { row, hasWorkspace: true });
    for (const key of ['j k', '⌃d ⌃u', 'gg G', '⌘K', 't', 'f']) assert.ok(tips.keys.some(([label]) => label === key), row + ' ' + key);
  }
});
