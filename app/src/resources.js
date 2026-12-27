import { text } from './canvas-dom.js';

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
    total: `共 ${bytes(total)}`, free: `可用 ${bytes(available)}`, used, level,
    caption: level === 'normal' ? `已用 ${Math.floor((total - available) * 100 / total)}%` : level === 'low' ? '空间偏低' : '空间不足',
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
    const title = titleOf(card) || '未命名会话';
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
      row.value = status === 'planned' ? '待启动' : status === 'starting' ? '启动中' :
        !fresh || memory || !snap ? '—' : snap.dead ? '已退出' : status === 'saved' ? '休眠' :
        status === 'done' && !snap.exists ? '已结束' : '—';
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
  const total = measured ? (incomplete ? '≥' : '') + bytes(sum) : rows.length ? '—' : '暂无会话';
  return { rows, total };
}

// A gap is a new series, never a fabricated sample. Fixed time scale and a
// minimum vertical range keep tiny variations from looking like large spikes.
export function trend(history, at, value) {
  const last = history.at(-1);
  if (last && (at < last.at || at - last.at > 3000)) history.length = 0;
  if (history.length && at - last.at < 500) {
    last.value = value;
    at = last.at;
  } else history.push({ at, value });
  while (history[0].at < at - WINDOW_MS) history.shift();
  const values = history.map(s => s.value);
  const min = Math.min(...values), max = Math.max(...values);
  const range = Math.max(8 * MB, max * .08, max - min);
  const middle = (min + max) / 2;
  const y = v => (8 - (v - middle) * 12 / range).toFixed(1);
  const path = history.map((s, i) =>
    (i ? 'L' : 'M') + (50 - (at - s.at) * 48 / WINDOW_MS).toFixed(1) + ' ' + y(s.value)).join('');
  return { path, y: y(value) };
}

function createRow(id) {
  const el = document.createElement('button');
  el.type = 'button';
  el.tabIndex = -1;
  el.dataset.memoryCard = id;
  el.innerHTML = `<span class="memory-name"></span>
    <svg viewBox="0 0 52 16" aria-hidden="true" preserveAspectRatio="none"><path/><circle cx="50" cy="8" r="1.8"/></svg>
    <span class="memory-number"></span>`;
  return { el, name: el.firstElementChild, value: el.lastElementChild,
    path: el.querySelector('path'), point: el.querySelector('circle'), history: [] };
}

export function resourceMonitor(root, invoke, locate) {
  const list = root.querySelector('#memory-list'), count = root.querySelector('#memory-count');
  const total = root.querySelector('#memory-total'), disk = root.querySelector('#disk-usage');
  const track = disk.querySelector('.disk-track');
  const nodes = new Map();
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
    let view;
    try { view = diskView(await invoke('disk_usage')); }
    catch { view = null; }
    finally { pendingDisk = false; }
    if (disk.dataset.level !== (view?.level || 'unknown')) disk.dataset.level = view?.level || 'unknown';
    text(disk.querySelector('#disk-total'), view?.total || '—');
    text(disk.querySelector('#disk-free'), view?.free || '暂时无法读取');
    text(disk.querySelector('#disk-state'), view?.caption || '');
    if (view) track.firstElementChild.style.transform = `scaleX(${view.used})`;
  }

  function update(state, titleOf, statusOf, snaps) {
    const projects = new Map(state.workspaces.map(w => [w.path, w.name]));
    const info = memoryView(state.cards, titleOf, statusOf, snaps, sampledAt != null, projects);
    text(count, info.rows.length ? String(info.rows.length) : '');
    text(total, info.total);
    const keep = new Set();
    let next = list.firstElementChild;
    for (const { card, value, memory, title, label, project } of info.rows) {
      const { id, agent } = card;
      keep.add(id);
      let row = nodes.get(id);
      if (!row) { row = createRow(id); nodes.set(id, row); }
      if (row.el !== next) list.insertBefore(row.el, next);
      next = row.el.nextElementSibling;
      text(row.name, label);
      text(row.value, value);
      const detail = memory ? `RSS ${value} · ${memory.processes} 个进程${memory.partial ? '（部分进程无法读取）' : ''}` :
        value === '—' ? '暂无读数' : value;
      const hint = `${title} · ${agent} · ${project} (${card.ws})\n${detail}\n点击定位会话`;
      if (row.el.title !== hint) row.el.title = hint;
      row.el.classList.toggle('inactive', !memory);
      if (!memory || memory.partial || row.partial || row.started !== card.startedAt) row.history.length = 0;
      row.partial = memory?.partial;
      if (memory && (row.at !== sampledAt || !row.history.length)) {
        const line = trend(row.history, sampledAt, memory.bytes);
        if (row.path.getAttribute('d') !== line.path) row.path.setAttribute('d', line.path);
        if (row.point.getAttribute('cy') !== line.y) row.point.setAttribute('cy', line.y);
        row.at = sampledAt;
      }
      row.started = card.startedAt;
    }
    for (const [id, row] of nodes) {
      if (!keep.has(id)) { row.el.remove(); nodes.delete(id); }
    }
  }

  function reveal() {
    selected?.scrollIntoView({ block: 'nearest' });
  }

  function select(id) {
    const target = nodes.get(id)?.el;
    if (target === selected) return;
    selected?.removeAttribute('aria-current');
    selected = target;
    if (selected) {
      selected.setAttribute('aria-current', 'true');
      reveal();
    }
  }
  return { update, select, reveal, pollDisk, sampled(at) { sampledAt = at; } };
}
