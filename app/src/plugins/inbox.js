import { SERVICES, targetFor } from './registry.js';

export const phaseName = {
  draft: '草稿待发送', doing: '开发中', working: '开发中', checking: '核对交付', paused: '已暂停',
  reviewDraft: '复审待发送', reviewing: '独立复审中', reviewLive: '复审中', verdict: '等你验收',
  accepted: '已验收', returned: '已退回', cancelling: '正在停止', cancelled: '已停止', uncertain: '需核对',
};
export const statusLabel = {
  starting: '启动中', working: '忙碌', waiting: '等你回应', done: '本轮结束', idle: '空闲',
  interrupted: '中断', exited: '已退出', saved: '休眠',
  error: '请求失败', blocked: '无法启动', verify: '核对上次发送', planned: '待启动',
};
// Session pairs remain ordinary, archivable cards after launch.
export const closed = r => !!r.linear || ['accepted', 'cancelled', 'returned'].includes(r.phase);
export const worker = r => ['working', 'checking', 'reviewing', 'cancelling'].includes(r.phase);
export const halted = r => ['paused', 'uncertain'].includes(r.phase);
export const reviewing = r => ['reviewDraft', 'reviewing', 'reviewLive'].includes(r.phase);
export const reviewConcern = r => r.reviewStatus === 'changes' || r.reviewStatus === 'blocked';
export const reviewLabel = r => r.reviewStatus === 'changes' ? '需修改' : r.reviewStatus === 'blocked' ? '复审受阻' : '已复审';
export const progress = r => r.phase === 'verdict' && reviewConcern(r) ? reviewLabel(r) : phaseName[r.phase];
export const badge = r => halted(r) || (r.phase === 'verdict' && reviewConcern(r)) ? 'alert'
  : r.phase === 'cancelled' || r.phase === 'returned' ? 'dim' : ['accepted', 'verdict'].includes(r.phase) ? 'good' : 'live';
export const sourceName = source => Object.hasOwn(SERVICES, source) ? SERVICES[source] : source === 'manual' ? '手动' : source.replace(/^file\./, '');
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
  if (!state.workspaces.some(w => w.path === form.workspace)) throw new Error('请选择目标工作区');
  if (!card && form.target === 'existing') throw new Error('请选择原会话，或切换到新会话');
  if (form.auto && (card || form.agent !== 'codex')) throw new Error('自动模式需要新的 Codex 会话');
  return { id: form.id, plugin: spec.id, items: [form.item, ...form.related], workspace: form.workspace,
    agent: card?.agent || form.agent, card: card?.id || null, sid: card?.sid || null, notes: form.notes,
    expectedCwd: card?.cwd || null, review: form.review, auto: form.auto, isolated: form.auto && !!form.isolated };
}

export function stages(r) {
  const sent = r.phase !== 'draft', delivered = !!r.delivery;
  const stop = halted(r), done = closed(r);
  const development = delivered ? '已交付' : r.phase === 'cancelled' ? '已停止' : stop ? '需核对' : sent ? '开发中' : '草稿待发送';
  const review = r.verdict ? reviewLabel(r) : r.phase === 'cancelled' ? '已停止' : stop ? '已暂停'
    : r.phase === 'reviewDraft' ? '草稿待发送' : reviewing(r) ? '复审中' : delivered ? '核对原文' : '等待开发';
  const final = done ? phaseName[r.phase] : r.phase === 'verdict' ? reviewConcern(r) ? '等你处理' : '等你验收' : '等待交付';
  return [
    { icon: 'doc', role: itemCode(r.inputs[0]), title: '原始任务', note: r.inputs.length > 1 ? r.inputs.length + ' 个来源' : '版本 ' + r.inputs[0].version.slice(0, 7), tone: 'ready' },
    { icon: 'terminal', role: r.agent, title: development, note: (r.attached ? '接续会话' : '新会话') + (r.sid ? ' · ' + r.sid.slice(0, 8) : ''), tone: delivered ? 'good' : stop ? 'alert' : !done ? 'live' : 'dim', edge: sent ? '已派发' : '待发送' },
    ...(r.review ? [{ icon: 'shield', role: r.agent, title: review, note: r.reviewCard ? (r.auto ? '独立 · 只读' : '独立会话') : '计划节点 · 未启动',
      edge: stop ? '已暂停' : r.reviewCard ? '已重读' : '等交付',
      tone: stop || reviewConcern(r) ? 'alert' : r.verdict ? 'good' : r.reviewCard && !done ? 'live' : 'dim' }] : []),
    { icon: 'user', role: '我', title: final, note: '手动确认', edge: r.phase === 'accepted' ? '已确认' : '验收', tone: r.phase === 'accepted' ? 'good' : r.phase === 'verdict' ? 'live' : 'dim' },
  ];
}
