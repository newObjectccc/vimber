import { tr, localize } from '../i18n.js';
import { SERVICES, targetFor } from './registry.js';

export let phaseName;
localize(() => {
  phaseName = {
    draft: tr('Draft ready to send'), doing: tr('In development'), working: tr('In development'), checking: tr('Verify delivery'), paused: tr('Paused'),
    reviewDraft: tr('Review ready to send'), reviewing: tr('Independent review in progress'), reviewLive: tr('Under review'), verdict: tr('Awaiting acceptance'),
    accepted: tr('Accepted'), returned: tr('Returned'), cancelling: tr('Stopping'), cancelled: tr('Stopped'), uncertain: tr('Needs verification'),
  };
});
export { statusLabel } from '../../plugins/driver-sdk/session.js';
// Session pairs remain ordinary, archivable cards after launch.
export const closed = r => ['linked', 'accepted', 'cancelled', 'returned'].includes(r.phase);
export const worker = r => ['working', 'checking', 'reviewing', 'cancelling'].includes(r.phase);
export const halted = r => ['paused', 'uncertain'].includes(r.phase);
export const reviewing = r => ['reviewDraft', 'reviewing', 'reviewLive'].includes(r.phase);
export const reviewConcern = r => r.reviewStatus === 'changes' || r.reviewStatus === 'blocked';
export const reviewLabel = r => r.reviewStatus === 'changes' ? tr('Changes needed') : r.reviewStatus === 'blocked' ? tr('Review blocked') : tr('Reviewed');
export const progress = r => r.phase === 'verdict' && reviewConcern(r) ? reviewLabel(r) : phaseName[r.phase];
export const badge = r => halted(r) || (r.phase === 'verdict' && reviewConcern(r)) ? 'alert'
  : r.phase === 'cancelled' || r.phase === 'returned' ? 'dim' : ['accepted', 'verdict'].includes(r.phase) ? 'good' : 'live';
export const sourceName = source => Object.hasOwn(SERVICES, source) ? SERVICES[source] : source === 'manual' ? tr('Manual') : source.replace(/^file\./, '');
export const itemCode = i => i.code && i.code !== sourceName(i.source) ? i.code : sourceName(i.source);
export const brief = i => (i.code && i.code !== sourceName(i.source) ? i.code + ' · ' : '') + i.title;
export const emptyData = () => ({ items: [], feeds: [], hidden: [], runs: [] });
export const ref = ({ id, version }) => ({ id, version });
export const newId = () => crypto.randomUUID();
export const reviewBasis = run => run.reviewInputs?.length ? run.reviewInputs : run.inputs;
export const sameVersion = (a, b) => a.id === b.id && a.version === b.version;

export function hasNewerInput(run, data) {
  const basis = reviewBasis(run);
  return basis.some((i, n) => data.items.some(x => x.id === i.id && !sameVersion(x, i) && !sameVersion(x, run.inputs[n])));
}

// All views share the same claims. Count once per immutable host snapshot
// instead of sorting every plugin's inbox on every Vim keystroke.
const claims = data => new Set(data.runs.filter(r => !closed(r)).flatMap(r => r.inputs.map(i => i.id)));
export function pendingCounter(data) {
  const taken = claims(data), counts = new Map();
  for (const item of data.items) {
    if (!taken.has(item.id)) counts.set(item.source, (counts.get(item.source) || 0) + 1);
  }
  return spec => spec.opts.sources.reduce((sum, key) => sum + (counts.get(key) || 0), counts.get('manual') || 0);
}

// Retain only the last expanded view. The in-memory tutorial has no host
// revision and intentionally mutates its items, so it bypasses this cache.
const recent = new WeakMap();
export function inbox(data, spec) {
  const previous = recent.get(data);
  if (previous && previous.revision === data.revision && previous.spec === spec) return previous.rows;
  const allowed = item => item.source === 'manual' || spec.opts.sources.includes(item.source);
  const claimed = claims(data);
  const accepted = new Map(), archived = new Set();
  // Runs are ordered newest first. Compare the version accepted for review,
  // which may be newer than the one originally dispatched.
  for (const run of data.runs) {
    if (run.phase !== 'accepted') continue;
    const basis = reviewBasis(run);
    for (const i of basis) if (!accepted.has(i.id)) accepted.set(i.id, i);
    archived.add(basis[0].id + '/' + basis[0].version);
  }
  const pending = data.items.filter(i => allowed(i) && !claimed.has(i.id))
    .map(item => {
      const last = accepted.get(item.id);
      return { id: item.id, item, kind: 'pending', prior: last && !sameVersion(last, item) ? last : null };
    })
    .sort((a, b) => (a.item.priority || 5) - (b.item.priority || 5));
  const runs = data.runs.filter(r => r.plugin === spec.id || r.inputs.some(allowed))
    .map(run => ({ id: run.id, item: run.inputs[0], run, kind: closed(run) ? 'history' : 'active' }));
  const active = runs.filter(r => r.kind === 'active');
  const done = runs.filter(r => r.kind === 'history');
  const hidden = data.hidden.filter(i => allowed(i) && !archived.has(i.id + '/' + i.version)).map(item => ({ id: item.id, item, kind: 'hidden' }));
  const rows = { all: [...pending, ...active], pending, active, history: [...done, ...hidden] };
  if (data.revision != null) recent.set(data, { revision: data.revision, spec, rows });
  return rows;
}

export function matching(rows, query) {
  if (!query.trim()) return rows;
  const q = query.trim().toLowerCase();
  return rows.filter(({ item, run }) => [item.title, item.project, item.code, item.body, sourceName(item.source), run?.agent, run?.workspace]
    .some(text => text?.toLowerCase().includes(q)));
}

// Only ordinary session cards can represent an existing conversation in
// either a daily brief or the handoff picker.
export const isSessionCard = c => !c.kind && !c.planned && !c.deliveryPending;

export function choices(state, data, path) {
  const inUse = new Set(data.runs.filter(r => !closed(r)).flatMap(r => [r.card, r.reviewCard]));
  return state.cards.filter(c => c.ws === path && isSessionCard(c) && !inUse.has(c.id));
}

export function defaults(spec, row, state) {
  const target = targetFor(spec, row.item.project, state.workspaces, state.ws);
  return { id: newId(), item: ref(row.item), workspace: target.path, warning: target.warning, mapped: target.mapped,
    target: 'new', card: '', agent: spec.opts.agent, notes: '', related: [], auto: false, isolated: false,
    review: spec.opts.workflow === 'implement-then-review' };
}

export function plan(spec, form, state, data) {
  const card = form.target === 'existing' && choices(state, data, form.workspace).find(c => c.id === form.card);
  if (!state.workspaces.some(w => w.path === form.workspace)) throw new Error(tr('Choose a destination workspace'));
  if (!card && form.target === 'existing') throw new Error(tr('Select the original session or switch to a new one'));
  if (form.auto && (card || form.agent !== 'codex')) throw new Error(tr('Automatic mode requires a new Codex session'));
  return { id: form.id, plugin: spec.id, items: [form.item, ...form.related], workspace: form.workspace,
    agent: card?.agent || form.agent, card: card?.id || null, sid: card?.sid || null, notes: form.notes,
    expectedCwd: card?.cwd || null, review: form.review, auto: form.auto, isolated: form.auto && !!form.isolated };
}

export function stages(r) {
  const sent = r.phase !== 'draft', delivered = !!r.delivery;
  const stop = halted(r), done = closed(r);
  const development = delivered ? tr('Delivered') : r.phase === 'cancelled' ? tr('Stopped') : stop ? tr('Needs verification') : sent ? tr('In development') : tr('Draft ready to send');
  const review = r.verdict ? reviewLabel(r) : r.phase === 'cancelled' ? tr('Stopped') : stop ? tr('Paused')
    : r.phase === 'reviewDraft' ? tr('Draft ready to send') : reviewing(r) ? tr('Under review') : delivered ? tr('Verify original') : tr('Awaiting development');
  const final = done ? phaseName[r.phase] : r.phase === 'verdict' ? reviewConcern(r) ? tr('Needs attention') : tr('Awaiting acceptance') : tr('Waiting for delivery');
  return [
    { icon: 'doc', role: itemCode(r.inputs[0]), title: tr('Original task'), note: r.inputs.length > 1 ? r.inputs.length + ` ${tr('sources')}` : `${tr('Version')} ` + r.inputs[0].version.slice(0, 7), tone: 'ready' },
    { icon: 'terminal', role: r.agent, title: development, note: (r.attached ? tr('Resume session') : tr('New session')) + (r.sid ? ' · ' + r.sid.slice(0, 8) : ''), tone: delivered ? 'good' : stop ? 'alert' : !done ? 'live' : 'dim', edge: sent ? tr('Assigned') : tr('Unsent') },
    ...(r.review ? [{ icon: 'shield', role: r.agent, title: review, note: r.reviewCard ? (r.auto ? tr('Independent · Read only') : tr('Independent session')) : tr('Planned · Not started'),
      edge: stop ? tr('Paused') : r.reviewCard ? tr('Reread') : tr('Awaiting delivery'),
      tone: stop || reviewConcern(r) ? 'alert' : r.verdict ? 'good' : r.reviewCard && !done ? 'live' : 'dim' }] : []),
    { icon: 'user', role: tr('Me'), title: final, note: tr('Manual confirmation'), edge: r.phase === 'accepted' ? tr('Confirmed') : tr('Acceptance'), tone: r.phase === 'accepted' ? 'good' : r.phase === 'verdict' ? 'live' : 'dim' },
  ];
}
