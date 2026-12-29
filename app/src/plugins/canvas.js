import { tr } from '../i18n.js';
import { W, H, freeSpot } from '../model.js';
import { esc } from '../ansi.js';
import { brief, progress, closed, worker, badge, halted, reviewConcern, reviewLabel } from './inbox.js';

const planned = (cards, from) => freeSpot(cards, from.x + W + 124, from.y, 1);

function makeCard(state, run, review, parent) {
  const id = review ? run.reviewCard : run.card;
  if (!id || (run.attached && !review) || run.phase === 'cancelled') return;
  if (!state.workspaces.some(w => w.path === run.workspace)) return;
  if (state.cards.some(c => c.id === id) || state.archive.some(c => c.id === id)) return;
  const cards = state.cards.filter(c => c.ws === run.workspace);
  const pos = parent ? planned(cards, parent) : freeSpot(cards, 0, 0, 1);
  const role = run.roles?.[Number(review)];
  const title = role?.title || (review ? `${tr('Review ·')} ` : '') + brief(run.inputs[0]);
  const agent = role?.agent || run.agent;
  const startedAt = role?.startedAt || 0;
  state.cards.push({ id, ws: run.workspace, agent, title, named: true,
    ...(run.worktree ? { cwd: run.worktree } : {}), ...pos, preview: [], sid: null, startedAt, stationRun: run.id });
  if (state.ws === run.workspace && !state.cur) state.cur = id;
}

export function projectRuns(state, runs) {
  const bindings = new Map();
  for (const r of [...runs].reverse()) {
    makeCard(state, r, false);
    const from = state.cards.find(c => c.id === r.card);
    if (r.reviewCard) makeCard(state, r, true, from);
    for (const review of [false, true]) {
      const id = review ? r.reviewCard : r.card;
      // Archived cards can be read and restored without another snapshot.
      // Keep their binding so the same resume policy applies after restart.
      const card = id && (state.cards.find(c => c.id === id) || state.archive.find(c => c.id === id));
      const agent = r.roles?.[Number(review)]?.agent || r.agent;
      if (!card || card.ws !== r.workspace || card.agent !== agent) continue;
      const sid = review ? r.reviewSid : r.sid;
      if (sid && !card.sid && card.stationRun === r.id) card.sid = sid;
      bindings.set(card.id, { run: r, review });
    }
  }
  return bindings;
}

export function policy(binding, card) {
  if (!binding) return card.stationRun ? { blocked: tr('Workflow record missing for this card. Reload plugins in the manager and check again.') } : {};
  const { run, review } = binding;
  const sid = review ? run.reviewSid : run.sid;
  if ((card.cwd || card.ws) !== (run.worktree || run.workspace)) return { blocked: tr('Session directory changed. Check the workflow in Work Station.') };
  if (sid && card.sid !== sid) return { blocked: tr('Session ID changed. Check the original record in Work Station.') };
  if (run.auto && worker(run)) return { blocked: tr('Workflow running. Check progress or stop it in the workflow diagram.') };
  if (run.auto && !sid) return { blocked: tr('Waiting for a confirmed session ID. Original record kept.') };
  if (run.phase === 'uncertain') return { blocked: tr('Previous result uncertain. Check the workflow first.') };
  // New guided cards may receive their SID from a later terminal poll.
  // Once started, never let a failed resume silently become a fresh launch.
  return { strict: !!(run.auto || (!review && run.attached) || sid || card.sid || card.startedAt) };
}

export function effectiveStatus(binding, fallback) {
  if (!binding || !['saved', 'exited'].includes(fallback)) return fallback;
  const { run, review } = binding;
  if (!run.auto) return fallback;
  if (review ? run.verdict : run.delivery) return 'done';
  if (worker(run)) return 'working';
  if (halted(run)) return 'interrupted';
  return fallback;
}

export function flowBadge(binding) {
  if (!binding) return '';
  const { run, review } = binding;
  const role = run.roles?.[Number(review)];
  if (role) return `<button class="flow-badge live" data-flow="${esc(run.id)}" title="${esc(role.destination)}">${esc(role.badge)}</button>`;
  const label = review ? tr('Review') : tr('Development');
  return `<button class="flow-badge ${badge(run)}" data-flow="${esc(run.id)}" title="${tr('View assignment history and workflow')}">${label} · ${progress(run)} ↗</button>`;
}

export function flowPreview(binding) {
  if (!binding) return '';
  const { run, review } = binding;
  const role = run.roles?.[Number(review)];
  if (role) return `<div class="flow-preview">${esc(role.preview)}</div><div class="flow-info">${esc(role.detail)}</div>`;
  const info = review ? run.verdict : run.delivery;
  const text = info || (review ? tr('A separate session checks acceptance criteria, changes and test results') : run.inputs[0].body);
  return `<div class="flow-preview">${esc(text || run.inputs[0].title)}</div><div class="flow-info">${esc(run.message)}</div>`;
}

// Use a local summary only while no terminal screen or transcript is
// available. Keep task bodies out of the persistent canvas layout.
export function flowSummary(binding) {
  if (!binding) return '';
  const { run, review } = binding;
  const role = run.roles?.[Number(review)];
  if (role) return role.title;
  const inputs = review && run.reviewInputs?.length ? run.reviewInputs : run.inputs;
  const lines = [
    (review ? tr('Independent review') : tr('Development task')) + '  ·  ' + progress(run),
    ...inputs.map(i => [brief(i), i.body].filter(Boolean).join('\n')),
    !review && run.notes && `${tr('Additional instructions')}
` + run.notes,
    !review && run.feedback && `${tr('Previous review notes')}
` + run.feedback,
    !review && run.delivery && `${tr('Delivery summary')}
` + run.delivery,
    run.verification && `${tr('Verification record')}
` + run.verification,
    review && run.verdict && `${tr('Review notes')}
` + run.verdict,
    run.message,
  ];
  return lines.filter(Boolean).join('\n\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

export function pairs(cards, runs) {
  const occupied = [...cards], result = [];
  for (const run of runs) {
    if (!run.review || ['cancelled','returned'].includes(run.phase)) continue;
    const from = cards.find(c => c.id === run.card);
    if (!from) continue;
    let to = cards.find(c => c.id === run.reviewCard);
    if (!to && (run.reviewCard || closed(run))) continue;
    const ghost = !to;
    if (ghost) {
      to = planned(occupied, from);
      occupied.push(to);
    }
    result.push({ from, to, run, ghost });
  }
  return result;
}

function curve(a, b) {
  const vertical = Math.abs(b.x - a.x) < W + 36 && Math.abs(b.y - a.y) >= H;
  if (vertical) {
    const x = a.x + W / 2, tx = b.x + W / 2;
    const y = a.y + (b.y > a.y ? H : 0), ty = b.y + (b.y > a.y ? 0 : H);
    return `M${x} ${y} C${x} ${(y+ty)/2} ${tx} ${(y+ty)/2} ${tx} ${ty}`;
  }
  const x = a.x + (b.x > a.x ? W : 0), tx = b.x + (b.x > a.x ? 0 : W);
  const y = a.y + H / 2, ty = b.y + H / 2;
  return `M${x} ${y} C${(x+tx)/2} ${y} ${(x+tx)/2} ${ty} ${tx} ${ty}`;
}

export function drawEdges(world, links) {
  let layer = world.querySelector('.flow-layer');
  if (!links.length) { layer?.remove(); return; }
  if (!layer) {
    layer = document.createElement('div'); layer.className = 'flow-layer'; world.prepend(layer);
  }
  let svg = '', content = '';
  for (const { from, to, run, ghost } of links) {
    const concern = reviewConcern(run);
    const tone = run.edgeTone || (halted(run) || concern ? 'alert' : ghost ? 'dim' : run.verdict ? 'good' : 'live');
    svg += `<path class="${tone}" d="${run.reverse ? curve(to, from) : curve(from, to)}" ${ghost ? 'stroke-dasharray="6 6"' : ''} marker-end="url(#vc-arrow)"/>`;
    const gap = Math.abs(from.x - to.x) - W;
    if (gap >= 70) {
      const label = run.relation ? esc(run.relation) : halted(run) ? tr('Pause') : ghost ? tr('Awaiting delivery') : concern ? reviewLabel(run) : tr('Review');
      content += `<button data-flow="${esc(run.id)}" class="edge-tag ${tone}" style="left:${(from.x+to.x+W)/2}px;top:${(from.y+to.y+H)/2-16}px">${label}</button>`;
    }
    if (ghost) {
      content += `<button data-flow="${esc(run.id)}" class="flow-ghost ${tone}" style="left:${to.x}px;top:${to.y}px">
        <span>${tr('◇　Independent review · {0}', esc(run.agent))}</span><strong>${halted(run) ? tr('Paused') : tr('Waiting for implementation')}</strong>
        <small>${halted(run) ? tr('View and resolve →') : tr('Reread the task, then start a new session')}</small></button>`;
    }
  }
  const html = `<svg width="1" height="1" aria-hidden="true"><defs><marker id="vc-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--dim)"/></marker></defs>${svg}</svg>` + content;
  if (layer.last !== html) { layer.innerHTML = html; layer.last = html; }
}

// The application consumes session policy and presentation through this API.
// SQLite owns run/card identities. Reprojection into a saved layout is idempotent.
export class CanvasLinks {
  runs = [];
  bindings = new Map();

  replace(state, runs) {
    this.runs = runs;
    this.bindings = projectRuns(state, runs);
  }
  rule(card) { return policy(this.bindings.get(card.id), card); }
  pending(card) {
    const binding = this.bindings.get(card.id);
    return !!binding && !closed(binding.run);
  }
  canResume(card) { return !this.rule(card).blocked && (!this.linked(card) || !!(card.startedAt || card.sid)); }
  linked(card) { return this.bindings.has(card.id); }
  owner(card) { return this.bindings.get(card.id)?.run.id; }
  status(card, fallback) { return effectiveStatus(this.bindings.get(card.id), fallback); }
  links(cards) { return pairs(cards, this.runs); }
  summary(card) { return flowSummary(this.bindings.get(card.id)); }
  preview(card) { return flowPreview(this.bindings.get(card.id)); }
  badge(card) { return flowBadge(this.bindings.get(card.id)); }
  draw(world, links) { drawEdges(world, links); }
}
