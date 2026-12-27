import test from 'node:test';
import assert from 'node:assert/strict';
import { sidebarModel, halfPageIndex } from '../src/sidebar.js';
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
  const { groups, rows, indices } = sidebarModel(state, plugins, c => c.waiting);
  assert.deepEqual(rows.map(r => r.key), ['plugin:work-station', 'ws:/a', 'left', 'right', 'later', 'first', 'second', 'ws:/b', 'ws:/c']);
  assert.deepEqual(groups.map(({ head, start, size }) => [head.count, head.waiting, start, size]),
    [[3, 1, 2, 5], [1, 1, 8, 0], [0, 0, 9, 0]]);
  for (const [i, row] of rows.entries()) {
    assert.equal(indices.get(row.key), i);
    if (row.c) assert.equal(groups[row.group].head.ws, row.ws);
  }
  assert.equal(plugins.length, 1);
  state.folded['/b'] = false;
  assert.equal(sidebarModel(state, [], () => false).rows.at(-2).key, 'old');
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
    for (const key of ['j k', '⌃d ⌃u', 'gg G', '⌘K']) assert.ok(tips.keys.some(([label]) => label === key), row + ' ' + key);
  }
});
