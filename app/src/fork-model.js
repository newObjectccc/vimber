import { tr, localize } from './i18n.js';
import { W, H, STEP } from './model.js';

// Keep the preview and the saved prefix independent of a changing source.
export const targets = [
  ['codex', 'Codex', 'x'],
  ['pi', 'Pi', 'p'],
  ['claude', 'Claude Code', 'c'],
  ['droid', 'Droid', 'd'],
  ['grok', 'Grok Build', 'b'], // g/G already navigate to the first/last turn.
];
export let methodName, scopeName;
localize(() => {
  methodName = { native: tr('Native fork'), replay: tr('Turn text'), draft: tr('Handoff draft') };
  scopeName = { full: tr('All messages'), selected: tr('Choose turns'), summary: tr('Summary') };
});
export const titleOf = (t) => t.messages.find((m) => m.role === 'user')?.text || t.messages[0]?.text || '';
export const short = (s, n) => {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.length > n ? t.slice(0, n).replace(/[\ud800-\udbff]$/, '') + '…' : t;
};
export const requiresHandover = (agent) => agent === 'droid' || agent === 'grok';
export function route(agent, data, opt) {
  if (opt.draftOnly || requiresHandover(agent)) return 'draft';
  if (agent === 'codex' && data.native && opt.native && opt.scope === 'full') return 'native';
  return 'replay';
}

export function excerpt(turns) {
  // Offline, deliberately extractive. The user can edit every character.
  const indices =
    turns.length <= 8
      ? turns.map((_, i) => i)
      : [0, 1, turns.length - 5, turns.length - 4, turns.length - 3, turns.length - 2, turns.length - 1];
  return indices
    .map((i, k) => {
      const turn = turns[i];
      const answer = turn.messages.findLast((m) => m.role === 'assistant');
      const gap = k && i > indices[k - 1] + 1 ? `${tr('({0} turns omitted)', i - indices[k - 1] - 1)}

` : '';
      return gap + tr('Turn {0} · {1}', i + 1, short(titleOf(turn), 200)) + (answer ? '\n' + short(answer.text, 280) : '');
    })
    .join('\n\n');
}

export function selectedTurns(turns, opt) {
  if (opt.end < 0) return [];
  if (opt.scope === 'summary')
    return opt.summary.trim()
      ? [{ messages: [{ role: 'user', text: `${tr('[Fork summary · Reference only]')}
` + opt.summary.trim() }] }]
      : [];
  return turns.slice(0, opt.end + 1).filter((_, i) => opt.scope === 'full' || opt.picked.has(i));
}

export function dialogue(turns, agent) {
  return turns
    .flatMap((t) => t.messages.map((m) => `── ${m.role === 'user' ? tr('You') : agent} ──\n${m.text.trimEnd()}`))
    .join('\n\n');
}

export function handover(turns, agent, instruction) {
  return tr('The following history from {0} is for reference only. Do not repeat past tasks or carry over permissions.\n\n{1}\n\n── End of history · New task ──\n{2}', agent, dialogue(turns, agent), instruction);
}

const normal = (s) => s.replace(/[ \t]+\n/g, '\n').trimEnd();

// A search hit or a visible line must belong to a *unique* source turn. If
// the TUI wrapped or rewrote the text, ask for a cutoff in the picker.
export function locateTurn(turns, point) {
  if (!point) return turns.findLastIndex((t) => t.complete);
  const { text, offset, log } = point;
  if (!text) return -1;
  const at = Math.max(0, Math.min(text.length, offset));
  const start = text.lastIndexOf('\n', Math.max(0, at - 1)) + 1,
    end = text.indexOf('\n', at);
  const line = text.slice(start, end < 0 ? undefined : end).trim();
  if (log) {
    // The ordinary reader groups consecutive speakers. Branch snapshots
    // label every message. Require a complete, anchored prefix for either
    // rendering before using a character offset (repeated text is common).
    for (const grouped of [true, false]) {
      let pos = 0,
        last = '',
        found = -1;
      outer: for (let i = 0; i < turns.length; i++) {
        for (const m of turns[i].messages) {
          const who = m.role === 'user' ? tr('You') : point.agent;
          const head = grouped && last === m.role ? '\n' : (pos ? '\n\n' : '') + '── ' + who + ' ──\n';
          const body = head + normal(m.text);
          if (!text.startsWith(body, pos)) break outer;
          pos += body.length;
          if (found < 0 && at <= pos) found = i;
          last = m.role;
        }
        if (pos === text.length && found >= 0) return turns[found].complete ? found : -1;
      }
    }
  }
  if (line.length < 4) return -1;
  const hits = turns
    .map((t, i) =>
      t.messages.some((m) =>
        normal(m.text)
          .split('\n')
          .some((s) => s.trim() === line)
      )
        ? i
        : -1
    )
    .filter((i) => i >= 0);
  return hits.length === 1 && turns[hits[0]].complete ? hits[0] : -1;
}

export function forkLabel(f) {
  if (!f) return '';
  const text = f.scope === 'full' ? methodName[f.method] : scopeName[f.scope] + (f.method === 'draft' ? tr('Draft') : '');
  return `⑂ ${f.parentAgent} #${f.number} · ${text}${f.branch ? ` ${tr('· Separate tree')}` : ''}`;
}

// Prefer an adjacent column over drawing a link through an unrelated card.
// Each existing card blocks at most two candidate columns.
export function forkPositions(source, cards, count) {
  const top = source.y - ((count - 1) * (H + STEP)) / 2;
  for (let n = 1; n <= cards.length + 1; n++) {
    for (const dir of [1, -1]) {
      const x = source.x + dir * n * (W + 2 * STEP);
      const positions = Array.from({ length: count }, (_, i) => ({ x, y: top + i * (H + STEP) }));
      if (!cards.some((c) => Math.abs(c.x - x) < W + 16 && positions.some((p) => Math.abs(c.y - p.y) < H + 16)))
        return positions;
    }
  }
}
