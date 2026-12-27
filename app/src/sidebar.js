import { order } from './model.js';
import { html } from './canvas-dom.js';
import { rowWindow, revealRow, reconcile, followingRow, rowPosition } from './list-window.js';

// The same logical order drives keyboard navigation, menus and rendering.
// Index by workspace once, including the sessions in collapsed projects.
export function sidebarModel(state, plugins, attention) {
  const rows = [...plugins], groups = [];
  const buckets = new Map(state.workspaces.map(w => [w.path, { open: [], old: [] }]));
  for (const c of state.cards) buckets.get(c.ws)?.open.push(c);
  for (const c of state.archive) buckets.get(c.ws)?.old.push(c);
  for (const w of state.workspaces) {
    const ws = w.path, { open, old } = buckets.get(ws);
    const group = groups.length;
    const head = { type: 'ws', key: 'ws:' + ws, ws, w, group, count: open.length,
      waiting: open.filter(attention).length + old.filter(attention).length };
    rows.push(head);
    const start = rows.length;
    if (!state.folded[ws]) {
      for (const c of order(open)) rows.push({ type: 'open', key: c.id, ws, group, c });
      for (const c of old) rows.push({ type: 'old', key: c.id, ws, group, c });
    }
    groups.push({ head, start, size: rows.length - start });
  }
  const indices = new Map(rows.map((row, i) => [row.key, i]));
  return { rows, groups, indices };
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
  intro.className = 'side-intro';
  projects.className = 'side-projects';
  side.append(intro, projects);
  let model, measured, pitch, heading, origin, selected, current, followed;
  let mounted = new Map(), lastReveal = 0;
  const pluginRows = new Map();

  function update(next, prefix) {
    model = next;
    html(intro, prefix);
    pluginRows.clear();
    for (const el of intro.querySelectorAll('[data-plugin]')) {
      el.sideKey = 'plugin:' + el.dataset.plugin;
      pluginRows.set(el.sideKey, el);
    }
  }

  // Keep the row just under the sticky heading in place while browsing.
  // A font or plugin change can move it thousands of pixels down the list.
  function bookmark() {
    const offset = side.scrollTop - origin;
    const group = measured?.groups.findLast(g => g.top <= offset);
    if (!group) return origin ? { intro: side.scrollTop / origin } : null;
    const pos = rowPosition(offset - group.top, pitch), i = Math.floor(pos);
    if (i < group.size) return { key: measured.rows[group.start + i].key, fraction: pos - i };
    // At a project boundary the next heading pushes the sticky one away.
    const header = group.size ? measured.groups[group.head.group + 1] ?? group : group;
    return { key: header.head.key, fraction: (offset - header.top) / heading };
  }

  function measure() {
    const follow = followingRow(side, lastReveal);
    const mark = !follow && bookmark();
    // Integral row heights avoid accumulating rounding errors on a deep jump.
    const line = Math.ceil(parseFloat(getComputedStyle(side).fontSize) * 1.45);
    pitch = line + 4;
    heading = Math.max(25, line) + 6;
    origin = projects.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
    let height = 0;
    for (const g of model.groups) {
      g.top = height;
      height += heading + g.size * pitch;
    }
    projects.style.height = height + 'px';
    projects.style.setProperty('--side-pitch', pitch + 'px');
    projects.style.setProperty('--side-heading', heading + 'px');
    measured = model;
    if (mark) {
      let top = side.scrollTop;
      if (mark.intro != null) top = mark.intro * origin;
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
    if (row.type === 'ws') return { top, height: heading };
    return { top: top + heading + (i - g.start) * pitch, height: pitch, inset: heading };
  }

  function halfPage(i, direction) {
    if (!model.rows.length) return 0;
    return halfPageIndex(i, direction, model.rows.length, side.clientHeight, index => bounds(index).top);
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
  return { update, measure, select, resize, anchor, halfPage };
}
