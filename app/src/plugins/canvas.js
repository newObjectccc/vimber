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
  const title = (run.linear ? review ? '验收 · ' : '执行 · ' : review ? '复审 · ' : '') + brief(run.inputs[0]);
  const agent = review && run.linear ? run.linear.check.agent : run.agent;
  const startedAt = run.linear?.[review ? 'check' : 'work'].startedAt || 0;
  state.cards.push({ id, ws: run.workspace, agent, title, named: true,
    ...(run.worktree ? { cwd: run.worktree } : {}), ...pos, preview: [], sid: null, startedAt, stationRun: run.id });
  if (state.ws === run.workspace && !state.cur) state.cur = id;
}

// SQLite owns run and card IDs. Projection into a JSON layout is repeatable,
// including after a crash between dispatch and save_state.
export function sessionPairs(launches = []) {
  return launches.filter(l => l.work.startedAt).map(l => ({
    id: l.id, plugin: 'work-station', linear: l, workspace: l.workspace, agent: l.work.agent,
    card: l.work.card, sid: l.work.sid, review: !!l.check.startedAt,
    reviewCard: l.check.startedAt ? l.check.card : null, reviewSid: l.check.sid,
    inputs: [{ id: l.issue, code: l.code, title: l.title, source: 'linear.mine' }],
  }));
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
      const agent = review && r.linear ? r.linear.check.agent : r.agent;
      if (!card || card.ws !== r.workspace || card.agent !== agent) continue;
      const sid = review ? r.reviewSid : r.sid;
      if (sid && !card.sid && card.stationRun === r.id) card.sid = sid;
      bindings.set(card.id, { run: r, review });
    }
  }
  return bindings;
}

export function policy(binding, card) {
  if (!binding) return card.stationRun ? { blocked: '找不到这张卡片的流程记录，请在插件管理重新加载并核对' } : {};
  const { run, review } = binding;
  const sid = review ? run.reviewSid : run.sid;
  if ((card.cwd || card.ws) !== (run.worktree || run.workspace)) return { blocked: '会话目录已变化，请在工作台核对流程' };
  if (sid && card.sid !== sid) return { blocked: '会话 ID 已改变，请在工作台核对原记录' };
  if (run.auto && worker(run)) return { blocked: '自动流程正在运行，请从流程图查看进度或停止' };
  if (run.auto && !sid) return { blocked: '尚未收到确切会话 ID，已保留原记录' };
  if (run.phase === 'uncertain') return { blocked: '前一次运行结果不明，请先核对流程' };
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
  if (run.linear) return `<button class="flow-badge live" data-flow="${esc(run.id)}" title="返回 Work Station">${review ? '验收' : '执行'} · ${esc(run.linear.code)} ↗</button>`;
  const label = review ? '复审' : '开发';
  return `<button class="flow-badge ${badge(run)}" data-flow="${esc(run.id)}" title="查看派发记录与流程图">${label} · ${progress(run)} ↗</button>`;
}

export function flowPreview(binding) {
  if (!binding) return '';
  const { run, review } = binding;
  if (run.linear) return `<div class="flow-preview">${esc(run.linear.title)}</div><div class="flow-info">${review ? '监听执行会话，合入主分支后按用例验收' : '按共识和验收文档执行'}</div>`;
  const info = review ? run.verdict : run.delivery;
  const text = info || (review ? '独立会话核对验收条件、变更与测试结果' : run.inputs[0].body);
  return `<div class="flow-preview">${esc(text || run.inputs[0].title)}</div><div class="flow-info">${esc(run.message)}</div>`;
}

// Use a local summary only while no terminal screen or transcript is
// available. Keep task bodies out of the persistent canvas layout.
export function flowSummary(binding) {
  if (!binding) return '';
  const { run, review } = binding;
  if (run.linear) return (review ? '验收 · ' : '执行 · ') + brief(run.inputs[0]);
  const inputs = review && run.reviewInputs?.length ? run.reviewInputs : run.inputs;
  const lines = [
    (review ? '独立复审' : '开发任务') + '  ·  ' + progress(run),
    ...inputs.map(i => [brief(i), i.body].filter(Boolean).join('\n')),
    !review && run.notes && '补充说明\n' + run.notes,
    !review && run.feedback && '上次复审意见\n' + run.feedback,
    !review && run.delivery && '交付摘要\n' + run.delivery,
    run.verification && '验证记录\n' + run.verification,
    review && run.verdict && '复审意见\n' + run.verdict,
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
    const tone = halted(run) || concern ? 'alert' : ghost ? 'dim' : run.verdict ? 'good' : 'live';
    svg += `<path class="${tone}" d="${curve(from, to)}" ${ghost ? 'stroke-dasharray="6 6"' : ''} marker-end="url(#vc-arrow)"/>`;
    const gap = Math.abs(from.x - to.x) - W;
    if (gap >= 70) {
      const label = run.linear ? '监听' : halted(run) ? '暂停' : ghost ? '等交付' : concern ? reviewLabel(run) : '复审';
      content += `<button data-flow="${esc(run.id)}" class="edge-tag ${tone}" style="left:${(from.x+to.x+W)/2}px;top:${(from.y+to.y+H)/2-16}px">${label}</button>`;
    }
    if (ghost) {
      content += `<button data-flow="${esc(run.id)}" class="flow-ghost ${tone}" style="left:${to.x}px;top:${to.y}px">
        <span>◇　独立复审 · ${esc(run.agent)}</span><strong>${halted(run) ? '已暂停' : '等待开发交付'}</strong>
        <small>${halted(run) ? '查看原因并处理 →' : '重读原任务，再启动新会话'}</small></button>`;
    }
  }
  const html = `<svg width="1" height="1" aria-hidden="true"><defs><marker id="vc-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--dim)"/></marker></defs>${svg}</svg>` + content;
  if (layer.last !== html) { layer.innerHTML = html; layer.last = html; }
}
