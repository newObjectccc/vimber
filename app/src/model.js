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

const ASKING_TOOLS = /^(AskUser|AskUserQuestion|ExitPlanMode|ExitSpecMode)$/;
const ASKING_SCREEN = /Do you want to (proceed|make this edit|create|run)|Would you like to run|Allow command\?|Press enter to confirm|\(y\/n\)|\[y\/N\]|❯ 1\. Yes/i;
/* Prompts shown before any hook or transcript exists: folder trust, update notices. */
const STARTUP_SCREEN = /trust this folder|Do you trust|Enter to confirm|enter continue · esc|Hooks need review/i;
const HOOKED = ['claude', 'codex', 'droid', 'pi'];

function fromEvent(event, hook, prompted) {
  switch (event) {
    case 'UserPromptSubmit': case 'PostToolUse': case 'Working': case 'task_started': return 'working';
    case 'PreToolUse': return ASKING_TOOLS.test(hook.tool_name || '') ? 'waiting' : 'working';
    case 'PermissionRequest': return 'waiting';
    case 'Notification': {
      const what = `${hook.notification_type || ''} ${hook.message || ''}`;
      if (/permission|elicitation|approval/i.test(what)) return 'waiting';
      return prompted ? 'done' : 'idle';
    }
    case 'Stop': case 'task_complete': return 'done';
    case 'Interrupted': case 'turn_aborted': return 'interrupted';
    default: return 'idle';
  }
}

/**
 * working | waiting | done | idle | interrupted | exited | saved (no process).
 * `typed` records what the user did in the terminal after the last event, which
 * covers answers and interrupts that agents report with no hook at all.
 */
export function deriveStatus(card, snap, now, screenText, typed = {}) {
  if (!snap || !snap.exists) return 'saved';
  if (snap.dead) return 'exited';
  const quiet = now - snap.activity;
  const tail = screenText.trimEnd().split('\n').slice(-16).join('\n');
  if (STARTUP_SCREEN.test(tail) && !(typed.answeredAt > snap.activity) && fromEvent(snap.event, snap.hook || {}) === 'idle') return 'waiting';
  if (!HOOKED.includes(card.agent) || (!snap.event && card.agent !== 'codex')) {
    if (ASKING_SCREEN.test(tail)) return 'waiting';
    return quiet < 3000 ? 'working' : 'idle';
  }
  let status = fromEvent(snap.event, snap.hook || {}, card.prompted);
  if (card.agent === 'codex') {
    // Codex writes its transcript only after the first turn starts and never logs
    // approvals or menus, so those are read off the screen.
    if (!snap.event && /esc to interrupt/i.test(tail)) status = 'working';
    if (status === 'working' && ASKING_SCREEN.test(tail)) status = 'waiting';
    if (/enter (select|continue) · esc[^\n]*$/.test(tail)) status = 'waiting';
  }
  if (status === 'waiting' && typed.answeredAt > snap.eventAt) status = 'working';
  if (status === 'working') {
    if (typed.interruptedAt > snap.eventAt && quiet > 1500) return 'interrupted';
    // Every agent animates while busy; a silent screen means the turn ended without saying so.
    if (quiet > 12000) return 'idle';
  }
  return status;
}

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
