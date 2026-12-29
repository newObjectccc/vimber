import { tr } from '../i18n.js';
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
  if (!t) throw new Error(tr('Material changed. Choose again.'));
  const {state,spec,day} = h;
  const before = state.pluginDay;
  state.pluginDay = chooseDay({state,spec,day:day.day,now:day.now},t,choice);
  try { if (!h.demo) await h.host.flush(); }
  catch (e) { state.pluginDay = before; throw e; }
  h.expanded = ''; h.onlyRisk = false; h.paint(); h.host.render();
  if (choice === 'later') {
    const when = state.pluginDay[spec.id].marks[t.id].until;
    h.notice(`${tr('Move to')} ` + clock(when) + ` ${tr('for later · Restore from Later')}`);
  }
}

export async function pinManual(h,id) {
  const topic = h.day.all.find(t => t.items.some(i => i.id === id));
  if (!topic) { h.notice(tr('Added to the related workflow.')); return; }
  await mark(h,topic,'pin');
  h.notice(tr('Added to Today'));
}

function prepare(h,t) {
  if (!t) throw new Error(tr('Material changed. Choose again.'));
  h.resetFilter();
  h.selected = t.id;
  const row = h.selectedRow();
  if (!row || row.kind !== 'pending' || row.item.version !== t.item.version) throw new Error(tr('Source updated. Review it first.'));
  h.loadForm(row);
  const f = h.form;
  // Never replace a chosen destination or a user's edited instructions.
  if (!f.prepared && !f.picked && !f.auto && !f.related.length && f.target === 'new') {
    if (t.items.length <= 6) f.related = t.items.slice(1).map(ref);
    else h.notice(tr('More than five items are linked. Choose them manually under Related material.'),true);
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
  h.ask(h.demo ? tr('Demo · Draft reply') : tr('Prepare reply'), evidence(t.items,h.demo ? h.sample.now : Date.now(),h.demo,t.suggestion) +
    `<label>${draft ? tr('Reply draft · Editable') : tr('Write your reply')}<textarea name="reply" rows="4" required maxlength="4000" placeholder="${tr('When ready, copy your reply and send it in the original app.')}">${esc(draft)}</textarea></label>
     <p class="vc-text">${tr('Only text is copied. Send it in the original app.{0}', grouped ? tr('The related development task still needs separate attention.') : tr('After sending, click “I replied”.'))}</p>`, tr('Copy response'), async values => {
    const text = values.get('reply').trim();
    if (!text) throw new Error(tr('Write a reply first.'));
    try { await navigator.clipboard.writeText(text); }
    catch {
      h.dialog.querySelector('textarea').select(); throw new Error(tr('Draft selected. Press ⌘C to copy.'));
    }
    h.copiedReply = t.stamp;
    h.paint();
    const inline = h.page.querySelector('.db-copied');
    if (inline) inline.scrollIntoView({block:'nearest'});
    else h.notice(tr('Copied. Return to the original app to send.'));
  });
  // Keep an unsent edit across Escape or a visit to the original app, in
  // memory only. Never treat a clipboard operation as a sent message.
  h.dialog.querySelector('textarea').addEventListener('input', e => h.replyDrafts.set(key,e.target.value));
}

export function responseAction(h,op,id) {
  if (op === 'response-undo') return setAnswered(h,h.undoResponse,false);
  const m = h.panel === 'flow' ? reminders(h.run,h.state).find(r => r.id === id) : h.day.responses.find(r => r.id === id);
  if (!m) throw new Error(tr('This item changed. Read the latest version first.'));
  if (op === 'response-flow') return h.showRun(m.run.id);
  if (op === 'response-done' || op === 'response-restore') return setAnswered(h,m,op === 'response-done');
  if (m.intent === 'decision') {
    return h.ask(tr('Decide in the original app'), evidence([m.item],h.demo ? h.sample.now : Date.now(),h.demo) +
      `<p class="vc-text">${tr('Vimber won’t approve this for you. Dismiss the reminder here after you handle it.')}</p>`,
      tr('Handled'),() => setAnswered(h,m,true));
  }
  const draft = h.demo && m.item.id === 'sample-2' ?
    (m.run.phase === 'accepted' ? tr('The duplicate refund fix was accepted. Check rollout data for new duplicates before expanding the rollout.') :
    tr('Two duplicate refunds were found. Pause the rollout until investigation and verification are complete.')) : '';
  return reply(h,{items:[m.item],stamp:responseKey(m.item),reply:true,suggestion:{draft}});
}

function readSignal(h,s) {
  if (!s) throw new Error(tr('Session status changed. Choose again.'));
  if (s.run) { h.showRun(s.run.id); return; }
  if (h.demo) {
    h.ask(`${tr('Sample session ·')} ` + s.agent,
      `<h3>${esc(s.title)}</h3><p class="vc-note">${esc(question(s.card) || tr('Session busy. Wait for this turn to finish.'))}</p>
      <p class="vc-text">${tr('In your workspace, this opens a read-only session. Press i to reattach or q to return to Today.')}</p>`,
      s.waiting ? tr('Simulate a reply') : '',() => { s.card.status = 'working'; h.paint(); h.host.render(); });
    return;
  }
  const card = h.host.byId(s.id);
  if (!card) throw new Error(tr('Session archived. Restore it from sidebar history.'));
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
    case 'signal-material': return h.ask(tr('Related items'),evidence(s.linked?.items || s.related,d.now,h.demo));
    case 'evidence': h.expanded = h.expanded === id ? '' : id; break;
    case 'prepare': return prepare(h,t);
    case 'decide':
      return h.ask(tr('Your decision needed'), evidence(t.items,d.now,h.demo,t.suggestion) +
        (t.suggestion?.draft ? `<p class="vc-note">${tr('Review suggestion · {0}', esc(t.suggestion.draft))}</p>` : '') +
        `<p class="vc-text">${tr('Handle this in the original app. Vimber won’t confirm or approve it for you.')}</p>`);
    case 'reply': return reply(h,t);
    case 'more': h.showMore = true; break;
    case 'rest': h.showRest = !(h.showRest ?? !d.queue.length); break;
    case 'rest-more': h.restLimit += 16; break;
    case 'pin': case 'later': case 'unmark': return mark(h,t,op === 'unmark' ? t.until ? 'pin' : null : op);
    case 'handled': {
      if (!t) return;
      const sources = handledInputs(t), items = sources.map(ref);
      const list = sources.map(i => `<p class="vc-copyable">${esc(sourceName(i.source))} · ${esc(i.title)}</p>`).join('');
      return h.ask(t.reply ? tr('Already replied in the original app?') : tr('Mark as handled locally?'),`<p class="vc-text">${tr('Archive these {0} items locally. {1}Restore them from All material. External apps are unchanged.', items.length, items.length < t.items.length ? tr('Other items will be kept. ') : '')}</p>${list}`,
        tr('Confirm handled'),async () => {
          if (h.demo) {
            h.data.items = h.data.items.filter(i => !items.some(r => r.id === i.id));
            h.data.hidden.push(...sources);
            h.expanded = ''; h.paint(); h.host.render();
            h.notice(tr('Handled in the demo. Reset the demo to try again.')); return;
          }
          if (!h.dayFor(h.spec).all.some(a => a.stamp === t.stamp && !a.busy)) throw new Error(tr('The material or session changed. Check again.'));
          await h.rpc('archiveBrief',{items}); h.expanded = ''; await h.refresh();
          h.notice(tr('Archived locally. Restore it from All material.'));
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
