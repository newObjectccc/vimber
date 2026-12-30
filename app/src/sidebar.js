import { language, tr } from './i18n.js';
import { order } from './model.js';
import { isRunning, needsAttention, unstarted } from './agent-status.js';
import { hasUnread } from './replies.js';
import { html } from './canvas-dom.js';
import { rowWindow, revealRow, reconcile, followingRow, rowPosition } from './list-window.js';

// The same logical order drives keyboard navigation, menus and rendering.
// Index by workspace once, including the sessions in collapsed projects.
export function sidebarModel(state, plugins, { statusOf, snaps }, { status = 'all', folded = state.folded } = {}) {
  const rows = [...plugins], groups = [];
  const filtered = state.workspaces.length > 0 && (!!state.sideSessionsOnly || status !== 'all');
  const counts = { all: 0, pending: 0, running: 0, unread: 0, archived: 0 };
  const buckets = new Map(state.workspaces.map(w => [w.path, { open: [], old: [] }]));
  for (const c of state.cards) buckets.get(c.ws)?.open.push(c);
  for (const c of state.archive) buckets.get(c.ws)?.old.push(c);
  for (const w of state.workspaces) {
    const ws = w.path, bucket = buckets.get(ws);
    let waiting = 0, unread = 0;
    // Shelved terminals and folded projects count even when off the canvas.
    function include(c, archived) {
      if (c.kind) return !filtered;
      const raw = statusOf(c);
      const phase = raw === 'saved' && unstarted(c) ? 'planned' : raw;
      const pending = needsAttention(phase, snaps.get(c.id)), running = isRunning(phase), fresh = hasUnread(c);
      counts.all++;
      counts[phase] = (counts[phase] || 0) + 1;
      if (pending) counts.pending++;
      if (running) counts.running++;
      if (fresh) counts.unread++;
      if (archived) counts.archived++;
      const match = status === 'all' || status === phase || (status === 'pending' && pending)
        || (status === 'running' && running) || (status === 'unread' && fresh) || (status === 'archived' && archived);
      if (match && pending) waiting++;
      if (match && fresh) unread++;
      return match;
    }
    // order() groups nearby y positions. Removing the first card before
    // ordering could change the relative order of the remaining sessions.
    const open = (folded[ws] ? bucket.open : order(bucket.open)).filter(c => include(c, false));
    const old = bucket.old.filter(c => include(c, true));
    if (filtered && !open.length && !old.length) continue;
    const group = groups.length;
    const head = { type: 'ws', key: 'ws:' + ws, ws, w, group, waiting, unread,
      count: open.length + (filtered ? old.length : 0), folded: !!folded[ws] };
    rows.push(head);
    const start = rows.length;
    if (!head.folded) {
      for (const c of open) rows.push({ type: 'open', key: c.id, ws, group, c });
      for (const c of old) rows.push({ type: 'old', key: c.id, ws, group, c });
    }
    groups.push({ head, start, size: rows.length - start });
  }
  const indices = new Map(rows.map((row, i) => [row.key, i]));
  return { rows, groups, indices, counts, filtered, status };
}

// A poll can remove the focused row. Never let a destructive shortcut move
// silently to another card at the old index.
export function sidebarCursor(model, key, ws) {
  if (model.indices.has(key)) return key;
  if (model.indices.has('ws:' + ws)) return 'ws:' + ws;
  return model.groups[0]?.head.key ?? (model.filtered ? null : model.rows[0]?.key);
}

// The plugin buttons, project headings and cards have different heights.
// Walk only as far as the closest row to the half-page mark.
export function halfPageIndex(index, direction, count, viewport, topOf) {
  const target = topOf(index) + direction * viewport / 2;
  let i = index;
  while (i + direction >= 0 && i + direction < count) {
    const next = i + direction, y = topOf(next);
    if (i !== index && Math.abs(y - target) > Math.abs(topOf(i) - target)) break;
    i = next;
    if ((y - target) * direction >= 0) break;
  }
  return i;
}

export function createSidebar(side, renderHeader, renderRow) {
  const intro = document.createElement('div'), projects = document.createElement('div');
  const filters = document.createElement('div'), empty = document.createElement('div');
  intro.className = 'side-intro';
  filters.className = 'side-filters';
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', tr('Filter sidebar sessions'));
  empty.className = 'side-filter-empty';
  projects.className = 'side-projects';
  side.append(intro, filters, projects, empty);
  let model, measured, pitch, heading, origin, inset = 0, selected, current, followed;
  let mounted = new Map(), lastReveal = 0;
  const pluginRows = new Map();

  function update(next, prefix, controls, message) {
    model = next;
    html(intro, prefix);
    html(filters, controls);
    html(empty, message);
    pluginRows.clear();
    for (const el of intro.querySelectorAll('[data-plugin]')) {
      el.sideKey = 'plugin:' + el.dataset.plugin;
      pluginRows.set(el.sideKey, el);
    }
  }

  // Keep the row just under the sticky heading in place while browsing.
  // A font or plugin change can move it thousands of pixels down the list.
  function bookmark() {
    const offset = side.scrollTop + inset - origin;
    const group = measured?.groups.findLast(g => g.top <= offset);
    if (!group) return origin > inset ? { intro: side.scrollTop / (origin - inset) } : null;
    const pos = rowPosition(offset - group.top, pitch), i = Math.floor(pos);
    if (i < group.size) return { key: measured.rows[group.start + i].key, fraction: pos - i };
    // At a project boundary the next heading pushes the sticky one away.
    const header = group.size ? measured.groups[group.head.group + 1] ?? group : group;
    return { key: header.head.key, fraction: (offset - header.top) / heading };
  }

  function measure() {
    const follow = followingRow(side, lastReveal);
    const mark = !follow && bookmark();
    // Size containment on the sticky filters' scroll ancestors makes WebKit
    // shift the list when the status menu closes. Measure before reading inset.
    filters.classList.toggle('stacked', side.clientWidth < (language === 'en' ? 320 : 230));
    // Integral row heights avoid accumulating rounding errors on a deep jump.
    const line = Math.ceil(parseFloat(getComputedStyle(side).fontSize) * 1.45);
    pitch = line + 4;
    heading = Math.max(25, line) + 6;
    origin = projects.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
    inset = filters.offsetHeight;
    let height = 0;
    for (const g of model.groups) {
      g.top = height;
      height += heading + g.size * pitch;
    }
    projects.style.height = height + 'px';
    projects.style.setProperty('--side-pitch', pitch + 'px');
    projects.style.setProperty('--side-heading', heading + 'px');
    projects.style.setProperty('--side-inset', inset + 'px');
    measured = model;
    if (mark) {
      let top = side.scrollTop;
      if (mark.intro != null) top = mark.intro * (origin - inset);
      else if (model.indices.has(mark.key)) {
        const box = bounds(model.indices.get(mark.key));
        top = box.top - (box.inset || 0) + mark.fraction * box.height;
      }
      if (Math.abs(side.scrollTop - top) >= .5) side.scrollTop = top;
    }
    lastReveal = follow ? side.scrollTop : null;
  }

  function paint() {
    if (!model || !side.clientHeight) return;
    const top = side.scrollTop - origin, height = side.clientHeight;
    const next = new Map();
    for (const g of model.groups) {
      if (g.top > top + height * 2) break;
      const start = g.top + heading;
      if (start + g.size * pitch < top - height) continue;
      const key = g.head.key;
      let group = mounted.get(key);
      if (!group) {
        const el = document.createElement('div'), header = document.createElement('div');
        const cards = document.createElement('div');
        el.className = 'side-group';
        header.sideKey = key;
        cards.className = 'side-cards';
        el.append(header, cards);
        group = { el, header, cards, nodes: new Map() };
      }
      next.set(key, group);
      const { el, header, cards, nodes } = group;
      if (group.head !== g.head) {
        renderHeader(header, g.head);
        group.head = g.head;
      }
      header.classList.toggle('sel', selected === key);
      el.style.top = g.top + 'px';
      const [first, end] = rowWindow(g.size, pitch, top - start, height);
      cards.style.height = g.size * pitch + 'px';
      cards.style.paddingTop = first * pitch + 'px';
      const visible = new Map();
      for (let i = first; i < end; i++) {
        const row = model.rows[g.start + i];
        let item = nodes.get(row.key);
        if (!item) {
          item = document.createElement('div');
          item.sideKey = row.key;
        }
        if (item.row !== row) {
          renderRow(item, row);
          item.row = row;
        }
        item.classList.toggle('sel', row.key === selected);
        item.classList.toggle('on', row.key === current);
        visible.set(row.key, item);
      }
      group.nodes = visible;
      reconcile(cards, [...visible.values()]);
    }
    reconcile(projects, [...next.values()].map(g => g.el));
    mounted = next;
  }

  function bounds(i) {
    const row = model.rows[i];
    if (row.type === 'plugin') {
      const box = pluginRows.get(row.key).getBoundingClientRect();
      return { top: box.top - side.getBoundingClientRect().top + side.scrollTop, height: box.height };
    }
    const g = model.groups[row.group], top = origin + g.top;
    if (row.type === 'ws') return { top, height: heading, inset };
    return { top: top + heading + (i - g.start) * pitch, height: pitch, inset: heading + inset };
  }

  function halfPage(i, direction) {
    if (!model.rows.length) return 0;
    return halfPageIndex(i, direction, model.rows.length, side.clientHeight - inset, index => bounds(index).top);
  }

  function reveal(key) {
    const i = model.indices.get(key);
    if (key === intro || (i === 0 && model.rows[i].type === 'plugin')) side.scrollTop = 0;
    else if (i != null) {
      const { top, height, inset } = bounds(i);
      revealRow(side, top, height, inset);
    }
    lastReveal = side.scrollTop;
  }

  // A refresh may replace every row object. Only a change of logical target
  // (or explicit navigation) should pull a manually scrolled list back.
  function select(key, card, station, force = false) {
    selected = key;
    current = station ? null : card;
    for (const [id, el] of pluginRows) el.classList.toggle('sel', selected === id);
    const page = station && intro.querySelector('[aria-current="page"]');
    const target = selected ?? (page ? page.sideKey ?? intro : current);
    if (!side.clientHeight) { followed = undefined; return; }
    if (force || followed !== target || followingRow(side, lastReveal)) reveal(target);
    followed = target;
    paint();
  }

  function resize() {
    if (!model || !side.clientHeight) return;
    measure();
    if (followingRow(side, lastReveal)) reveal(followed);
    paint();
  }

  function anchor(key) {
    reveal(key);
    paint();
    const row = model.rows[model.indices.get(key)];
    return row?.c && mounted.get('ws:' + row.ws)?.nodes.get(key);
  }

  side.addEventListener('scroll', paint, { passive: true });
  return { update, measure, select, resize, anchor, halfPage, filters };
}
