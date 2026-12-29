import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { menuButton, neighborAfterDelete, rowActions } from '../src/sidebar-menu.js';
import { isHostCommand } from '../src/plugins/registry.js';
import { guide } from '../src/keys.js';

const row = (type, key, ws = 'atlas', c = {}) => ({ type, key, ws, c: { id: key, ws, ...c } });
const actions = (r, snap) => Object.fromEntries(rowActions(r, snap).map(a => [a.key, a.command]));
const hints = ctx => Object.fromEntries(guide({ mode: 'normal', pane: 'side', toks: [] },
  { hasWorkspace: true, hasCards: true, ...ctx }).keys);

test('open and archived sessions use the same r/c/d commands, with history distinct from clone', () => {
  const common = { r: 'rename', c: 'copy', d: 'delete' };
  for (const type of ['open', 'old']) {
    const r = row(type, 'source', 'atlas', { agent: 'codex', sid: 'saved' });
    const expected = { ...common, ...(type === 'open' ? { a: 'archive' } : { l: 'restore' }) };
    assert.deepEqual(actions(r), expected);
    assert.deepEqual(actions(r, { exists: true, dead: true }), expected);
    assert.deepEqual(actions(r, { exists: true, dead: false }), { ...expected, s: 'stop' });
    assert.equal(rowActions(r).find(item => item.key === 'c').label, '复制对话…');
    const keys = hints({ row: type });
    assert.deepEqual([keys.m, keys.r, keys.c, keys.d], ['操作', '重命名', '复制对话', '删除']);
  }
  assert.ok(isHostCommand('copy') && isHostCommand('clone'));
});

test('project, plugin, missing and Markdown rows never expose the active session actions', () => {
  for (const r of [undefined, { type: 'open' }, row('ws', 'w'), row('plugin', 'p'), row('old', 'md', 'atlas', { kind: 'markdown' })]) {
    assert.deepEqual(rowActions(r, { exists: true }), []);
  }
  for (const context of [{ row: 'ws' }, { row: 'plugin' }, { row: 'open', markdown: true }]) {
    for (const key of ['r', 'c', 'd', 'm']) assert.ok(!(key in hints(context)));
  }
  const note = row('old', 'n', 'atlas', { kind: 'note', toolOpened: true });
  assert.equal(hints({ row: 'old', note: true }).c, '复制便签');
  assert.equal(rowActions(note).find(item => item.key === 'c').label, '复制便签');
  assert.equal(actions(note, { exists: true }).s, undefined);
});

test('deletion stays among peers in the same workspace or returns to the project header', () => {
  const active = row('open', 'live'), a = row('old', 'a'), b = row('old', 'b'), c = row('old', 'c');
  const other = row('old', 'next', 'orbit');
  const rows = [active, a, b, c, other];
  assert.equal(neighborAfterDelete(rows, a.c), 'b');
  assert.equal(neighborAfterDelete(rows, b.c), 'c');
  assert.equal(neighborAfterDelete(rows, c.c), 'b');
  assert.equal(neighborAfterDelete(rows, active.c), 'ws:atlas');
  assert.equal(neighborAfterDelete([active, b, other], b.c), 'ws:atlas');
  assert.equal(neighborAfterDelete([active, other], c.c), 'ws:atlas');
});

test('the row menu trigger treats card titles as text', () => {
  const html = menuButton('a" <draft> & b');
  assert.match(html, /aria-label="a&quot; &lt;draft&gt; &amp; b 的操作"/);
  assert.match(html, /aria-haspopup="menu"/);
  assert.doesNotMatch(html, /<draft>/);
});
