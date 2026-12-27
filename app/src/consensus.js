import { W, H, center, order } from './model.js';
import { esc } from './ansi.js';
import { shortcut } from './bindings/runtime.js';

export const isConsensus = node => node?.kind === 'markdown';
// Canvas operations (including groups, ordering and undo) see every card.
// The CLI and file store only see the separate session / Markdown graph.
export function consensusGraph(state) {
  return {
    get cards() { return state.cards.filter(c => !c.kind); },
    get notes() { return state.cards.filter(isConsensus); },
  };
}

function split(list) {
  const cards = [], notes = [];
  list.forEach((card, canvasIndex) => {
    if (isConsensus(card)) notes.push({ ...card, canvasIndex });
    else cards.push(card);
  });
  return [cards, notes];
}

function join(cards = [], notes = []) {
  const list = [...cards];
  for (const { canvasIndex, ...note } of notes) {
    if (note.kind !== 'markdown' || list.some(c => c.id === note.id)) continue;
    list.splice(Number.isInteger(canvasIndex) ? canvasIndex : list.length, 0, note);
  }
  return list;
}

export function toLayout(state) {
  const [cards, notes] = split(state.cards);
  const [archive, archivedNotes] = split(state.archive);
  return { ...state, cards, notes, archive, archivedNotes };
}

export function fromLayout({ cards, notes, archive, archivedNotes, ...rest }) {
  return { ...rest, cards: join(cards, notes), archive: join(archive, archivedNotes) };
}

export const supported = card => !card?.kind && ['claude', 'droid', 'pi', 'codex'].includes(card?.agent);

export function pair(a, b) {
  if (!a || !b || a.ws !== b.ws || isConsensus(a) === isConsensus(b)) return null;
  const [note, card] = isConsensus(a) ? [a, b] : [b, a];
  if (card.kind) return null;
  return { note, card, linked: !!card.consensus?.includes(note.id) };
}

export function targets(state, source, detachOnly = false) {
  if (!source) return [];
  if (detachOnly) return order(connected(state, source));
  return order((isConsensus(source) ? state.cards : state.notes).filter(x => x.ws === source.ws));
}

// Filter the existing workspace / unlink scope, never terminal or Markdown content.
const fold = text => text.normalize('NFKC').toLowerCase();
export function filterLinkTargets(list, query, titleOf = c => c.title) {
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(c => {
    const text = fold([titleOf(c), c.agent].join(' '));
    return words.every(word => text.includes(word));
  });
}

export function connected(state, source) {
  if (!source) return [];
  const list = isConsensus(source) ? state.cards : state.notes;
  return list.filter(x => pair(source, x)?.linked);
}

// Link the stable card, not a project path, native CLI session id or a title.
export function setLinked(state, a, b, on) {
  const p = pair(a, b);
  if (!p || !state.cards.includes(p.card) || !state.notes.includes(p.note) || p.linked === on) return false;
  const { note, card } = p;
  if (on && !supported(card)) return false;
  const ids = new Set(card.consensus);
  if (on) ids.add(note.id); else ids.delete(note.id);
  card.consensus = [...ids];
  card.linkVersion = crypto.randomUUID();
  return true;
}

const deliveryNames = {
  unsupported:'此 CLI 暂不支持', unlinked:'未连接', unavailable:'文件不可读',
  empty:'等待保存', inactive:'接回后生效', restart_required:'旧进程 · 需 :restart',
  excerpt:'已提供 · 含节选', supplied:'已提供给 CLI', check_hooks:'首次需 /hooks 信任', next_prompt:'下次提问生效',
};
export function deliveryState(card, note, info, snap) {
  if (!supported(card)) return 'unsupported';
  if (!card.consensus?.includes(note.id)) return 'unlinked';
  if (info?.error) return 'unavailable';
  if (!info?.title && !info?.lines?.length) return 'empty';
  if (!snap?.exists || snap.dead) return 'inactive';
  if (!snap.contextReady) return 'restart_required';
  if (card.linkVersion && info.revision && snap.receipt?.version === card.linkVersion && snap.receipt.files?.[note.id] === info.revision) {
    return snap.receipt.shortened?.includes(note.id) ? 'excerpt' : 'supplied';
  }
  if (card.agent === 'codex' && !snap.receipt) return 'check_hooks';
  return 'next_prompt';
}
export const delivery = (...args) => deliveryNames[deliveryState(...args)];

// Connect the nearest pair of edges. For aligned, distant cards, bend out
// into the gutter instead of running underneath all intermediate cards.
export function linkPath(from, to) {
  const a = center(from), b = center(to), dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) < W / 2 && Math.abs(dy) > 1.6 * H) {
    const ax = a.x + W / 2, bx = b.x + W / 2;
    const via = Math.max(ax, bx) + 60;
    return 'M ' + ax + ' ' + a.y + ' C ' + via + ' ' + a.y + ' ' + via + ' ' + b.y + ' ' + bx + ' ' + b.y;
  }
  if (Math.abs(dy) < H / 2 && Math.abs(dx) > 1.6 * W) {
    const ay = a.y + H / 2, by = b.y + H / 2;
    const via = Math.max(ay, by) + 54;
    return 'M ' + a.x + ' ' + ay + ' C ' + a.x + ' ' + via + ' ' + b.x + ' ' + via + ' ' + b.x + ' ' + by;
  }
  if (Math.abs(dx) / W > Math.abs(dy) / H) {
    const offset = Math.sign(dx) * W / 2, mid = (a.x + b.x) / 2;
    return 'M ' + (a.x + offset) + ' ' + a.y + ' C ' + mid + ' ' + a.y + ' ' + mid + ' ' + b.y + ' ' + (b.x - offset) + ' ' + b.y;
  }
  const offset = Math.sign(dy) * H / 2, mid = (a.y + b.y) / 2;
  return 'M ' + a.x + ' ' + (a.y + offset) + ' C ' + a.x + ' ' + mid + ' ' + b.x + ' ' + mid + ' ' + b.x + ' ' + (b.y - offset);
}

export function connections(list, focus, visible = list) {
  const shown = new Map(visible.map(c => [c.id, c]));
  const notes = new Map(list.filter(isConsensus).map(n => [n.id, n]));
  const counts = new Map();
  let html = '';
  for (const card of list) {
    if (card.kind) continue;
    for (const id of card.consensus || []) {
      const note = notes.get(id);
      if (!note || note.ws !== card.ws) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
      counts.set(card.id, (counts.get(card.id) || 0) + 1);
      if (!shown.has(id) || !shown.has(card.id)) continue;
      const active = focus === note.id || focus === card.id;
      html += '<path class="wire' + (active ? ' lit' : '') + '" d="' + linkPath(shown.get(id), shown.get(card.id)) + '"/>';
    }
  }
  return { paths: html, counts, hasNotes: notes.size > 0 };
}

export function noteBody(note, info, count, title = note.title) {
  const lines = info?.lines || [];
  const meta = info?.error ? '文件不可读' : info?.editing ? 'nvim 已打开 · 仅共享已保存内容'
    : !info?.title && !lines.length ? '等待写入' : '已保存';
  const message = info?.error ? '文件缺失或无法读取 · :mdpath 查看位置' :
    info?.title ? '按 e 继续编辑' : '按 e 进入 nvim，第一行将成为标题';
  return '<div class="head"><span class="md-tag">MD</span><span class="title">' + esc(title) +
    '</span><button class="md-edit" title="用 nvim 编辑 (e)">编辑 e</button></div>' +
    '<div class="md-excerpt">' + (lines.length ? lines.map(line =>
      '<div class="ln">' + esc(line) + '</div>').join('') : '<span class="dim">' + message + '</span>') + '</div>' +
    '<div class="md-base"><button class="md-location ' + (info?.error ? 's-waiting' : 'dim') +
    '" title="查看共识文件位置 · :mdpath">' + meta + '</button>' + port(count, true) + '</div>';
}

export function port(count, note = false) {
  const label = note ? (count ? '连到 ' + count + ' 个会话' : '连接会话') : (count ? '共识 ' + count : '连共识');
  return '<button class="md-port" aria-label="' + label + '" title="点击管理连线，或拖到' + (note ? '会话卡' : '共识卡') +
    ' · ' + esc(shortcut('menu.links')) + '"><svg width="15" height="14" viewBox="0 0 18 16" aria-hidden="true"><circle cx="3" cy="12" r="2"/><circle cx="15" cy="4" r="2"/><path d="M5 12 C11 12 7 4 13 4"/></svg>' + label + '</button>';
}

export function linkRows(source, list, selected, files, snaps, saving, titleOf = c => c.title) {
  return list.map(other => {
    const { card, note, linked } = pair(source, other);
    const status = delivery(card, note, files.get(note.id), snaps.get(card.id));
    const title = esc(titleOf(other));
    return '<button class="link-row' + (other.id === selected ? ' sel' : '') + '" data-target="' + esc(other.id) +
      '" aria-current="' + (other.id === selected) + '" title="' + title +
      '" aria-pressed="' + linked + '"' + (saving || (!linked && !supported(card)) ? ' disabled' : '') +
      '><span class="tick">' + (linked ? '✓' : '·') + '</span><span class="link-name">' +
      title + '</span><span class="dim">' + (isConsensus(other) ? 'MD' : esc(other.agent)) +
      '</span><span class="receipt">' + status + '</span></button>';
  }).join('');
}
