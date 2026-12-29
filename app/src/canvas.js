import { tr } from './i18n.js';
// Editing operates on card IDs. A card keeps the same live tmux session and
// native session ID while it moves between the canvas and the shelf.
import { W, H, STEP, order, bbox, nearest, freeSpot } from './model.js';

const uniqueId = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export const isNote = (c) => c?.kind === 'note';
export const allCards = (state) => [...state.cards, ...state.archive];
export const workspace = (state, ws = state.ws) => state.cards.filter((c) => c.ws === ws);
export const groupOf = (state, c) => c?.group && state.groups.find((g) => g.id === c.group && g.ws === c.ws);
export const members = (state, c) => (c?.group ? workspace(state, c.ws).filter((x) => x.group === c.group) : [c]);
export const isCover = (state, c) => !!groupOf(state, c)?.folded;

// Use layout order, not spatial order, so moving a card cannot swap its
// number with a namesake. Titles in storage and in prompts stay untouched.
// Never translate a user/agent title, even if it looks exactly like a
// generated name. Earlier releases saved default labels in either language.
function displayTitle(c) {
  if (c.named !== false || c.kind || !c.agent) return c.title;
  if (c.title === '新会话 · ' + c.agent || c.title === 'New session · ' + c.agent)
    return tr('New session ·') + ' ' + c.agent;
  return c.title;
}

export function cardTitles(cards) {
  const seen = new Map(), numbered = new Map();
  for (const card of cards) {
    const key = JSON.stringify([card.ws, card.kind || 'session', card.kind ? null : card.agent, displayTitle(card)]);
    const group = seen.get(key);
    if (!group) {
      seen.set(key, { first: card, count: 1 });
      continue;
    }
    if (group.count === 1) numbered.set(group.first, 1);
    numbered.set(card, ++group.count);
  }
  return card => numbered.has(card) ? `#${numbered.get(card)} ${displayTitle(card)}` : displayTitle(card);
}

export function visible(state, ws = state.ws) {
  const seen = new Set();
  return workspace(state, ws).filter((c) => {
    if (!isCover(state, c)) return true;
    if (seen.has(c.group)) return false;
    seen.add(c.group);
    return true;
  });
}

export function reveal(state, c) {
  const g = groupOf(state, c);
  if (g?.folded && members(state, c)[0] !== c) g.folded = false;
}

export function fixFocus(state) {
  const list = visible(state);
  const c = state.cards.find((c) => c.id === state.cur && c.ws === state.ws);
  if (!c) state.cur = order(list)[0]?.id ?? null;
  else if (isCover(state, c)) state.cur = members(state, c)[0].id;
}

export function expandSelection(state, ids) {
  const set = new Set(ids),
    groups = new Set();
  const cards = workspace(state);
  for (const c of cards) if (set.has(c.id) && isCover(state, c)) groups.add(c.group);
  return order(cards.filter((c) => set.has(c.id) || groups.has(c.group)));
}

export function rectangle(cards, anchor, end) {
  if (!anchor || !end) return [];
  const { x1, x2, y1, y2 } = bbox([anchor, end]);
  return cards.filter((c) => c.x >= x1 && c.x + W <= x2 && c.y >= y1 && c.y + H <= y2).map((c) => c.id);
}

export function makeCard(state, cam, agent, title = '', dy = H + STEP, extra = {}) {
  const items = workspace(state),
    base = items.find((c) => c.id === state.cur);
  const pos = freeSpot(items, base?.x ?? cam.x - W / 2, base ? base.y + dy : cam.y - H / 2, dy);
  const card = {
    id: 'c' + uniqueId().replaceAll('-', ''),
    ws: state.ws,
    agent,
    title: title || `${tr('New session ·')} ` + agent,
    named: !!title,
    ...pos,
    preview: [],
    sid: null,
    startedAt: 0,
    draft: '',
    ...extra,
  };
  state.cards.push(card);
  state.cur = card.id;
  if (!isNote(card)) state.lastAgent = agent;
  return card;
}

export function shelve(state, cards) {
  const ids = new Set(cards.map((c) => c.id));
  const focus = state.cards.find((c) => c.id === state.cur);
  state.cards = state.cards.filter((c) => !ids.has(c.id));
  const archivedAt = Date.now();
  for (const c of cards) c.archivedAt = archivedAt;
  state.archive.unshift(...cards);
  if (focus && ids.has(focus.id)) {
    const dist = (c) => Math.hypot(c.x - focus.x, c.y - focus.y);
    state.cur = visible(state).sort((a, b) => dist(a) - dist(b))[0]?.id ?? null;
  }
}

export function unshelve(state, c) {
  if (!state.archive.includes(c)) return;
  Object.assign(c, freeSpot(workspace(state, c.ws), c.x, c.y, 1));
  state.archive.splice(state.archive.indexOf(c), 1);
  delete c.archivedAt;
  state.cards.push(c);
  reveal(state, c);
  state.cur = c.id;
}

export function pruneGroups(state) {
  const included = new Set(allCards(state).map((c) => c.group));
  state.groups = state.groups.filter((g) => included.has(g.id));
}

// Delete the local record only. Callers stop the bound process first and
// clear edit history only once the removal has been accepted.
export function removeCardRecord(state, card) {
  state.cards = state.cards.filter(c => c !== card);
  state.archive = state.archive.filter(c => c !== card);
  for (const key of Object.keys(state.batches)) if (key.split(':').includes(card.id)) delete state.batches[key];
  for (const table of [state.marks, state.curByWs]) {
    for (const [key, id] of Object.entries(table)) if (id === card.id) delete table[key];
  }
  if (state.lastView?.id === card.id) state.lastView = null;
  pruneGroups(state);
}

export function setGroup(state, cards, name) {
  if (name) {
    const id = uniqueId();
    state.groups.push({ id, ws: state.ws, name, folded: false });
    for (const c of cards) c.group = id;
  } else {
    for (const c of cards) delete c.group;
  }
  pruneGroups(state);
}

const PAD = 16;
export const overlaps = (a, b) => Math.abs(a.x - b.x) < W + PAD && Math.abs(a.y - b.y) < H + PAD;
const pitchX = W + STEP,
  pitchY = H + STEP;

// Move as one rigid selection. Stop at the first obstacle, even for a count.
// Imported layouts with overlaps can still be separated.
export function translate(cards, selection, dir, count) {
  const dx = ({ h: -1, l: 1 }[dir] || 0) * STEP,
    dy = ({ j: 1, k: -1 }[dir] || 0) * STEP;
  const moving = new Set(selection),
    fixed = cards.filter((c) => !moving.has(c));
  let steps = 0;
  for (; steps < count; steps++) {
    const blocked = selection.some((a) =>
      fixed.some((b) => {
        const p = { x: a.x + dx, y: a.y + dy };
        return (
          overlaps(p, b) && (!overlaps(a, b) || Math.hypot(p.x - b.x, p.y - b.y) <= Math.hypot(a.x - b.x, a.y - b.y))
        );
      })
    );
    if (blocked) break;
    for (const c of selection) {
      c.x += dx;
      c.y += dy;
    }
  }
  return steps;
}

export function swap(cards, source, dir) {
  const target = cards.find((c) => c.id === nearest(cards, source.id, dir));
  if (!target) return false;
  [source.x, target.x] = [target.x, source.x];
  [source.y, target.y] = [target.y, source.y];
  return true;
}

// Pack a group as one rectangular block. Smaller groups and individual
// cards can share rows but can never occupy holes inside another group's frame.
function groupedCells(sorted, columns) {
  const packed = new Set(),
    cells = [];
  let x = 0,
    y = 0,
    rowHeight = 0;
  for (const c of sorted) {
    if (packed.has(c)) continue;
    const group = c.group ? sorted.filter((other) => other.group === c.group) : [c];
    const cols = Math.min(columns, Math.ceil(Math.sqrt(group.length)));
    if (x + cols > columns) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    group.forEach((card, i) => {
      packed.add(card);
      cells.push({ card, dx: (x + (i % cols)) * pitchX, dy: (y + Math.floor(i / cols)) * pitchY });
    });
    rowHeight = Math.max(rowHeight, Math.ceil(group.length / cols));
    x += cols;
  }
  return cells;
}

// Snap relative to the original first-card centre. Search progressively wider
// rings, keeping a selected block together and leaving other cards untouched.
function gridOrigin(point) {
  return {
    x: Math.round((point.x + W / 2) / pitchX) * pitchX - W / 2,
    y: Math.round((point.y + H / 2) / pitchY) * pitchY - H / 2,
  };
}

export function arrange(cards, selected, columns = Math.ceil(Math.sqrt(selected.length))) {
  if (!selected.length) return;
  const sorted = order(selected),
    occupied = new Set(selected),
    fixed = cards.filter((c) => !occupied.has(c));
  const origin = gridOrigin(sorted[0]);
  const cells = groupedCells(sorted, Math.max(1, columns));
  for (let ring = 0; ; ring++) {
    const positions = [];
    for (let i = -ring; i <= ring; i++)
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const x = origin.x + i * pitchX,
          y = origin.y + j * pitchY;
        positions.push({ x, y, dist: Math.hypot(x - sorted[0].x, y - sorted[0].y) });
      }
    for (const { x, y } of positions.sort((a, b) => a.dist - b.dist)) {
      if (cells.some(({ dx, dy }) => fixed.some((c) => overlaps(c, { x: x + dx, y: y + dy })))) continue;
      for (const { card, dx, dy } of cells) {
        card.x = x + dx;
        card.y = y + dy;
      }
      return;
    }
  }
}

export const appendText = (a, b) => (!a ? b : !b ? a : a + (a.endsWith('\n') ? '\n' : '\n\n') + b);
export const compositionId = (cards) =>
  cards
    .map((c) => c.id)
    .sort()
    .join(':');
// Include shelved cards until they are explicitly deleted. A composition is
// discoverable without remembering its selection or its members' old layout.
export function draftList(state) {
  const byId = new Map(
    allCards(state)
      .filter((c) => c.ws === state.ws && !c.kind)
      .map((c) => [c.id, c])
  );
  const rows = [];
  function add(cards, text) {
    if (!cards.length || !cards.every(Boolean) || !text?.trim()) return;
    const archived = cards.filter((c) => state.archive.includes(c)).length;
    const kind = cards.length === 1 ? cards[0].agent : `${tr('Shared draft ·')} ` + cards.length + ` ${tr('cards')}`;
    const name = [
      archived ? `${tr('Archived')} ` + archived + ` ${tr('cards')}` : '',
      cards.some((c) => c.deliveryPending) ? tr('Needs review') : '',
      kind,
      cards.map((c) => c.title).join(' / '),
    ]
      .filter(Boolean)
      .join(' · ');
    rows.push({ cards, archived, name, text: text.trim().replace(/\s+/g, ' ').slice(0, 160) });
  }
  for (const [key, text] of Object.entries(state.batches)) {
    const cards = key.split(':').map((id) => byId.get(id));
    if (cards.length > 1 && cards.every(Boolean)) add(order(cards), text);
  }
  for (const c of order([...byId.values()])) add([c], c.draft);
  return rows;
}

export const interpolate = (text, c) =>
  text.replace(/\{\{(project|title|项目|标题|agent)\}\}/g, (_, key) => ({ project: c.ws, title: c.title, 项目: c.ws, 标题: c.title, agent: c.agent })[key]);
export function distribute(cards, text) {
  if (!text.trim() || !cards.length) throw new Error(tr('Draft is empty'));
  if (cards.some(c => c.kind)) throw new Error(tr('Select sessions only. Use yy to copy notes or shared context.'));
  for (const card of cards) card.draft = appendText(card.draft, interpolate(text, card));
}

// Recognize both Markdown list tasks and standalone checkboxes. Fenced
// examples are literal text and never counted as todos.
function mapProseLines(text, fn) {
  let fenced = '';
  return text
    .split('\n')
    .map((line, i) => {
      const marker = line.match(/^\s*(```+|~~~+)(.*)$/);
      if (marker) {
        if (!fenced) fenced = marker[1];
        else if (marker[1].startsWith(fenced) && !marker[2].trim()) fenced = '';
        return line;
      }
      return fenced ? line : fn(line, i + 1);
    })
    .join('\n');
}
const taskPattern = /^(\s*)([-+*]\s+)?\[([ xX])\](?=\s|$)/;
function mapTasks(text, fn) {
  let at = 0;
  return mapProseLines(text, (line) =>
    line.replace(taskPattern, (match, space, bullet, check) => fn(++at, space, bullet || '', check))
  );
}

// Return a small edit so that the editor can keep its cursor and undo stack.
export function taskChange(text, row) {
  let edit = null;
  mapProseLines(text, (line, number) => {
    if (number !== row) return line;
    const match = taskPattern.exec(line);
    const [, spaces, bullet = ''] = match || /^(\s*)([-+*]\s+)?/.exec(line);
    const from = spaces.length + bullet.length;
    const insert = match ? (match[3] === ' ' ? '[x]' : '[ ]') : (bullet ? '' : '- ') + '[ ] ';
    edit = { from, to: from + (match ? 3 : 0), insert };
    return line;
  });
  return edit;
}

export const toggleTask = (text, n = 1) =>
  mapTasks(text, (i, space, bullet, check) => `${space}${bullet}[${i !== n ? check : check === ' ' ? 'x' : ' '}]`);
export const listTasks = (text) => mapTasks(text, (_i, space, bullet, check) => `${space}${bullet || '- '}[${check}]`);

// Store only changed canvas fields. Rolling back a layout must never rewind a
// session's native ID, process status, terminal contents, or unrelated drafts.
const fields = ['x', 'y', 'title', 'named', 'draft', 'group', 'body', 'archivedAt', 'consensus', 'linkVersion'];
const snapshot = (state) => ({
  ws: state.ws,
  cur: state.cur,
  cards: new Map(allCards(state).map((c) => [c.id, { ref: c, ...Object.fromEntries(fields.map((k) => [k, c[k]])) }])),
  active: state.cards.map((c) => c.id),
  shelf: state.archive.map((c) => c.id),
  groups: structuredClone(state.groups),
  templates: structuredClone(state.templates),
  batches: { ...state.batches },
  marks: { ...state.marks },
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function changes(before, after, draftOnly) {
  const patches = [];
  for (const [id, a] of before.cards) {
    const b = after.cards.get(id);
    if (!b) continue;
    const allowed = draftOnly ? (isNote(a.ref) ? ['body', 'title'] : ['draft']) : fields;
    const edits = allowed.filter((k) => a[k] !== b[k]).map((k) => [k, a[k], b[k]]);
    if (edits.length)
      patches.push((s, side) => {
        for (const edit of edits) {
          if (edit[side] === undefined) delete a.ref[edit[0]];
          else a.ref[edit[0]] = edit[side];
        }
      });
  }
  for (const [key, list] of [
    ['active', 'cards'],
    ['shelf', 'archive'],
  ]) {
    if (draftOnly || same(before[key], after[key])) continue;
    const affected = new Set([...before[key], ...after[key]]);
    const orders = [null, ...[before, after].map((s) => s[key].map((id) => s.cards.get(id).ref))];
    patches.push((s, side) => {
      // Other sessions created outside this operation are never discarded.
      const other = s[list].filter((c) => !affected.has(c.id));
      s[list] = orders[side].concat(other);
      if (list === 'cards' && side === 1) {
        for (const c of orders[2])
          if (!before.cards.has(c.id) && (c.startedAt || c.sid || c.toolOpened || c.fork)) {
            // Undoing creation of a card which has since become live shelves it.
            if (!s.archive.includes(c)) s.archive.unshift(c);
          }
      } else if (list === 'cards') s.archive = s.archive.filter((c) => !orders[side].includes(c));
    });
  }
  // Independent compositions can outlive one another. Restoring the entire map
  // after delivery could bring a different, already submitted draft back.
  for (const key of new Set([...Object.keys(before.batches), ...Object.keys(after.batches)])) {
    const a = before.batches[key],
      b = after.batches[key];
    if (a === b) continue;
    patches.push((s, side) => {
      const text = side === 1 ? a : b;
      if (text == null) delete s.batches[key];
      else s.batches[key] = text;
    });
  }
  for (const key of ['groups', 'templates', 'marks']) {
    if (draftOnly) continue;
    if (!same(before[key], after[key])) {
      const pair = [null, before[key], after[key]];
      patches.push((s, side) => {
        s[key] = structuredClone(pair[side]);
      });
    }
  }
  return patches;
}

export class EditHistory {
  undo = [];
  redo = [];
  clear() {
    this.undo.length = this.redo.length = 0;
  }
  begin(state) {
    return snapshot(state);
  }
  commit(state, title, before, { draftOnly = false, linked = false } = {}) {
    const after = snapshot(state);
    const patch = changes(before, after, draftOnly);
    if (!patch.length) return false;
    const drafts = new Set();
    for (const [id, c] of before.cards) if (c.draft !== after.cards.get(id)?.draft) drafts.add(id);
    for (const key of new Set([...Object.keys(before.batches), ...Object.keys(after.batches)])) {
      if (before.batches[key] !== after.batches[key]) key.split(':').forEach((id) => drafts.add(id));
    }
    this.undo.push({ title, patch, drafts, linked, ws: before.ws, ids: [null, before.cur, state.cur] });
    if (this.undo.length > 100) this.undo.shift();
    this.redo.length = 0;
    return true;
  }
  submitted(id) {
    // Undo may still move or group a card. It cannot put an already submitted
    // draft back into a sendable state, including through a batch edit.
    this.undo = this.undo.filter((entry) => !entry.drafts.has(id));
    this.redo.length = 0;
  }
  edit(state, title, fn) {
    const start = this.begin(state);
    fn();
    return this.commit(state, title, start);
  }
  apply(state, redo, open) {
    const from = redo ? this.redo : this.undo,
      to = redo ? this.undo : this.redo;
    const entry = from.pop();
    if (!entry) return '';
    open(entry.ws);
    const side = redo ? 2 : 1;
    for (const apply of entry.patch) apply(state, side);
    state.cur = entry.ids[side];
    fixFocus(state);
    to.push(entry);
    return entry.title;
  }
}
