import { tr, localize } from '../i18n.js';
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

let angles;
localize(() => {
  angles = {
    release:[tr('Prioritize launch risks'),tr('Find critical issues to resolve before rollout and prepare verification criteria.')],
    quick:[tr('I only have 15 minutes'),tr('Start with communication that unblocks work immediately and draft a reply.')],
    local:[tr('Local order only'),tr('Hide AI suggestions. Sort by deadline, risk and session status.')],
  };
});

function sample(h) {
  const { sample } = h;
  const canSwitch = sample.modes.release?.size && [...sample.modes.release.values()].some(s => s.order === 'first');
  const modes = Object.entries(angles).filter(([k]) => k !== 'quick' || canSwitch);
  const next = sample.mode === 'release' ? canSwitch ? 'quick' : 'local' : 'release';
  h.ask(tr('Plan Today differently'),
    `<p class="vc-text">${tr('The same material can suggest different next steps. Try a different priority.')}</p>
      ${modes.map(([k,[label,note]]) => `<label class="vc-check db-choice">
      <input name="angle" type="radio" value="${k}"${k === next ? ' checked' : ''}><span><strong>${label}</strong><span>${note}</span></span></label>`).join('')}
      <p class="vc-sub">${tr('This demo uses prepared suggestions without calling a model. In your own workspace, enter your priorities for today.')}</p>`,
    tr('View sample plan'),v => {
      sample.mode = v.get('angle'); sample.insights = sample.modes[sample.mode];
      h.resetDay(); h.paint(); h.host.render();
    });
}

function scope(group,n) {
  const first = group.items[0];
  const materials = group.items.map(i => {
    const context = [i.code,i.stage,i.due,i.zone || i.timeZone,i.allDay ? tr('All day') : '', i.received && `${tr('Received')} ` + i.received,
      i.priority && `${tr('Priority')} ` + i.priority].filter(Boolean).join(' · ');
    return `<div class="db-original"><div class="vc-row">${provider(i.source)}${esc(context)}</div>
        <strong>${esc(i.title)}</strong><div class="vc-copyable">${esc(i.excerpt)}</div></div>`;
  }).join('');
  return `<div class="db-scope"><label class="vc-check">
    <input name="include" value="${n}" type="checkbox" checked aria-label="${tr('Includes {0}', esc(first.title))}">
    ${provider(first.source,false)}<span>${esc(first.title)}</span></label>
    ${block(`${tr('Verify')} ` + group.items.length + ` ${tr('summaries')}`,materials)}</div>`;
}

let prompts;
localize(() => {
  prompts = [tr('I have 15 minutes. Prioritize communication that immediately unblocks work and draft a reply.'),tr('Prioritize people waiting for my reply.'),tr('Find work I can assign to an agent now.')];
});

export async function organize(h,mode,id) {
  if (h.demo) return sample(h);
  if (h.organizing) return h.notice(tr('Codex is organizing. Stop at any time.'));
  const { day, spec } = h, { groups, topics, count } = packet(day,mode,id);
  if (!groups.length) return h.notice(tr('Nothing to organize. Deferred items won’t be sent.'));
  const preview = await h.rpc('briefPreview', { topics });
  if (h.spec !== spec || h.panel !== 'today' || h.demo) return;
  const goal = h.insights.get(spec.id)?.goal ?? spec.opts.briefPrompt ?? '';
  h.ask(tr('Plan Today with Codex'),
    `<label>${tr('What should come first today?')}<textarea name="goal" maxlength="400" rows="2"
      placeholder="${tr('Describe your available time, priorities or risks.')}">${esc(goal)}</textarea></label>
      <div class="vc-actions db-quick">${[tr('Just 15 minutes'),tr('Waiting on me'),tr('Ready to delegate')].map((label,i) =>
        `<button type="button" data-fill="${prompts[i]}">${label}</button>`).join('')}</div>
      <div class="db-send-info">${icon('spark',17)}
        <p>${tr('The local Codex CLI sends selected summaries and instructions to a model and may use credits. It uses the default login and skips custom configuration. Output is limited to suggestions and drafts.')}</p></div>
      <h3>${tr('Selected material')} <small>${tr('{0} items · {1} summaries', groups.length, count)}</small></h3>
      ${preview.map(scope).join('')}
      <p class="vc-sub">${tr('Up to 12 items, the first 3 summaries per item and 24 summaries total. Excludes terminal content and project paths. Suggestions expire at day’s end or when you quit.')}</p>`,
    tr('Allow and organize'), values => {
      const picks = values.getAll('include').map(Number);
      if (!picks.length) throw new Error(tr('Select at least one item.'));
      const selected = picks.map(n => groups[n]), current = h.dayFor(spec);
      if (dayKey(Date.now()) !== day.day || selected.some(g =>
        !current.all.some(t => t.stamp === g.stamp && !t.until && !t.busy))) throw new Error(tr('Pending items changed. Check the selected material again.'));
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
    if (dayKey(Date.now()) !== request.day) throw new Error(tr('A new day has started. Organize again.'));
    const entries = new Map();
    for (const a of advice) {
      const g = groups[a.topic - 1], item = g?.items[a.source - 1];
      if (!item || !current.all.some(t => t.stamp === g.stamp)) continue;
      entries.set(g.stamp, { ...a, source:item.id });
    }
    if (!entries.size) throw new Error(tr('No suggestions match the current material.'));
    const n = entries.size;
    if (append) for (const t of current.all) {
      if (t.suggestion && !entries.has(t.stamp)) entries.set(t.stamp,t.suggestion);
    }
    h.insights.set(key,{ day:request.day, entries, goal:request.goal });
    if (h.spec === spec && h.panel === 'today' && !h.demo) {
      h.notice(`${tr('Organized')} ` + n + ` ${tr('items · Expand to check the evidence')}`);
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
  h.paint(); h.notice(tr('Planning stopped. Kept the current plan.'));
}
