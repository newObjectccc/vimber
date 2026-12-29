import { tr, localize } from './i18n.js';
import { text } from './canvas-dom.js';
import { rowWindow, revealRow, followingRow, rowPosition } from './list-window.js';

const GB = 1e9, MB = 1e6, WINDOW_MS = 30_000;

export function bytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n >= GB) return `${+(n / GB).toFixed(n < 10 * GB ? 2 : 1)} GB`;
  if (n >= MB) return `${Math.round(n / MB)} MB`;
  if (n >= 1000) return `${Math.round(n / 1000)} KB`;
  return `${n} B`;
}

export function diskView(disk) {
  if (!disk || !Number.isFinite(disk.total) || !Number.isFinite(disk.available) ||
      disk.total <= 0 || disk.available < 0 || disk.available > disk.total) return null;
  const { total, available } = disk;
  const used = 1 - available / total;
  const level = available < Math.min(5 * GB, total * .02) ? 'critical' :
    available < Math.min(10 * GB, total * .05) ? 'low' : 'normal';
  return {
    total: tr('{0} total', bytes(total)), free: tr('{0} free', bytes(available)), used, level,
    caption: level === 'normal' ? tr('{0}% used', Math.floor((total - available) * 100 / total)) : level === 'low' ? tr('Low space') : tr('Disk full'),
  };
}

// Keep the canvas order stable as readings change. Cards in folded groups or
// hidden projects can still own live processes. Notes and shelved cards are out.
export function memoryView(cards, titleOf, statusOf, snaps, fresh, projects = new Map()) {
  let sum = 0, incomplete = false, measured = 0;
  const rows = [], names = new Map();
  for (const card of cards) {
    if (card.kind || card.archivedAt) continue;
    const snap = snaps.get(card.id);
    const memory = fresh && snap?.memory;
    const title = titleOf(card) || tr('Untitled session');
    const row = { card, title, label: title, project: projects.get(card.ws) || card.ws };
    if (!names.has(title)) names.set(title, []);
    names.get(title).push(row);
    if (memory?.processes > 0 && Number.isFinite(memory.bytes) && memory.bytes >= 0) {
      sum += memory.bytes;
      measured++;
      incomplete ||= memory.partial;
      row.memory = memory;
      row.value = (memory.partial ? '≥' : '') + bytes(memory.bytes);
    } else {
      const status = statusOf(card);
      row.value = status === 'planned' ? tr('Not started') : status === 'starting' ? tr('Starting') :
        !fresh || memory || !snap ? '—' : snap.dead ? tr('Exited') : status === 'saved' ? tr('Suspended') :
        status === 'done' && !snap.exists ? tr('Ended') : '—';
      incomplete ||= row.value === '—';
    }
    rows.push(row);
  }
  // Prefix the distinguishing part so a long title cannot truncate it.
  for (const group of names.values()) {
    if (group.length === 1) continue;
    const distinct = field => new Set(group.map(field)).size === group.length;
    const prefix = distinct(row => row.project) ? row => row.project :
      distinct(row => row.card.agent) ? row => row.card.agent : (_, i) => '#' + (i + 1);
    group.forEach((row, i) => { row.label = `${prefix(row, i)} · ${row.title}`; });
  }
  const total = measured ? (incomplete ? '≥' : '') + bytes(sum) : rows.length ? '—' : tr('No sessions');
  return { rows, total };
}

// A gap is a new series, never a fabricated sample. Fixed time scale and a
// minimum vertical range keep tiny variations from looking like large spikes.
function sample(history, at, value) {
  const last = history.at(-1);
  if (last && (at < last.at || at - last.at > 3000)) history.length = 0;
  if (history.length && at - last.at < 500) {
    last.value = value;
    at = last.at;
  } else history.push({ at, value });
  while (history[0].at < at - WINDOW_MS) history.shift();
}

function plot(history) {
  const { at, value } = history.at(-1);
  const values = history.map(s => s.value);
  const min = Math.min(...values), max = Math.max(...values);
  const range = Math.max(8 * MB, max * .08, max - min);
  const middle = (min + max) / 2;
  const y = v => (8 - (v - middle) * 12 / range).toFixed(1);
  const path = history.map((s, i) =>
    (i ? 'L' : 'M') + (50 - (at - s.at) * 48 / WINDOW_MS).toFixed(1) + ' ' + y(s.value)).join('');
  return { path, y: y(value) };
}

export function trend(history, at, value) {
  sample(history, at, value);
  return plot(history);
}

// Offscreen sessions keep the same short sample history as visible ones.
// Only materialize a path for rows that will actually be displayed.
export function recordMemory(series, rows, at) {
  const next = new Map();
  for (const { card, memory } of rows) {
    if (!memory) continue;
    const previous = series.get(card.id);
    const history = previous && !memory.partial && !previous.partial && previous.started === card.startedAt
      ? previous.history : [];
    if (!history.length || previous.at !== at) sample(history, at, memory.bytes);
    next.set(card.id, { history, started: card.startedAt, partial: memory.partial, at });
  }
  return next;
}

function createRow() {
  const el = document.createElement('button');
  el.type = 'button';
  el.tabIndex = -1;
  el.innerHTML = `<span class="memory-name"></span>
    <svg viewBox="0 0 52 16" aria-hidden="true" preserveAspectRatio="none"><path/><circle cx="50" cy="8" r="1.8"/></svg>
    <span class="memory-number"></span>`;
  return { el, name: el.firstElementChild, value: el.lastElementChild,
    path: el.querySelector('path'), point: el.querySelector('circle') };
}

export function resourceMonitor(root, invoke, locate) {
  const list = root.querySelector('#memory-list'), count = root.querySelector('#memory-count');
  const total = root.querySelector('#memory-total'), disk = root.querySelector('#disk-usage');
  const track = disk.querySelector('.disk-track');
  const viewport = document.createElement('div');
  viewport.className = 'memory-rows';
  const slots = [];
  let rows = [], indices = new Map(), series = new Map();
  let pitch = 0, lastReveal = 0;
  let selected, sampledAt, pendingDisk = false, nextDisk = 0;
  // Locating a session should never leave keyboard focus on a meter button.
  list.addEventListener('mousedown', e => { if (e.button === 0) e.preventDefault(); });
  list.addEventListener('click', e => {
    const row = e.target.closest('[data-memory-card]');
    if (row) locate(row.dataset.memoryCard);
  });

  // Independent of tmux availability and the session monitor lock. No new
  // clock. The app's existing refresh drives both samplers.
  async function pollDisk() {
    if (pendingDisk || performance.now() < nextDisk) return;
    pendingDisk = true;
    nextDisk = performance.now() + 3000;
    try { reading = await invoke('disk_usage'); }
    catch { reading = null; }
    finally { pendingDisk = false; }
    paintDisk();
  }
  function paintDisk() {
    const view = diskView(reading);
    if (disk.dataset.level !== (view?.level || 'unknown')) disk.dataset.level = view?.level || 'unknown';
    text(disk.querySelector('#disk-total'), view?.total || '—');
    text(disk.querySelector('#disk-free'), view?.free || tr('Unavailable right now'));
    text(disk.querySelector('#disk-state'), view?.caption || '');
    if (view) track.firstElementChild.style.transform = `scaleX(${view.used})`;
  }

  // Reformat the previous sample immediately, even when the next poll is throttled.
  let reading;
  localize(() => { if (reading !== undefined) paintDisk(); });
  function update(state, titleOf, statusOf, snaps) {
    const projects = new Map(state.workspaces.map(w => [w.path, w.name]));
    const info = memoryView(state.cards, titleOf, statusOf, snaps, sampledAt != null, projects);
    text(count, info.rows.length ? String(info.rows.length) : '');
    text(total, info.total);
    rows = info.rows;
    series = recordMemory(series, rows, sampledAt);
    indices = new Map(rows.map((row, i) => [row.card.id, i]));
    list.style.setProperty('--count', rows.length);
    if (!rows.length) viewport.remove();
    else if (!viewport.parentNode) list.append(viewport);
    resize();
  }

  // Fit whole rows even with large type and the shortest supported window.
  function measure() {
    const height = list.getBoundingClientRect().height;
    if (!height) return;
    const preferred = parseFloat(getComputedStyle(list).fontSize) * 2.1;
    const next = height / Math.max(1, Math.round(height / preferred));
    if (pitch === next) return;
    const position = pitch && rowPosition(list.scrollTop, pitch);
    pitch = next;
    viewport.style.setProperty('--pitch', pitch + 'px');
    if (position) list.scrollTop = position * pitch;
  }

  function paint() {
    const [first, end] = rowWindow(rows.length, pitch, list.scrollTop, list.getBoundingClientRect().height);
    // Reuse the buttons and SVG nodes in reading order even on large jumps.
    while (slots.length > end - first) slots.pop().el.remove();
    while (slots.length < end - first) {
      const row = createRow();
      slots.push(row);
      viewport.append(row.el);
    }
    for (let i = first; i < end; i++) {
      const { card, value, memory, title, label, project } = rows[i];
      const { id, agent } = card;
      const row = slots[i - first];
      if (row.index !== i) {
        row.index = i;
        row.el.style.setProperty('--index', i);
      }
      if (row.selected !== (id === selected)) {
        row.selected = id === selected;
        if (row.selected) row.el.setAttribute('aria-current', 'true');
        else row.el.removeAttribute('aria-current');
      }
      if (row.data === rows[i]) continue;
      row.data = rows[i];
      if (row.el.dataset.memoryCard !== id) row.el.dataset.memoryCard = id;
      text(row.name, label);
      text(row.value, value);
      const detail = memory ? tr('RSS {0} · {1} processes{2}', value, memory.processes, memory.partial ? tr('(some processes unavailable)') : '') :
        value === '—' ? tr('No reading yet') : value;
      const hint = tr('{0} · {1} · {2} ({3})\n{4}\nClick to locate session', title, agent, project, card.ws, detail);
      if (row.el.title !== hint) row.el.title = hint;
      row.el.classList.toggle('inactive', !memory);
      if (memory) {
        const line = rows[i].line ??= plot(series.get(id).history);
        if (row.path.getAttribute('d') !== line.path) row.path.setAttribute('d', line.path);
        if (row.point.getAttribute('cy') !== line.y) row.point.setAttribute('cy', line.y);
      }
    }
  }

  function reveal() {
    if (indices.has(selected)) revealRow(list, indices.get(selected) * pitch, pitch);
    lastReveal = list.scrollTop;
    paint();
  }

  function resize() {
    const follow = followingRow(list, lastReveal);
    measure();
    if (follow) reveal();
    else {
      lastReveal = null;
      paint();
    }
  }

  function select(id, force) {
    const target = indices.has(id) ? id : null;
    if (!force && target === selected) return;
    selected = target;
    reveal();
  }

  list.addEventListener('scroll', paint, { passive: true });
  return { update, select, resize, pollDisk, sampled(at) { sampledAt = at; } };
}
