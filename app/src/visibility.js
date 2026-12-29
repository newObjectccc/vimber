import { tr } from './i18n.js';
// Project paths identify canvas layers. A missing filter follows the single
// current workspace, so opening an older layout never exposes another project.
import { W, H, bbox } from './model.js';

export const shownPaths = (s) => s.shownWorkspaces ?? (s.ws ? [s.ws] : []);
export const workspaceHint = (s) =>
  s.workspaces.length ? tr('All projects hidden · Click the eye in the sidebar or use :showall') : tr('Use :add to add a project folder first');
export function restoreFilter(s) {
  const paths = s.workspaces.map((w) => w.path);
  if (Array.isArray(s.shownWorkspaces)) {
    s.shownWorkspaces = paths.filter((p) => s.shownWorkspaces.includes(p));
    if (!s.shownWorkspaces.includes(s.ws)) s.ws = s.shownWorkspaces[0] ?? null;
  } else {
    delete s.shownWorkspaces;
    if (!paths.includes(s.ws)) s.ws = paths[0] ?? null;
  }
}

// An explicit empty set means "all hidden", never "use the first project".
export function selection(s, ws, mode = 'toggle') {
  const paths = s.workspaces.map((w) => w.path);
  const shown = new Set(shownPaths(s));
  if (mode === 'all') return paths;
  if (mode === 'none') return [];
  if (!paths.includes(ws)) return paths.filter((p) => shown.has(p));
  if (mode === 'only') return [ws];
  if (shown.has(ws) && mode === 'toggle') shown.delete(ws);
  else shown.add(ws);
  return paths.filter((p) => shown.has(p));
}

// Local geometry never changes when a layer is shown/hidden. Compose projected
// copies in workspace order, with the focused layer still at its own origin.
// This keeps all editing, grouping and undo in workspace-local coordinates.
export function projectScene(state, getCards, getLinks) {
  const paths = shownPaths(state);
  const groups = paths.map((ws) => {
    const cards = getCards(ws);
    const links = getLinks(cards);
    const points = [...cards, ...links.filter((l) => l.ghost).map((l) => l.to)];
    const bounds = points.length ? bbox(points) : { x1: -W / 2, y1: -H / 2, x2: W / 2, y2: H / 2 };
    return { ws, cards, links, ...bounds };
  });
  const cols = Math.ceil(Math.sqrt(groups.length));
  let x = 0,
    y = 0,
    next = 0;
  groups.forEach((g, i) => {
    if (i % cols === 0) {
      x = 0;
      y = next;
    }
    g.dx = x - g.x1;
    g.dy = y - g.y1;
    x += g.x2 - g.x1 + 132;
    next = Math.max(next, y + g.y2 - g.y1 + 152);
  });
  const active = groups.find((g) => g.ws === state.ws);
  const ax = active?.dx ?? 0,
    ay = active?.dy ?? 0;
  const cards = [],
    links = [],
    labels = [];
  for (const g of groups) {
    g.dx -= ax;
    g.dy -= ay;
    const move = (c) => (g.dx || g.dy ? { ...c, x: c.x + g.dx, y: c.y + g.dy } : c);
    cards.push(...g.cards.map(move));
    links.push(...g.links.map((l) => ({ ...l, from: move(l.from), to: move(l.to) })));
    if (groups.length > 1) labels.push({ ws: g.ws, x: g.x1 + g.dx, y: g.y1 + g.dy - 56, count: g.cards.length });
  }
  const points = [...cards, ...links.filter((l) => l.ghost).map((l) => l.to), ...labels];
  return { cards, links, labels, points, groups };
}

const eye = '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>';
const off =
  '<path d="m3 3 18 18M9.8 5.3Q10.9 5 12 5c6.4 0 10 7 10 7s-.8 1.5-2.3 3.2M6 7C3.5 9 2 12 2 12s3.6 7 10 7c1.8 0 3.3-.5 4.7-1.3M9.9 9.9a3 3 0 0 0 4.2 4.2"/>';
export function eyeButton(label, on) {
  const what = (on ? tr('Hide') : tr('Show')) + `${tr('Projects')} ` + label;
  return `<button type="button" class="vc-eye" aria-label="${what}" aria-pressed="${on}" title="${tr('{0} · x in sidebar · ⌥-click to isolate', what)}"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">${on ? eye : off}</svg></button>`;
}
