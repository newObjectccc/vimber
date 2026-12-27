import { W, H, STEP, bbox } from './model.js';
import { ansiToHtml, esc } from './ansi.js';

// Compact labels also work for archived cards after a CLI is uninstalled.
const cliLabels = new Map([
  ['kimi','Kimi'], ['zcode','ZCode'], ['dsh','DSH'], ['mimo','MiMo'], ['devin','Devin'],
  ['opencode','OpenCode'], ['copilot','Copilot'], ['cursor-agent','Cursor'], ['crush','Crush'],
  ['gemini','Gemini'], ['qwen','Qwen'], ['aider','Aider'], ['grok','Grok'],
]);

// Use the same identity and color tokens in cards, the sidebar and plugin views.
export function agentName(card) {
  const name = esc(card.agent || 'Agent');
  return `<span class="agent-name" data-agent="${name}" title="${name}">${cliLabels.get(card.agent) || name}</span>`;
}

// Idempotent writes matter here. Even assigning the same textContent replaces
// a text node, which can invalidate an entire line of mixed CJK/terminal text.
export function text(el, value) {
  if (el.textContent === value) return;
  if (el.firstChild?.nodeType === 3 && el.firstChild === el.lastChild) el.firstChild.data = value;
  else el.textContent = value;
}

export function html(el, value) {
  if (el.html === value) return;
  el.innerHTML = value;
  el.html = value;
}

export function classes(el, value) {
  if (el.className !== value) el.className = value;
}

// Use canvas coordinates, never per-card layout reads. Include the incoming
// row/column and room for labels, connection ports and the focus ring.
export function drawRegion({ x, y, s }, size) {
  const dx = size.width / (2 * s) + W + STEP + 32;
  const dy = size.height / (2 * s) + H + STEP + 32;
  return c => c.x < x + dx && c.x + W > x - dx && c.y < y + dy && c.y + H > y - dy;
}

export function previewCache() {
  let cache = new WeakMap();
  return {
    reset() { cache = new WeakMap(); },
    get(card) {
      const prev = cache.get(card);
      if (prev && prev.lines === card.preview) return prev.html;
      const html = (card.preview || []).map(line => '<div class="ln">' + (ansiToHtml(line) || ' ') + '</div>').join('');
      cache.set(card, { lines: card.preview, html });
      return html;
    },
  };
}

export function cardBody(el, body, badges) {
  if (el.html !== body) {
    el.innerHTML = '<span class="badges"></span>' + body;
    el.html = body;
  }
  html(el.firstElementChild, badges);
}

// The set of hints is bounded by the three-key search. Move each small label
// between destinations without invalidating any terminal text underneath it.
export function directions(layer, labels, origin) {
  const cache = layer.labels ||= new Map();
  // In a regular grid nearly every hint keeps the same relative coordinates.
  // Move their shared origin once, then correct only the irregular paths.
  const { x = 0, y = 0 } = origin || {};
  translate(layer, x, y);
  for (const [key, card] of labels) {
    let el = cache.get(key);
    if (!el) {
      el = document.createElement('span');
      el.className = 'rel';
      el.textContent = key;
      cache.set(key, el);
      layer.appendChild(el);
    }
    translate(el, card.x - x, card.y - y);
  }
  for (const [key, el] of cache) {
    const hide = !labels.has(key);
    if (el.hidden !== hide) el.hidden = hide;
  }
}

function translate(el, x, y) {
  if (el.xPos === x && el.yPos === y) return;
  el.xPos = x; el.yPos = y;
  el.style.transform = `translate(${x}px,${y}px)`;
}

// Sidebar entries remain mounted when only the selection changes. The first
// button manages plugins; only .row entries participate in keyboard navigation.
export function sideSelection(side, content, selected, current) {
  if (side.html !== content) {
    html(side, content);
    side.rows = side.querySelectorAll('.row');
    side.scrolled = null;
  }
  const sel = side.rows[selected], on = side.rows[current];
  if (side.selected !== sel) {
    side.selected?.classList.remove('sel');
    sel?.classList.add('sel');
    side.selected = sel;
  }
  if (side.current !== on) {
    side.current?.classList.remove('on');
    on?.classList.add('on');
    side.current = on;
  }
}

// Defer the sole layout-dependent operation until all DOM writes are done.
export function revealSide(side, visible, station) {
  const row = visible && (side.selected || (station ? side.querySelector('[aria-current="page"]') : side.current));
  if (side.scrolled === row) return;
  if (row) row.scrollIntoView({ block: 'nearest' });
  side.scrolled = row;
}

function attr(el, key, value) {
  if (el.getAttribute(key) !== String(value)) el.setAttribute(key, value);
}

// Keep a stable SVG for the current geometry. A motion normally changes just
// two markers and the viewport, even on boards with hundreds of sessions.
function drawMarkers(el, list, color) {
  const b = bbox(list);
  const bounds = [b.x1 - 200, b.y1 - 200, b.x2 - b.x1 + 400, b.y2 - b.y1 + 400];
  attr(el, 'viewBox', bounds.join(' '));
  el.markers = new Map();
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    let rect = el.children[i];
    if (!rect || rect === el.viewport) {
      rect = document.createElementNS(el.namespaceURI, 'rect');
      rect.setAttribute('width', W);
      rect.setAttribute('height', H);
      rect.setAttribute('rx', '30');
      el.insertBefore(rect, el.viewport || null);
    }
    if (rect.xPos !== c.x) { rect.xPos = c.x; rect.setAttribute('x', c.x); }
    if (rect.yPos !== c.y) { rect.yPos = c.y; rect.setAttribute('y', c.y); }
    const fill = color(c);
    if (rect.fillColor !== fill) { rect.fillColor = fill; rect.style.fill = fill; }
    el.markers.set(c.id, rect);
  }
  if (!el.viewport) {
    el.viewport = document.createElementNS(el.namespaceURI, 'rect');
    el.viewport.setAttribute('class', 'window');
    el.appendChild(el.viewport);
  }
  while (el.children.length > list.length + 1) el.viewport.previousElementSibling.remove();
}

export function minimap(el, list, current, cam, size, color, navigating) {
  if (!navigating || !el.markers) drawMarkers(el, list, color);
  const w = size.width / cam.s, h = size.height / cam.s;
  const marker = el.markers.get(current);
  if (marker !== el.marker) {
    el.marker?.classList.remove('active');
    marker?.classList.add('active');
    el.marker = marker;
  }
  attr(el.viewport, 'x', cam.x - w / 2);
  attr(el.viewport, 'y', cam.y - h / 2);
  attr(el.viewport, 'width', w);
  attr(el.viewport, 'height', h);
}
