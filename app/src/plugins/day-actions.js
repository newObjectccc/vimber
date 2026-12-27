import { esc } from '../ansi.js';
import { previewProposal } from './handoff.js';
import { chooseDay } from './brief.js';
import { personalRequest, reminders, responseKey, setAnswered } from './follow-up.js';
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
  const followUp = h.day.responses.some(r => r.id === h.cursor);
  const step = ['j','ArrowDown'].includes(k) ? 1 : ['k','ArrowUp'].includes(k) ? -1 : 0;
  const action = { '/':'search', a:'add', g:'arrange', l:t ? 'evidence' : followUp ? 'response' : 'signal',
    s:t && !t.until ? 'later' : '', Enter:t ? (t.until ? 'unmark' : t.reply ? 'reply' : t.personal ? 'decide' : 'prepare') : followUp ? 'response' : 'signal' }[k];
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
  h.notice('已加入今天');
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
  f.adjusting = f.workspace ? (f.target === 'existing' ? !f.card : !f.agent) : h.state.workspaces.length > 0;
  h.proposal = null;
  h.panel = 'handoff'; h.paint({top:true}); h.host.render();
  if (f.workspace) return previewProposal(h);
}

// A reply in a grouped recommendation does not finish the implementation.
export function handledInputs(t) {
  if (t.items.length < 2 || (!t.reply && !t.personal)) return t.items;
  const intent = t.reply ? 'reply' : 'decision';
  const matches = t.items.filter(i => personalRequest(i) === intent);
  if (matches.length) return [matches.find(i => i.id === t.suggestion?.source) || matches[0]];
  return [t.items.find(i => i.id === t.suggestion?.source) || t.item];
}

function reply(h,t) {
  const key = [h.spec.id,h.demo,t.stamp].join('/');
  const draft = h.replyDrafts.get(key) ?? (t.reply && t.suggestion?.draft || '');
  const grouped = t.items.length > 1 && !t.reply;
  h.ask(h.demo ? '示例 · 准备回复' : '准备回复', evidence(t.items,h.demo ? h.sample.now : Date.now(),h.demo,t.suggestion) +
    `<label>${draft ? '回复草稿 · 可以改' : '写下你的回复'}<textarea name="reply" rows="4" required maxlength="4000" placeholder="写好后，复制到原应用发送。">${esc(draft)}</textarea></label>
     <p class="vc-text">只复制文字。请在原应用发送。${grouped ? '相关开发任务仍需单独处理。' : '发完再点「我已回复」。'}</p>`, '复制回复', async values => {
    const text = values.get('reply').trim();
    if (!text) throw new Error('请先写下要回复的内容。');
    try { await navigator.clipboard.writeText(text); }
    catch {
      h.dialog.querySelector('textarea').select(); throw new Error('已选中草稿，请按 ⌘C 复制。');
    }
    h.copiedReply = t.stamp;
    h.paint();
    const inline = h.page.querySelector('.db-copied');
    if (inline) inline.scrollIntoView({block:'nearest'});
    else h.notice('已复制，请回到原应用发送。');
  });
  // Keep an unsent edit across Escape or a visit to the original app, in
  // memory only. Never treat a clipboard operation as a sent message.
  h.dialog.querySelector('textarea').addEventListener('input', e => h.replyDrafts.set(key,e.target.value));
}

export function responseAction(h,op,id) {
  if (op === 'response-undo') return setAnswered(h,h.undoResponse,false);
  const m = h.panel === 'flow' ? reminders(h.run,h.state).find(r => r.id === id) : h.day.responses.find(r => r.id === id);
  if (!m) throw new Error('这件事有变化，请先看最新内容。');
  if (op === 'response-flow') return h.showRun(m.run.id);
  if (op === 'response-done' || op === 'response-restore') return setAnswered(h,m,op === 'response-done');
  if (m.intent === 'decision') {
    return h.ask('请在原应用做决定', evidence([m.item],h.demo ? h.sample.now : Date.now(),h.demo) +
      '<p class="vc-text">这里不会替你审批。处理完后，可以在这里关掉提醒。</p>',
      '我已处理',() => setAnswered(h,m,true));
  }
  const draft = h.demo && m.item.id === 'sample-2' ?
    (m.run.phase === 'accepted' ? '重复退款的修改已经验收。建议先核对灰度数据，确认没有新增重复退款后再决定是否放量。' :
    '已发现两笔重复退款。建议暂缓放量，等排查和验证完成后再确认。') : '';
  return reply(h,{items:[m.item],stamp:responseKey(m.item),reply:true,suggestion:{draft}});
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
  if (op.startsWith('response')) return responseAction(h,op,id);
  switch (op) {
    case 'library': h.resetFilter(); h.panel = 'inbox'; break;
    case 'risks': h.onlyRisk = !h.onlyRisk; h.expanded = ''; break;
    case 'jump-later':
      h.onlyRisk = false; h.paint();
      h.cursor = d.later[0]?.id;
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
    case 'rest': h.showRest = !(h.showRest ?? !d.queue.length); break;
    case 'rest-more': h.restLimit += 16; break;
    case 'pin': case 'later': case 'unmark': return mark(h,t,op === 'unmark' ? t.until ? 'pin' : null : op);
    case 'handled': {
      if (!t) return;
      const sources = handledInputs(t), items = sources.map(ref);
      const list = sources.map(i => `<p class="vc-copyable">${esc(sourceName(i.source))} · ${esc(i.title)}</p>`).join('');
      return h.ask(t.reply ? '已在原应用回复？' : '在本地标记为已处理？',`<p class="vc-text">只在本机归档以下 ${items.length} 条资料。${items.length < t.items.length ? '其余资料会保留。' : ''}可以在「全部资料」中恢复。不会改变外部应用。</p>${list}`,
        '确认已处理',async () => {
          if (h.demo) {
            h.data.items = h.data.items.filter(i => !items.some(r => r.id === i.id));
            h.data.hidden.push(...sources);
            h.expanded = ''; h.paint(); h.host.render();
            h.notice('示例中已处理，重置示例可以重新体验。'); return;
          }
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
