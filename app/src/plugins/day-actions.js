import { esc } from '../ansi.js';
import { chooseDay } from './brief.js';
import { ref, sourceName } from './inbox.js';
import { clock } from './deadlines.js';
import { evidence, question } from './day-view.js';
import { organize, cancelBrief } from './organize.js';

export { daily, handoff } from './day-view.js';

const cursors = h => [...h.page.querySelectorAll('[data-cursor]')];

export function setCursor(h, move = 0) {
  const nodes = cursors(h);
  let n = nodes.findIndex(x => x.dataset.cursor === h.cursor);
  if (n < 0) n = 0;
  const el = nodes[Math.max(0, Math.min(nodes.length - 1, n + move))];
  h.cursor = el?.dataset.cursor || '';
  for (const node of nodes) node.classList.toggle('db-selected', h.keyboardDay && node === el);
  if (move) el?.scrollIntoView({block:'nearest'});
}

export function dayKeydown(h,e) {
  const k = e.key;
  if (k === 'Enter' && e.target.tagName === 'BUTTON') return;
  const t = h.day.all.find(t => t.id === h.cursor);
  const step = ['j','ArrowDown'].includes(k) ? 1 : ['k','ArrowUp'].includes(k) ? -1 : 0;
  const action = { '/':'search', a:'add', g:'arrange', l:t ? 'evidence' : 'signal',
    s:t && !t.until ? 'later' : '', Enter:t ? (t.until ? 'unmark' : t.reply ? 'reply' : t.personal ? 'decide' : 'prepare') : 'signal' }[k];
  if (step) {
    e.preventDefault(); document.activeElement?.blur();
    h.keyboardDay = true; setCursor(h,step); return;
  }
  if (action && (h.cursor || ['a','g','/'].includes(k))) {
    e.preventDefault(); h.act(action,{id:h.cursor});
  }
}

async function mark(h,t,choice) {
  if (!t) throw new Error('资料已变化，请重新选择。');
  const {state,spec,day} = h;
  const before = state.pluginDay;
  state.pluginDay = chooseDay({state,spec,day:day.day,now:day.now},t,choice);
  try { if (!h.demo) await h.host.flush(); }
  catch (e) { state.pluginDay = before; throw e; }
  h.expanded = ''; h.onlyRisk = false; h.paint(); h.host.render();
  if (choice === 'later') {
    const when = state.pluginDay[spec.id].marks[t.id].until;
    h.notice('移到 ' + clock(when) + ' 再看 · 可在「稍后再看」中恢复');
  }
}

export async function pinManual(h,id) {
  const topic = h.day.all.find(t => t.items.some(i => i.id === id));
  if (!topic) { h.notice('已加入相关流程的资料。'); return; }
  await mark(h,topic,'pin');
  h.notice('已加入今天 · 可在依据中调整');
}

function prepare(h,t) {
  if (!t) throw new Error('资料已变化，请重新选择。');
  h.resetFilter();
  h.selected = t.id;
  const row = h.selectedRow();
  if (!row || row.kind !== 'pending' || row.item.version !== t.item.version) throw new Error('原文已经更新，请先核对。');
  h.loadForm(row);
  const f = h.form;
  // Never replace a chosen destination or a user's edited instructions.
  if (!f.prepared && !f.picked && !f.auto && !f.related.length && f.target === 'new') {
    if (t.items.length <= 6) f.related = t.items.slice(1).map(ref);
    else h.notice('关联资料超过 5 条，请在「关联资料」里手动选择。',true);
    if (t.match && f.workspace === t.match.ws) Object.assign(f, { target:'existing', card:t.match.id });
  }
  f.suggestion = !t.reply && !t.personal && t.suggestion?.draft;
  f.prepared = true;
  h.panel = 'handoff'; h.paint({top:true}); h.host.render();
}

function reply(h,t) {
  const draft = t.reply && t.suggestion?.draft || '';
  h.ask('准备回复', evidence(t.items,h.day.now,h.demo,t.suggestion) +
    `<label>${draft ? '建议草稿 · 请先核对' : '写一段回复'}<textarea name="reply" rows="5" required maxlength="4000" placeholder="也可以回到今天，用 Codex 整理并起草回复。">${esc(draft)}</textarea></label>
     <p class="vc-text">这里只准备文字。复制后回到原应用确认并发送。</p>`, '复制草稿', async values => {
    const text = values.get('reply').trim();
    if (!text) throw new Error('草稿为空');
    try { await navigator.clipboard.writeText(text); }
    catch {
      h.dialog.querySelector('textarea').select(); throw new Error('已选中草稿，请按 ⌘C 复制。');
    }
    h.notice('已复制，没有向外发送。');
  });
}

function readSignal(h,s) {
  if (!s) throw new Error('会话状态已经变化，请重新选择。');
  if (s.run) { h.showRun(s.run.id); return; }
  if (h.demo) {
    h.ask('示例会话 · ' + s.agent,
      `<h3>${esc(s.title)}</h3><p class="vc-note">${esc(question(s.card) || '会话正在处理，请等待本轮结束。')}</p>
      <p class="vc-text">在你的工作中，这里会打开只读会话。按 i 接回终端，按 q 回到今天。</p>`,
      s.waiting ? '模拟已回应' : '',() => { s.card.status = 'working'; h.paint(); h.host.render(); });
    return;
  }
  const card = h.host.byId(s.id);
  if (!card) throw new Error('会话已收起，请从侧栏历史恢复。');
  h.dayScroll = h.page.querySelector('.db-scroll').scrollTop;
  h.exit(); h.host.read(card);
}

export async function dayAction(h,op,id) {
  const d = h.day, t = d.all.find(t => t.id === id), s = [...d.checks,...d.waiting,...d.running].find(s => s.id === id);
  if (id) h.cursor = id;
  switch (op) {
    case 'library': h.resetFilter(); h.panel = 'inbox'; break;
    case 'risks': h.onlyRisk = !h.onlyRisk; h.expanded = ''; break;
    case 'jump-later': case 'jump-wait': case 'jump-check':
      h.onlyRisk = false; h.paint();
      h.cursor = (op === 'jump-wait' ? d.waiting : op === 'jump-check' ? d.checks : d.later)[0]?.id;
      cursors(h).find(el=>el.dataset.cursor === h.cursor)?.scrollIntoView({block:'center'});
      h.keyboardDay = true; setCursor(h); return;
    case 'signal': return readSignal(h,s);
    case 'signal-material': return h.ask('相关资料',evidence(s.linked?.items || s.related,d.now,h.demo));
    case 'evidence': h.expanded = h.expanded === id ? '' : id; break;
    case 'prepare': return prepare(h,t);
    case 'decide':
      return h.ask('需要你决定', evidence(t.items,d.now,h.demo,t.suggestion) +
        (t.suggestion?.draft ? `<p class="vc-note">核对建议 · ${esc(t.suggestion.draft)}</p>` : '') +
        '<p class="vc-text">请在原应用中处理。这里不会代你确认或审批。</p>');
    case 'reply': return reply(h,t);
    case 'more': h.showMore = true; break;
    case 'rest': h.showRest = !(h.showRest ?? !d.today.length); break;
    case 'rest-more': h.restLimit += 16; break;
    case 'pin': case 'later': case 'unmark': return mark(h,t,op === 'unmark' ? t.until ? 'pin' : null : op);
    case 'handled': {
      if (h.demo || !t) return;
      const items = t.items.map(ref);
      const list = t.items.map(i => `<p class="vc-copyable">${esc(sourceName(i.source))} · ${esc(i.title)}</p>`).join('');
      return h.ask('在本地标记为已处理？',`<p class="vc-text">将以下 ${items.length} 条资料一起归档，所有本地视图都会同步。可以在「全部资料」的归档中逐条恢复。来源状态不变。</p>${list}`,
        '确认已处理',async () => {
          if (!h.dayFor(h.spec).all.some(a => a.stamp === t.stamp && !a.busy)) throw new Error('资料或会话有变化，请重新核对。');
          await h.rpc('archiveBrief',{items}); h.expanded = ''; await h.refresh();
          h.notice('已在本地归档，可从「全部资料」恢复。');
        });
    }
    case 'arrange': return organize(h);
    case 'one': return organize(h,null,id);
    case 'next-batch': return organize(h,'more');
    case 'local':
      if (h.demo) { h.sample.mode = 'local'; h.sample.insights = new Map(); }
      else { h.insights.delete(h.spec.id); h.briefErrors.delete(h.spec.id); }
      break;
    case 'stop-brief': return cancelBrief(h);
    default: return;
  }
  h.paint(); h.host.render();
  if (op === 'evidence' && h.expanded) {
    const el = h.page.querySelector('.db-evidence');
    if (el) el.scrollIntoView({block: el.clientHeight > h.page.querySelector('.db-scroll').clientHeight ? 'start' : 'nearest'});
  }
}
