// Pure canvas geometry and agent status rules.

export const W = 340, H = 204, STEP = 40;
export const OPP = { h: 'l', l: 'h', j: 'k', k: 'j' };

export const center = c => ({ x: c.x + W / 2, y: c.y + H / 2 });

export function nearest(cards, id, dir) {
  const from = cards.find(c => c.id === id);
  if (!from) return null;
  const a = center(from);
  let best = null, bestScore = Infinity;
  for (const card of cards) {
    if (card.id === id) continue;
    const b = center(card), dx = b.x - a.x, dy = b.y - a.y;
    const horiz = dir === 'h' || dir === 'l';
    const main = dir === 'l' ? dx : dir === 'h' ? -dx : dir === 'j' ? dy : -dy;
    const side = Math.abs(horiz ? dy : dx);
    if (main <= 1 || side > main * 2) continue;
    const score = main + side * 2;
    if (score < bestScore) { best = card.id; bestScore = score; }
  }
  return best;
}

export function order(cards) {
  const rows = [];
  for (const c of [...cards].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    if (row && c.y - row[0].y < H * .6) row.push(c); else rows.push([c]);
  }
  return rows.flatMap(r => r.sort((a, b) => a.x - b.x));
}

export function bbox(cards) {
  return {
    x1: Math.min(...cards.map(c => c.x)), y1: Math.min(...cards.map(c => c.y)),
    x2: Math.max(...cards.map(c => c.x + W)), y2: Math.max(...cards.map(c => c.y + H)),
  };
}

/* Moves away from occupied space in the direction of dy until the card fits. */
export function freeSpot(cards, x, y, dy) {
  while (cards.some(c => Math.abs(c.x - x) < W + 16 && Math.abs(c.y - y) < H + 16)) y += (Math.sign(dy) || 1) * STEP;
  return { x, y };
}

export { deriveStatus } from './agent-status.js';

const FRAME = /^[\s─-▟]*$/;

/* The last meaningful lines of a captured screen, without box borders. */
export function previewLines(screen, count, plain) {
  return screen.split('\n')
    .filter(line => !FRAME.test(plain(line)))
    .map(line => line
      .replace(/^((?:\x1b\[[0-9;:]*m|\s)*)[│┃║]/, '$1')
      .replace(/[│┃║]((?:\x1b\[[0-9;:]*m|\s)*)$/, '$1'))
    // Right-aligned hints would otherwise show as an empty line with an ellipsis.
    .map(line => /^\s{40,}/.test(plain(line)) ? line.replace(/^((?:\x1b\[[0-9;:]*m)*)\s+/, '$1') : line)
    .slice(-count);
}

export function titleFrom(prompt) {
  const line = String(prompt).split('\n').map(s => s.trim()).find(Boolean) || '';
  return line.length > 28 ? line.slice(0, 28) + '…' : line;
}
