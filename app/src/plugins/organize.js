import { esc } from '../ansi.js';
import { block, icon, provider } from './ui.js';
import { newId, ref } from './inbox.js';
import { dayKey } from './deadlines.js';

// Only ask about a bounded set of currently actionable source documents.
// The host resolves immutable references once for the user's review and
// again just before inference. A group represents one decision.
export function packet(d, mode, id) {
  let left = 24;
  const groups = [];
  for (const t of d.all) {
    if (!left || groups.length >= 12) break;
    if (t.until || t.busy || (id && t.id !== id) || (mode === 'more' && t.suggestion)) continue;
    const items = t.items.slice(0, Math.min(3,left));
    groups.push({ stamp:t.stamp, items, hint:t.hint });
    left -= items.length;
  }
  const topics = groups.map(g => ({ hint:g.hint, items:g.items.map(ref) }));
  return { groups, topics, count:24 - left };
}

const angles = {
  release:['优先看上线风险','找出放量前最需要解决的问题，准备验证要求。'],
  quick:['我现在只有 15 分钟','先处理能立刻解除阻塞的沟通，准备一段回复。'],
  local:['只看本地排序','隐藏 AI 建议，按截止时间、风险和会话状态排列。'],
};

function sample(h) {
  const { sample } = h;
  const canSwitch = sample.modes.release?.size && [...sample.modes.release.values()].some(s => s.order === 'first');
  const modes = Object.entries(angles).filter(([k]) => k !== 'quick' || canSwitch);
  const next = sample.mode === 'release' ? canSwitch ? 'quick' : 'local' : 'release';
  h.ask('换个角度安排今天',
    `<p class="vc-text">同一批资料，可以有不同的下一步。试试换个侧重点。</p>
      ${modes.map(([k,[label,note]]) => `<label class="vc-check db-choice">
      <input name="angle" type="radio" value="${k}"${k === next ? ' checked' : ''}><span><strong>${label}</strong><span>${note}</span></span></label>`).join('')}
      <p class="vc-sub">示例使用预先写好的建议，不调用模型。切到自己的工作后，可以直接写下今天的要求。</p>`,
    '查看示例安排',v => {
      sample.mode = v.get('angle'); sample.insights = sample.modes[sample.mode];
      h.resetDay(); h.paint(); h.host.render();
    });
}

function scope(group,n) {
  const first = group.items[0];
  const materials = group.items.map(i => {
    const context = [i.code,i.stage,i.due,i.zone || i.timeZone,i.allDay ? '全天' : '', i.received && '收件 ' + i.received,
      i.priority && '优先级 ' + i.priority].filter(Boolean).join(' · ');
    return `<div class="db-original"><div class="vc-row">${provider(i.source)}${esc(context)}</div>
        <strong>${esc(i.title)}</strong><div class="vc-copyable">${esc(i.excerpt)}</div></div>`;
  }).join('');
  return `<div class="db-scope"><label class="vc-check">
    <input name="include" value="${n}" type="checkbox" checked aria-label="包含 ${esc(first.title)}">
    ${provider(first.source,false)}<span>${esc(first.title)}</span></label>
    ${block('核对 ' + group.items.length + ' 条摘要',materials)}</div>`;
}

const prompts = ['我只有 15 分钟，先处理能立刻解除阻塞的沟通，准备回复草稿。','优先处理别人等我回复的事。','找出可以立刻交给 Agent 的工作。'];

export async function organize(h,mode,id) {
  if (h.demo) return sample(h);
  if (h.organizing) return h.notice('Codex 正在整理，可随时停止。');
  const { day, spec } = h, { groups, topics, count } = packet(day,mode,id);
  if (!groups.length) return h.notice('暂无需要整理的资料，稍后再看的事项不会发送。');
  const preview = await h.rpc('briefPreview', { topics });
  if (h.spec !== spec || h.panel !== 'today' || h.demo) return;
  const goal = h.insights.get(spec.id)?.goal ?? spec.opts.briefPrompt ?? '';
  h.ask('让 Codex 安排今天',
    `<label>今天要优先考虑什么？<textarea name="goal" maxlength="400" rows="2"
      placeholder="可以直接说明时间、优先级或担心的风险。">${esc(goal)}</textarea></label>
      <div class="vc-actions db-quick">${['只有 15 分钟','有人等我','适合委派'].map((label,i) =>
        `<button type="button" data-fill="${prompts[i]}">${label}</button>`).join('')}</div>
      <div class="db-send-info">${icon('spark',17)}
        <p>本机 Codex CLI 会把勾选的摘要和你的要求交给模型，可能消耗额度。使用默认登录，跳过自定义配置。只给建议和草稿。</p></div>
      <h3>本次资料 <small>${groups.length} 件事 · ${count} 条摘要</small></h3>
      ${preview.map(scope).join('')}
      <p class="vc-sub">每次最多 12 件事，每件选前 3 条，合计不超过 24 条。不附加终端内容或项目目录。建议仅保留到今天结束或退出应用。</p>`,
    '同意并整理', values => {
      const picks = values.getAll('include').map(Number);
      if (!picks.length) throw new Error('请至少选择一件事。');
      const selected = picks.map(n => groups[n]), current = h.dayFor(spec);
      if (dayKey(Date.now()) !== day.day || selected.some(g =>
        !current.all.some(t => t.stamp === g.stamp && !t.until && !t.busy))) throw new Error('待处理内容已变化，请重新核对本次资料。');
      const request = { job:newId(), day:day.day, goal:values.get('goal').trim(), topics:picks.map(n => topics[n]) };
      h.jobs.set(spec.id,request); h.briefErrors.delete(spec.id);
      h.paint();
      void run(h,spec,request,selected,!!id || mode === 'more');
    });
}

async function run(h,spec,request,groups,append) {
  const key = spec.id;
  try {
    const advice = await h.rpc('brief', request);
    if (h.jobs.get(key) !== request) return;
    const current = h.dayFor(spec);
    if (dayKey(Date.now()) !== request.day) throw new Error('已跨天，请重新整理。');
    const entries = new Map();
    for (const a of advice) {
      const g = groups[a.topic - 1], item = g?.items[a.source - 1];
      if (!item || !current.all.some(t => t.stamp === g.stamp)) continue;
      entries.set(g.stamp, { ...a, source:item.id });
    }
    if (!entries.size) throw new Error('没有与当前资料匹配的建议。');
    const n = entries.size;
    if (append) for (const t of current.all) {
      if (t.suggestion && !entries.has(t.stamp)) entries.set(t.stamp,t.suggestion);
    }
    h.insights.set(key,{ day:request.day, entries, goal:request.goal });
    if (h.spec === spec && h.panel === 'today' && !h.demo) {
      h.notice('已整理 ' + n + ' 件事 · 可展开依据核对');
      h.onlyRisk = false; h.expanded = '';
      h.page.querySelector('.db-scroll')?.scrollTo(0,0);
    }
  } catch (e) {
    if (h.jobs.get(key) === request) h.briefErrors.set(key,String(e));
  } finally {
    if (h.jobs.get(key) === request) h.jobs.delete(key);
    if (h.spec?.id === key && h.panel === 'today' && !h.demo) h.paint();
    h.host.render();
  }
}

export async function cancelBrief(h) {
  const job = h.arranging;
  if (!job) return;
  const key = h.spec.id;
  await h.rpc('cancelBrief',{job:job.job});
  if (h.jobs.get(key) === job) h.jobs.delete(key);
  h.briefErrors.delete(key);
  h.paint(); h.notice('已停止整理，保留当前安排。');
}
