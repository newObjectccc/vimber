import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { H, W, STEP } from '../src/model.js';
import {
  EditHistory,
  allCards,
  appendText,
  arrange,
  cardTitles,
  compositionId,
  distribute,
  draftList,
  expandSelection,
  fixFocus,
  groupOf,
  interpolate,
  makeCard,
  overlaps,
  rectangle,
  reveal,
  setGroup,
  shelve,
  swap,
  taskChange,
  toggleTask,
  translate,
  unshelve,
  visible,
} from '../src/canvas.js';
import { guide, prefixGuide } from '../src/keys.js';
import { blockReason, recipient } from '../src/send.js';

test('only namesakes in the same project and agent or document type need numbers', () => {
  const base = { ws: '/one', agent: 'codex', title: '接口验收' };
  const cards = [
    { ...base }, { ...base, agent: 'pi' }, { ...base, ws: '/two' },
    { ...base, kind: 'note' }, { ...base, kind: 'markdown' }, { ...base, branch: 'patch' },
    { ...base, kind: 'note', agent: 'note' }, { ...base, title: '支付验收' }
  ];
  const before = structuredClone(cards);
  const display = cardTitles(cards);
  assert.deepEqual(cards.map(display), [
    '#1 接口验收', '接口验收', '接口验收', '#1 接口验收', '接口验收', '#2 接口验收', '#2 接口验收', '支付验收'
  ]);
  assert.equal(display({ ...base }), base.title); // archived, outside the active cards
  assert.deepEqual(cards, before);
});

test('moving or regrouping a card preserves numbering, renaming removes it when unique', () => {
  const cards = [0, 1, 2].map(i => ({ ws: '/one', agent: 'codex', title: '新会话', x: i * W }));
  cards[0].x = 4 * W;
  cards[1].group = 'g';
  assert.deepEqual(cards.map(cardTitles(cards)), ['#1 新会话', '#2 新会话', '#3 新会话']);
  cards[0].title = '数据库';
  cards[1].title = '前端';
  assert.deepEqual(cards.map(cardTitles(cards)), ['数据库', '前端', '新会话']);
});

function board(n = 4) {
  const state = {
    cards: [],
    archive: [],
    ws: '/work',
    groups: [],
    templates: [],
    batches: {},
    marks: {},
    cur: null,
  };
  const history = new EditHistory();
  const add = (title, props) => makeCard(state, { x: 0, y: 0 }, 'codex', title, undefined, props);
  for (let i = 0; i < n; i++) add('Card ' + (i + 1));
  arrange(state.cards, state.cards);
  state.cur = state.cards[0]?.id ?? null;
  const open = (path) => {
    state.ws = path;
  };
  return {
    state,
    history,
    add,
    cards: state.cards,
    undo: () => history.apply(state, false, open),
    redo: () => history.apply(state, true, open),
  };
}

test('HJKL and large counts cannot overlap or tunnel past a neighbor', () => {
  const {
    cards: [a, b, c, d],
    cards,
  } = board();
  assert.equal(translate(cards, [c], 'k', 2), 0);
  assert.equal(translate(cards, [a], 'l', 99), 0);
  assert.equal(translate(cards, [a, c], 'h', 3), 3);
  assert.equal(translate(cards, [a, c], 'l', 99), 3);
  assert.equal(a.x, c.x);
  assert.equal(b.x, d.x);
  assert.equal(c.y - a.y, H + STEP);
  assert.equal(b.x - a.x, W + STEP);
  assert.equal(translate(cards, [a, b, c, d], 'j', 5), 5);
});

test('preexisting overlaps can be separated and arranging a selection avoids fixed cards', () => {
  const {
    cards,
    cards: [a, b, c, d],
  } = board();
  b.x = a.x;
  assert.equal(translate(cards, [a], 'h', 1), 1);
  const others = structuredClone([c, d]);
  a.y = c.y;
  b.y = d.y;
  arrange(cards, [a, b]);
  assert.deepEqual([c, d], others);
  for (const x of cards) for (const y of cards) if (x !== y) assert.equal(overlaps(x, y), false);
});

test('snap, swap, rectangle and repeated arrangement are stable', () => {
  const {
    cards,
    cards: [a, b, c, d],
  } = board();
  const p = a.x;
  a.x += 12;
  arrange(cards, [a]);
  assert.equal(a.x, p);
  assert.deepEqual(
    rectangle(cards, b, c),
    [a, b, c, d].map((x) => x.id)
  );
  assert.deepEqual(rectangle(cards, a, b), [a.id, b.id]);
  assert.ok(swap(cards, a, 'l'));
  assert.equal(b.x, p);
  assert.equal(swap(cards, b, 'h'), false);
  arrange(cards, cards);
  const first = structuredClone(cards);
  arrange(cards, cards);
  assert.deepEqual(cards, first);
});

test('groups preserve identity and visibility; jumping to a hidden member reveals it', () => {
  const {
    state,
    cards: [a, b, c],
  } = board();
  setGroup(state, [a, b], 'UI');
  groupOf(state, b).folded = true;
  state.cur = b.id;
  fixFocus(state);
  assert.equal(state.cur, a.id);
  assert.equal(visible(state).length, 3);
  assert.deepEqual(expandSelection(state, [a.id]), [a, b]);
  assert.deepEqual(expandSelection(state, [c.id]), [c]);
  reveal(state, b);
  assert.equal(visible(state).length, 4);
  setGroup(state, [a, b], null);
  assert.deepEqual(state.groups, []);
});

test('shelving and restoring retains drafts, native IDs and live state through undo and redo', () => {
  const {
    state,
    cards: [a, b],
    history,
    undo,
    redo,
  } = board();
  Object.assign(a, { draft: 'hello', sid: '1', startedAt: 2 });
  history.edit(state, 'shelve', () => shelve(state, [a, b]));
  assert.deepEqual(state.archive, [a, b]);
  Object.assign(a, { lastStatus: 'done', sid: 'updated', preview: ['response'] });
  assert.equal(undo(), 'shelve');
  assert.equal(state.cur, a.id);
  assert.equal(state.cards[0].sid, 'updated');
  assert.deepEqual(a.preview, ['response']);
  assert.equal(redo(), 'shelve');
  assert.deepEqual(state.archive, [a, b]);
  history.edit(state, 'recover', () => unshelve(state, a));
  assert.equal(state.cur, a.id);
  assert.equal(a.draft, 'hello');
  undo();
  redo();
  assert.equal(new Set(allCards(state)).size, 4);
  assert.equal(allCards(state).length, 4);
  assert.deepEqual(state.archive, [b]);
});

test('the last card can be put back; undo creation never loses a subsequently started Agent', () => {
  const {
    state,
    cards: [a],
    history,
    add,
    undo,
    redo,
  } = board(1);
  history.edit(state, 'hide', () => shelve(state, [a]));
  assert.equal(state.cur, null);
  undo();
  assert.equal(state.cur, a.id);
  let b;
  history.edit(state, 'add', () => {
    b = add('B');
  });
  b.startedAt = 123;
  undo();
  assert.deepEqual(state.cards, [a]);
  assert.deepEqual(state.archive, [b]);
  redo();
  assert.deepEqual(state.cards, [a, b]);
  assert.deepEqual(state.archive, []);
});

test('a local edit is one undo action and cannot undo a terminal update', () => {
  const {
    state,
    cards: [a, b],
    history,
    undo,
    redo,
  } = board();
  const before = history.begin(state);
  a.draft = 'typing';
  a.draft = 'final';
  history.commit(state, 'draft', before);
  a.title = 'agent auto-title';
  b.lastStatus = 'waiting';
  undo();
  assert.equal(a.draft, '');
  assert.equal(a.title, 'agent auto-title');
  assert.equal(b.lastStatus, 'waiting');
  redo();
  assert.equal(a.draft, 'final');
  undo();
  history.edit(state, 'rename', () => {
    b.title = 'new';
  });
  assert.equal(redo(), '');
});

test('batch keys are independent of order; templates expand per card without recursively expanding names', () => {
  const {
    state,
    cards: [a, b],
    history,
    undo,
    redo,
  } = board();
  a.draft = 'prior';
  b.agent = 'pi';
  b.title = '{{agent}}';
  const key = compositionId([a, b]);
  assert.equal(key, compositionId([b, a]));
  state.batches[key] = '{{agent}} · {{标题}} @ {{项目}}';
  history.edit(state, 'distribute', () => {
    distribute([a, b], state.batches[key]);
    delete state.batches[key];
  });
  assert.equal(a.draft, 'prior\n\ncodex · Card 1 @ /work');
  assert.equal(b.draft, 'pi · {{agent}} @ /work');
  assert.equal(interpolate('x {{未知}}', a), 'x {{未知}}');
  undo();
  assert.equal(a.draft, 'prior');
  assert.ok(state.batches[key]);
  redo();
  assert.ok(!state.batches[key]);
  assert.equal(appendText('line\n', 'more'), 'line\n\nmore');
});

test('a mixed selection is rejected before any draft is changed', () => {
  const {
    cards: [a, b],
  } = board();
  b.kind = 'note';
  assert.throws(() => distribute([a, b], 'hello'));
  assert.throws(() => distribute([a], '  '));
  assert.equal(a.draft, '');
});

test('pending approval, busy, unknown delivery result and sleeping sessions cannot auto-submit', () => {
  const {
    cards: [a, b],
  } = board();
  assert.ok(blockReason(a, 'idle'));
  a.draft = 'hello';
  assert.equal(blockReason(a, 'planned'), '');
  assert.ok(recipient(a).fresh);
  for (const status of ['waiting', 'working', 'starting']) assert.ok(blockReason(a, status));
  a.deliveryPending = true;
  assert.ok(blockReason(a, 'idle'));
  delete a.deliveryPending;
  a.startedAt = 42;
  assert.ok(blockReason(a, 'saved'));
  assert.ok(blockReason(a, 'exited'));
  assert.equal(recipient(a).fresh, false);
  b.kind = 'note';
  b.draft = 'hello';
  assert.ok(blockReason(b, 'note'));
});

test('Markdown tasks outside fenced code only', () => {
  const example = ['# 验收', '- [x] 登录', '```md', '- [ ] Example', '```', '+ [ ] 退出'].join('\n');
  assert.equal(toggleTask(example, 2), example.replace('[ ] 退出', '[x] 退出'));
  assert.equal(toggleTask(example, 3), example);
  assert.equal(toggleTask(toggleTask(example)), example);
});

test('submission prevents restoring sent drafts but not unrelated layout changes', () => {
  const {
    state,
    cards: [a, b],
    history,
    undo,
    redo,
  } = board();
  const x = a.x;
  history.edit(state, 'move', () => translate(state.cards, [a], 'h', 1));
  history.edit(state, 'other', () => {
    b.draft = 'keep';
  });
  history.edit(state, 'sent', () => {
    a.draft = 'sent';
  });
  a.draft = '';
  history.submitted(a.id);
  assert.equal(undo(), 'other');
  assert.equal(a.draft, '');
  assert.equal(undo(), 'move');
  assert.equal(a.x, x);
  redo();
  redo();
  assert.equal(b.draft, 'keep');
  assert.equal(a.draft, '');
  assert.equal(redo(), '');
});

test('arrange keeps discontiguous group members in the same block', () => {
  const { state, cards } = board(9);
  const group = [cards[0], cards[5], cards[7], cards[8]];
  setGroup(state, group, 'auth');
  arrange(cards, cards);
  const x = group.map((c) => c.x),
    y = group.map((c) => c.y);
  assert.equal(Math.max(...x) - Math.min(...x), W + STEP);
  assert.equal(Math.max(...y) - Math.min(...y), H + STEP);
  for (const c of cards) for (const d of cards) if (c !== d) assert.ok(!overlaps(c, d));
});

test('standalone checkboxes are tasks too; task numbers skip code blocks', () => {
  const text = '[ ] 第一项\n~~~\n[x] example\n~~~\n* [X] 第二项';
  assert.equal(toggleTask(text, 1), text.replace('[ ]', '[x]'));
  assert.equal(toggleTask(text, 2), text.replace('[X]', '[ ]'));
});

test('preview expansion leaves originals untouched until the user confirms', () => {
  const {
    cards: [a],
  } = board(1);
  a.draft = '先前要求';
  const target = recipient(a, '交给 {{agent}}');
  assert.equal(target.text, '先前要求\n\n交给 codex');
  assert.equal(a.draft, '先前要求');
  assert.equal(blockReason({ ...a, draft: '' }, 'planned', target.text), '');
});

test('a draft checkpoint does not rewind agent titles or capture a separate template edit', () => {
  const {
    state,
    history,
    cards: [a, b],
    undo,
    redo,
  } = board(2);
  const before = history.begin(state);
  a.draft = '检查改动';
  a.title = 'automatic title from agent';
  history.edit(state, 'template', () => {
    state.templates.push({ name: 'review', text: a.draft });
  });
  b.title = 'another automatic title';
  history.commit(state, 'draft', before, { draftOnly: true });
  assert.equal(undo(), 'draft');
  assert.equal(a.draft, '');
  assert.equal(a.title, 'automatic title from agent');
  assert.equal(b.title, 'another automatic title');
  assert.equal(state.templates.length, 1);
  assert.equal(undo(), 'template');
  assert.equal(state.templates.length, 0);
  redo();
  redo();
  assert.equal(a.draft, '检查改动');
  assert.equal(state.templates.length, 1);
});

test('editor toggles preserve list markers and never rewrite fenced examples', () => {
  const draft = '  * keep\n- [x] done\n  bare\n````md\n````example\n- [ ] example\n````\n[x] last';
  assert.deepEqual(taskChange(draft, 1), { from: 4, to: 4, insert: '[ ] ' });
  assert.deepEqual(taskChange(draft, 2), { from: 2, to: 5, insert: '[ ]' });
  assert.deepEqual(taskChange(draft, 3), { from: 2, to: 2, insert: '- [ ] ' });
  for (const i of [4, 5, 6, 7]) assert.equal(taskChange(draft, i), null);
  assert.deepEqual(taskChange(draft, 8), { from: 0, to: 3, insert: '[ ]' });
  assert.equal(toggleTask(draft, 2), draft.replace('[x] last', '[ ] last'));
});

test('which-key offers the next usable actions for selections, groups, registers and macros', () => {
  const next = (toks, opts, mode = 'normal') => Object.fromEntries(prefixGuide({ toks, mode }, opts).rows);
  assert.equal(next(['z'], { cover: true }).o, '展开当前组');
  assert.deepEqual(next(['z'], {}, 'visual'), { f: '创建分组', d: '移出分组' });
  assert.equal(next(['2', 'c', 'i']).g, '当前组');
  assert.equal(next(['"', '+']).p, '粘贴到草稿');
  assert.equal(next(['@'], { macros: { a: [{}, {}] } }).a, '2 步');
  assert.equal(next([' '], { hasCards: false, hasWorkspace: false }).o, undefined);
  assert.equal(prefixGuide({ toks: ['3'] }), null);
});

test('guide respects the active note, external editor, confirmation and review', () => {
  const keys = (mode, options = {}, overrides = {}) =>
    Object.fromEntries(
      guide({ mode, toks: [], ...overrides }, { hasWorkspace: true, hasCards: true, ...options }).keys
    );
  assert.equal(keys('normal', { note: true }).cc, '编辑便签');
  assert.equal(keys('normal', { external: true })['⌘;'], '接回草稿');
  assert.equal(keys('session', {}, { view: { tool: 'draft' } })[':wq'], '写回草稿');
  assert.equal(keys('confirm', { note: true }).y, '确认');
  assert.equal(keys('dialog', { dialog: 'composer', note: true })['⌘Enter'], '切换待办');
  assert.equal(keys('dialog', { dialog: 'review' })['⌘Enter'], '确认发送');
  assert.equal(keys('dialog', { dialog: 'review' })['⌘/'], '帮助');
  for (const dialog of ['review-done', 'review-busy', 'review-locked'])
    assert.equal(keys('dialog', { dialog })['⌘Enter'], undefined);
});

test('undo and redo never resurrect an unrelated delivered composition', () => {
  const {
    state,
    cards: [a, b, c, d],
    history,
    undo,
    redo,
  } = board();
  const ab = compositionId([a, b]),
    cd = compositionId([c, d]);
  history.edit(state, 'first', () => {
    state.batches[ab] = 'already sent';
  });
  history.edit(state, 'other', () => {
    state.batches[cd] = 'keep';
  });
  history.edit(state, 'sent', () => {
    delete state.batches[ab];
  });
  history.submitted(a.id);
  assert.equal(undo(), 'other');
  assert.deepEqual(state.batches, {});
  assert.equal(redo(), 'other');
  assert.deepEqual(state.batches, { [cd]: 'keep' });
});

test('draft picker restores exact batch members, retains shelf labels and scopes by workspace', () => {
  const {
    state,
    cards: [a, b, c, d],
  } = board();
  state.batches[compositionId([a, b])] = 'one\nshared';
  state.batches[compositionId([a, c])] = 'foreign';
  a.draft = 'personal';
  c.ws = '/elsewhere';
  c.draft = 'wrong';
  d.kind = 'note';
  d.body = 'example';
  shelve(state, [b]);
  const rows = draftList(state);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].archived, 1);
  assert.deepEqual(new Set(rows[0].cards), new Set([a, b]));
  assert.equal(rows[0].text, 'one shared');
  assert.equal(rows[1].text, 'personal');
});
