import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EditHistory, allCards, makeCard } from '../src/canvas.js';
import {
  dialogue,
  excerpt,
  forkPositions,
  handover,
  locateTurn,
  route,
  selectedTurns,
  short,
} from '../src/fork-model.js';
import { W, H, STEP } from '../src/model.js';

function turns(n = 5) {
  return Array.from({ length: n }, (_, i) => ({
    id: 'turn-' + i,
    complete: i !== n - 1,
    messages: [
      { role: 'user', text: '相同问题' },
      { role: 'assistant', text: '回复 ' + (i + 1) + '\n  缩进内容' },
    ],
  }));
}

test('native forks are limited to an unfiltered Codex prefix, draft handoffs stay explicit', () => {
  const data = { native: true },
    options = { native: true, scope: 'full' };
  assert.equal(route('codex', data, options), 'native');
  assert.equal(route('codex', { native: false }, options), 'replay');
  for (const scope of ['selected', 'summary']) assert.equal(route('codex', data, { ...options, scope }), 'replay');
  for (const agent of ['pi', 'claude']) assert.equal(route(agent, data, options), 'replay');
  for (const agent of ['droid', 'grok']) assert.equal(route(agent, data, options), 'draft');
  for (const agent of ['codex', 'pi', 'claude'])
    assert.equal(route(agent, data, { ...options, draftOnly: true }), 'draft');
});

test('a search hit or a repeated line maps by the exact prefix, never by guesswork', () => {
  const t = turns(),
    text = dialogue(t, 'codex');
  const point = (offset) => ({ text, offset, log: true, agent: 'codex' });
  assert.equal(locateTurn(t), 3);
  assert.equal(locateTurn(t, point(0)), 0);
  assert.equal(locateTurn(t, point(text.indexOf('相同问题', text.indexOf('回复 2')))), 2);
  assert.equal(locateTurn(t, point(text.indexOf('回复 5'))), -1);
  const prior = dialogue(t.slice(0, 2), 'codex');
  assert.equal(locateTurn(t, { ...point(prior.length), text: prior }), 1);
  const clipped = text.slice(text.indexOf('回复 2'));
  assert.equal(locateTurn(t, { ...point(clipped.indexOf('相同问题')), text: clipped }), -1);
  assert.equal(locateTurn(t, { ...point(0), text: '' }), -1);
  assert.equal(locateTurn(t, { text: '回复 3', offset: 1 }), 2);
  assert.equal(locateTurn(t, { text: '回复 5', offset: 1 }), -1);
  assert.equal(locateTurn(t, { text: '过滤过的内容', offset: 0 }), -1);
  assert.equal(locateTurn(t, { text: '  缩进内容', offset: 0 }), -1);
});

test('reader can group adjacent assistant items without changing the cutoff', () => {
  const t = turns();
  t[0].messages.push({ role: 'assistant', text: '继续回复' });
  const text = dialogue(t, 'pi').replace('\n\n── pi ──\n继续', '\n继续');
  const at = (offset) => locateTurn(t, { text, offset, log: true, agent: 'pi' });
  assert.equal(at(text.indexOf('继续')), 0);
  assert.equal(at(text.indexOf('相同问题', text.indexOf('继续'))), 1);
  assert.equal(at(text.indexOf('回复 4')), 3);
});

test('all, selected and summary never add future turns or extra instructions', () => {
  const t = turns();
  const opt = { end: 2, scope: 'full', picked: new Set([2, 0, 3]), summary: '  修订后只读  ' };
  assert.deepEqual(selectedTurns(t, opt), t.slice(0, 3));
  assert.deepEqual(selectedTurns(t, { ...opt, end: -1 }), []);
  const pick = selectedTurns(t, { ...opt, scope: 'selected' });
  assert.deepEqual(pick, [t[0], t[2]]);
  const joined = handover(pick, 'codex', '检查边界');
  assert.match(joined, /回复 1\n  缩进内容[\s\S]*回复 3[\s\S]*新任务 ──\n检查边界$/);
  assert.doesNotMatch(joined, /回复 [245]/);
  const summary = selectedTurns(t, { ...opt, scope: 'summary' });
  assert.deepEqual(summary, [{ messages: [{ role: 'user', text: '【分叉摘要 · 仅供参考】\n修订后只读' }] }]);
  assert.deepEqual(selectedTurns(t, { ...opt, scope: 'summary', summary: '\n ' }), []);
});

test('offline excerpt explicitly marks omissions and avoids split surrogate pairs', () => {
  const s = excerpt(turns(30));
  assert.match(s, /第 1 轮[\s\S]*省略 23 轮[\s\S]*第 30 轮/);
  assert.doesNotMatch(s, /第 4 轮/);
  assert.equal(short('文🕊字', 2), '文…');
});

test('new siblings prefer an unobstructed adjacent column and avoid previous branches', () => {
  const source = { x: 11, y: -65 };
  const cards = [source, { x: source.x + W + STEP, y: source.y }];
  const first = forkPositions(source, cards, 3);
  assert.equal(first[0].x, source.x - W - STEP * 2);
  assert.equal(first[1].y, source.y);
  assert.equal(first[2].y - first[1].y, H + STEP);
  for (let i = 0; i < 12; i++) {
    const siblings = forkPositions(source, cards, 4);
    for (const next of siblings) {
      assert.ok(cards.every((c) => Math.abs(c.x - next.x) >= W + 16 || Math.abs(c.y - next.y) >= H + 16));
      cards.push(next);
    }
  }
});

test('undo shelves all forks as one edit and redo preserves the immutable IDs and started session', () => {
  const state = { ws: '/project', cards: [], archive: [], groups: [], templates: [], marks: {}, batches: {} };
  const history = new EditHistory();
  const make = (a, props) => makeCard(state, { x: 0, y: 0 }, a, a, undefined, props);
  const source = make('codex', { sid: 'original' });
  history.edit(state, '分叉会话', () => {
    for (const agent of ['pi', 'claude'])
      make(agent, { id: 'fork-' + agent, fork: { parent: source.id }, planned: true, cwd: '/independent/' + agent });
  });
  state.cards[1].sid = 'started';
  history.apply(state, false, () => {});
  assert.deepEqual(state.cards, [source]);
  assert.equal(state.archive.length, 2);
  history.apply(state, true, () => {});
  assert.deepEqual(
    allCards(state).map((c) => c.id),
    [source.id, 'fork-pi', 'fork-claude']
  );
  assert.equal(state.archive.length, 0);
  assert.equal(state.cards[1].sid, 'started');
  assert.equal(state.cards[2].cwd, '/independent/claude');
});
