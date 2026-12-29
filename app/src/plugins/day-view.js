import { tr, language } from '../i18n.js';
import { esc, plain } from '../ansi.js';
import { keyHint } from '../bindings/runtime.js';
import { cardTitles } from '../canvas.js';
import { agentName } from '../canvas-dom.js';
import { icon, button, small, provider, disable } from './ui.js';
import { reviewing, progress, sourceName } from './inbox.js';
import { clock, deadline } from './deadlines.js';
import { responseKey } from './follow-up.js';
import { dueText, revisit, attentionOrder } from './brief.js';

const idOf = t => `data-id="${esc(t.id)}"`;
const opt = (op, t, label, glyph, cls = 'quiet tight') => button(op, label, glyph, cls, idOf(t));
const short = (s, n) => s.length > n ? s.slice(0,n).trimEnd() + '…' : s;
const name = s => (s || 'Agent').replace(/^./, c => c.toUpperCase());
const badge = (text, kind = '') => `<span class="db-label ${kind}">${esc(text)}</span>`;
const delivery = t => t.match ? `${tr('Ask')} ` + name(t.match.agent) + ` ${tr('Continue')}` : tr('Assign to agent');
const title = t => t.suggestion?.action || t.item.title;
function snooze(t, now, compact) {
  const at = revisit(t,now);
  if (at <= now || t.until) return '';
  return opt('later',t,clock(at) + ` ${tr('Review again')}`,'clock',compact ? 'quiet tight' : 'quiet');
}

function source(i) {
  const suffix = i.source === 'outlook.flagged' && i.received && Number.isFinite(Date.parse(i.received))
    ? clock(Date.parse(i.received)) : i.source === 'linear.mine' ? i.code : '';
  return `<span class="db-source">${provider(i.source, !suffix)}${esc(suffix)}</span>`;
}

function health(h, day) {
  const configured = h.spec.opts.sources, feeds = h.feeds;
  const active = configured.filter(s => h.demo || feeds.some(f => f.source === s && f.connected));
  const bad = h.demo ? [] : configured.filter(s => h.syncErrors.has(s) || feeds.some(f => f.source === s && !f.connected));
  const oldest = Math.min(...feeds.map(f => f.at));
  const min = Math.max(0, Math.floor((day.now - oldest) / 60000));
  const old = !h.demo && feeds.length && min > 30;
  const partial = !h.demo && feeds.some(f => f.more);
  const alert = bad.length ? bad.map(sourceName).join(tr(',')) + ` ${tr('Unsynced. Results may be incomplete.')}` :
    partial ? tr('Some content hasn’t synced') : old ? tr('Viewing an older cache') : '';
  const coverage = active.length < configured.length ? active.length + '/' + configured.length + ` ${tr('Sources ·')} ` : '';
  const status = h.demo ? tr('Sample data') : h.syncing ? tr('Syncing…') : !active.length ? tr('Connect source') :
    alert ? tr('Check sources') : coverage + (min ? min + ` ${tr('min ago')}` : tr('Just synced'));
  const summary = active.map(sourceName).join(tr(','));
  const buttonText = `<button class="db-feeds" data-op="sources" title="${esc(summary || tr('Connect work sources'))}">
    ${active.slice(0,4).map(s => provider(s, false)).join('') || icon('layers')}<span>${esc(status)}</span></button>`;
  const warning = alert ? `<div class="db-warn">${icon('alert')}${esc(alert)}${button('sources', tr('View'), 'right','quiet tight')}</div>` : '';
  return { buttonText, warning };
}

function toolbar(h) {
  return `<header class="vc-head db-head">
    <h1>${icon(h.spec.view.icon,20)}<span class="vc-trunc">${esc(h.spec.view.title)}</span></h1>
    ${button('library',tr('All material'),'layers','quiet') + small('search',tr('Search everything · /'),'search')}
    <span class="vc-spacer"></span>
    ${h.demo ? button('live',tr('Back to my work'),'back','db-demo-switch') + small('reset-demo',tr('Reset demo'),'sync') :
    (h.canDemo && (h.feeds.length || h.day.all.length || h.day.count || h.day.running.length) ? button('sandbox',tr('View demo'),'play','quiet') : '') + (h.feeds.length ? small('sync',tr('Sync sources'),'sync', disable(h.syncing)) : '')}
    ${button('add',tr('Add an item'),'plus','quiet db-add',`title="${tr('Paste an item · a')}"`) + small('manager',tr('Plugin manager'),'plugin') + small('close',tr('Back to canvas · Esc'),'x')}
  </header>`;
}

function summary(h, day) {
  const pieces = [];
  if (day.count) pieces.push(`<span class="db-total"><b>${day.count}</b> ${tr('need attention')}</span>`);
  if (day.risks.length) pieces.push(`<button class="db-risk-link" data-op="risks" aria-pressed="${!!h.onlyRisk}">${tr('{0} {1} at risk', icon('alert',14), day.risks.length)}</button>`);
  if (day.later.length) pieces.push(`<button class="db-jump" data-op="jump-later">${tr('{0} for later', day.later.length)}</button>`);
  return pieces.length ? `<div class="db-overview">${pieces.join('<span>·</span>')}</div>` : '';
}

export function evidence(items, now, demo, suggestion) {
  return items.map(i => {
    const date = deadline(i, now);
    const cited = suggestion?.source === i.id;
    const label = [i.code !== sourceName(i.source) ? i.code : '', i.stage, i.priority === 1 ? tr('Urgent') : '',
      date ? (date.unknown ? [i.due,i.dueZone].filter(Boolean).join(' ') + ` ${tr('· Verify time zone')}` : date.label) : tr('No deadline')].filter(Boolean);
    return `<section class="db-original">
      <div class="vc-row">${provider(i.source)}<span>${esc(label.join(' · '))}</span><span class="vc-spacer"></span>
        ${i.url && !demo ? button('original',tr('Open original'),'external','quiet tight',idOf(i)+' data-version="'+esc(i.version)+'"') : ''}</div>
      <strong>${esc(i.title)}</strong>
      ${cited ? `<blockquote>${icon('spark',13)} “${esc(suggestion.quote)}”</blockquote>` : ''}
      ${i.body ? `<div class="vc-copyable">${esc(i.body)}</div>` : ''}
      ${i.source === 'outlook.flagged' ? `<small>${tr('Email preview · Attachments excluded')}</small>` : ''}</section>`;
  }).join('');
}

function context(h, t, compact = false) {
  if (h.expanded !== t.id) return '';
  const canPin = !t.due && !t.risk;
  const explanation = t.match ? `<p>${tr('{0} {1} · {2} · Same ID. Check before resuming.', icon('terminal',14), agentName(t.match), esc(cardTitles(h.state.cards)(t.match)))}</p>` : '';
  return `<div class="db-evidence">
    ${compact && t.suggestion ? `<p>${icon('spark',14)} ${esc(t.suggestion.why)}</p>` : ''}
    ${t.items.length > 1 ? `<p>${tr('{0} {1} · Earliest known deadline first', icon('link',14), t.key ? `${tr('Mentioned together')} ` + esc(t.key) : tr('Same email thread'))}</p>` : ''}
    ${explanation}${evidence(t.items, h.day.now, h.demo, t.suggestion)}
    <div class="vc-actions db-tools">
      ${t.reply || t.personal ? opt('prepare',t,tr('Assign to agent'),'terminal') : ''}
      ${!t.reply && !t.personal && t.items.some(i=>i.source==='outlook.flagged') ? opt('reply',t,tr('Draft a reply first'),'reply') : ''}
      ${t.personal ? opt('reply',t,tr('Write my own reply'),'reply') : ''}
      ${!h.demo && !t.until && !h.organizing ? opt('one',t,tr('Organize this item only'),'spark') : ''}
      ${canPin ? opt(t.pinned ? 'unmark' : 'pin',t,t.pinned ? tr('Remove from Today') : tr('Do today'),'pin') : ''}
      ${compact ? snooze(t,h.day.now,true) : ''}
      ${compact || !(t.reply || t.personal) ? opt('handled',t,t.reply ? tr('I replied') : tr('Handled'),'check') : ''}
      <span class="vc-spacer"></span>${opt('evidence',t,tr('Collapse'),'down')}
    </div></div>`;
}

function cta(t, large) {
  if (t.personal) return opt('decide',t,tr('Review and decide'),'eye',large ? 'primary arrow' : 'db-minor');
  const reply = t.reply;
  const text = reply ? (t.suggestion?.draft ? tr('See draft reply') : tr('Write reply')) : delivery(t);
  return opt(reply ? 'reply' : 'prepare',t,text,reply ? 'reply' : large ? 'right' : 'terminal',large ? 'primary arrow' : 'db-minor');
}

function label(t) {
  const due = dueText(t);
  const bits = [];
  if (t.risk && !t.date?.overdue) bits.push(badge(t.risk, 'warn'));
  bits.push(`<time>${icon('clock',14)}${esc(due)}${t.date && !t.date.unknown && !t.date.dayOnly && !t.date.overdue ? ` ${tr('before')}` : ''}</time>`);
  if (t.suggestion && !t.risk && !t.due && !t.pinned) bits.push(badge(tr('AI suggestion')));
  return bits.join('');
}

function explain(t) {
  if (t.suggestion) return t.suggestion.why;
  const related = t.items.length > 1 ? (t.items.length === 2 ? tr('1 more related item.') : tr('{0} more related items.', t.items.length - 1)) + ' ' : '';
  const origin = t.requested || t.date?.item || t.item;
  let body = (origin.body || '').trim();
  if (origin.source === 'manual' && body.split('\n',1)[0].trim() === origin.title) body = body.slice(origin.title.length).trim();
  if (body) return (origin.source === 'manual' ? '' : sourceName(origin.source) + ` ${tr('Original ·')} `) + short(body.replace(/\s+/g,' '),100);
  if (t.match) return related + `${tr('Found a matching')} ` + name(t.match.agent) + ` ${tr('session. Continue with the existing context.')}`;
  if (t.reply) return related + tr('Check the email first, then draft a reply.');
  if (t.personal) return related + tr('Open the original and decide whether to respond.');
  return related + (t.risk ? tr('Check the impact before deciding what to do.') : tr('Choose who should take this on. Work starts after confirmation.'));
}

function first(h, t) {
  const meta = t.suggestion ? (h.demo ? tr('AI demo') : tr('Codex suggestion')) : t.pinned ? '' : t.due ? tr('Source deadline') : tr('Worth a look');
  return `<article class="db-first db-selectable${t.risk ? ' db-at-risk' : ''}" data-cursor="${esc(t.id)}">
    <div class="db-meta"><b>${tr('Do first')}</b>${label(t)}<span class="vc-spacer"></span>
      ${meta ? `<small>${icon(t.suggestion ? 'spark' : 'bookmark',14)} ${esc(meta)}</small>` : ''}</div>
    <h2>${esc(title(t))}</h2>
    <p class="db-why">${esc(explain(t))}</p>
    <div class="db-origin">
      <button data-op="evidence" ${idOf(t)} aria-expanded="${h.expanded === t.id}">
        ${t.items.slice(0,3).map(source).join('<i>+</i>')}${t.items.length > 3 ? ' +' + (t.items.length - 3) : ''}
        <span>${h.expanded === t.id ? tr('Hide original') : tr('View original')}</span>${icon('down',14)}
      </button>
    </div>
    <div class="vc-actions">${t.until ? '' : cta(t,true)}
      ${t.reply || t.personal ? opt('handled',t,t.reply ? tr('I replied') : tr('Handled'),'check','quiet') : ''}
      ${snooze(t,h.day.now,false)}
      ${t.until ? opt('unmark',t,tr('Handle now'),'back','quiet') : ''}
    </div>${context(h,t)}</article>`;
}

function copied(h,t,stamp,op) {
  if (!stamp || h.copiedReply !== stamp) return '';
  return `<div class="db-copied vc-row vc-wrap" role="status">${tr('{0} Draft copied. Send it in the original app, then return to mark it done.\n    {1}', icon('check',14), opt(op,t,tr('I replied'),'check','outline tight'))}</div>`;
}

function row(h,t) {
  const category = t.reply ? tr('Needs your reply') : t.personal ? tr('Needs your decision') : t.match ? tr('Existing session') : '';
  const why = t.suggestion && !t.due && !t.risk && !t.pinned ? tr('AI suggestion') : t.pinned ? tr('My picks for today') : '';
  return `<article class="db-next db-selectable" data-cursor="${esc(t.id)}">
    <div class="vc-row"><button class="db-open" data-op="evidence" ${idOf(t)} aria-expanded="${h.expanded === t.id}">
      <time class="${t.risk ? 'alert' : ''}">${esc(dueText(t))}</time>
      <span class="db-line"><strong>${esc(title(t))}</strong>
        <span>${t.risk && !t.date?.overdue ? badge(t.risk,'warn') : ''}
          ${t.items.slice(0,2).map(i => provider(i.source)).join('')}${t.items.length > 2 ? '+' + (t.items.length - 2) : ''}
          ${esc(why || category)}${icon('down',13)}</span></span></button>
      ${t.until ? opt('unmark',t,tr('Handle now'),'back','db-minor') : cta(t,false)}</div>
    ${t.reply && h.expanded !== t.id ? copied(h,t,t.stamp,'handled') : ''}
    ${context(h,t,true)}</article>`;
}

// Keep the source title intact. When two canvas cards have the same name,
// show the same number here as in the reader and the handoff confirmation.
function signalTitle(s, titleOf) {
  if (!s.card) return s.title;
  const display = titleOf(s.card);
  if (display === s.card.title) return s.title;
  return s.title === s.card.title ? display : display + ' · ' + s.title;
}

function spotlight(h,s,titleOf) {
  const title = signalTitle(s,titleOf);
  const sample = s.state === 'waiting' && question(s.card);
  const where = h.state.workspaces.find(w => w.path === s.ws)?.name;
  const task = s.prompt || tr('Needs a response');
  const label = s.run ? s.prompt || tr('See progress') : s.state === 'verify' ? tr('Check send status') : tr('View session');
  const description = sample ? title : s.run?.message || (s.state === 'verify'
    ? tr('Check whether the terminal received the last input before retrying. Use :checked on the canvas to clear the flag.')
    : tr('Check the conversation. Press i to reattach or q to return to Today.'));
  return `<article data-cursor="${esc(s.id)}" class="db-first db-spot db-wait${s.risk ? ' db-at-risk' : ''}">
    <div class="db-meta"><b>${esc(task)}</b>${s.risk && s.risk !== task ? badge(s.risk,'warn') : ''}
      ${s.date ? `<time>${esc(s.date.label)}</time>` : ''}
      <span class="vc-spacer"></span>${icon('terminal',15)}${agentName(s)}${where ? `<span class="vc-trunc">· ${esc(where)}</span>` : ''}</div>
    <h2>${esc(sample || title)}</h2>
    <p class="db-why">${esc(description)}</p>
    <div class="vc-actions">${opt('signal',s,label,'right','primary arrow')}
      ${s.linked?.items?.length || s.related?.length ? opt('signal-material',s,tr('View related items'),'link') : ''}</div>
    </article>`;
}

function noFocus(h,d) {
  let top = tr('No firm deadlines today'), copy = tr('Choose an item below to work on today.'), actions = '';
  if (h.onlyRisk) { top = tr('Sessions need attention'); copy = tr('Review the related sessions and workflows.'); }
  else if (!h.demo && !h.feeds.length && !d.rest.length && !d.running.length) {
    top = tr('What would you like to do first today?');
    const names = h.spec.opts.sources.map(sourceName);
    const paste = keyHint('station.paste','⌘V');
    copy = `${tr('Use')} ` + paste + ` ${tr('to paste an email or request. Confirm to add it to Today.')}` + (names.length ? `${tr('You can also collect items from')} ` + names.join(tr(',')) + ` ${tr('as well.')}` : '');
    actions = button('paste-task',tr('Paste your first item'),'copy','primary arrow',`title="${tr('Paste text from the clipboard ·')} ` + esc(paste) + '"') + (names.length ? button('sources',tr('Connect source'),'layers','outline') : '')
      + (h.canDemo ? button('sandbox',tr('Try the demo'),'play','quiet') : '');
  } else if (!d.rest.length) {
    top = d.running.length ? tr('Let the agent continue') : tr('Nothing to do here yet');
    copy = d.running.length ? tr('Replies, disputed reviews and deliveries awaiting acceptance will appear here.') : tr('Review material or sync new work.');
    actions = h.demo ? button('reset-demo',tr('Reset demo'),'sync','outline') : h.feeds.length ?
      button('sync',tr('Sync again'),'sync','outline') : button('add',tr('Add an item'),'plus','outline');
  } else if (!h.organizing && !d.rest.some(t => t.suggestion)) {
    actions = button('arrange', tr('Pick priorities'), 'spark','outline') + button('library',tr('Choose manually'),'layers','quiet');
  }
  return `<div class="db-empty">${icon('sunrise',26)}<h2>${esc(top)}</h2><p>${esc(copy)}</p><div class="vc-actions">${actions}</div></div>`;
}

function heading(text, count, action='') {
  return `<div class="db-heading"><h3>${esc(text)}</h3><span>${count}</span><span class="vc-spacer"></span>${action}</div>`;
}

function response(h, entry, lead) {
  const { item, run, intent } = entry;
  const decision = intent === 'decision';
  const verb = decision ? tr('Review and decide') : tr('Prepare reply');
  const done = run.phase === 'accepted';
  const note = done ? tr('Changes accepted.') : `${tr('Progress ·')} ` + progress(run) + tr('.');
  const open = opt('response',entry,verb,decision ? 'eye' : 'reply',lead ? 'primary arrow' : 'db-minor');
  const status = opt('response-done',entry,decision ? tr('Handled') : tr('I replied'),'check','quiet');
  const ask = (item.body || '').split(/[。！？\n]/).find(line => /请|需要你|麻烦|please|could you/i.test(line));
  const attrs = `data-cursor="${esc(entry.id)}"`;
  if (!lead) return `<article class="db-next db-selectable" ${attrs}><div class="vc-row">
      <button class="db-open" data-op="response-flow" ${idOf(entry)}><time class="${entry.risk ? 'alert' : ''}">${esc(dueText(entry))}</time>
      <span class="db-line"><strong>${esc(item.title)}</strong><span>${provider(item.source)}${done ? tr('Accepted') : esc(progress(run))} · ${decision ? tr('Decision pending') : tr('Reply pending')}</span></span></button>
      ${open}</div>${decision ? '' : copied(h,entry,responseKey(item),'response-done')}</article>`;
  return `<article class="db-first db-selectable${entry.risk ? ' db-at-risk' : ''}" ${attrs}>
    <div class="db-meta"><b>${decision ? tr('Your decision needed') : tr('Needs your reply')}</b>${label(entry)}<span class="vc-spacer"></span>${provider(item.source)}</div>
    <h2>${esc(item.title)}</h2>
    <p class="db-why">${tr('{0}{1}.', esc(note), esc(ask ? short(ask.trim(),115) : decision ? tr('Complete your decision in the original app') : tr('Send your reply in the original app')))}</p>
    <div class="db-origin">${button('response-flow',done ? tr('See acceptance results') : tr('View progress'),'flow','quiet tight',idOf(entry))}</div>
    <div class="vc-actions">${open}${status}</div></article>`;
}

function work(h,d,titleOf) {
  const plan = h.onlyRisk ? d.risks.filter(t => !d.running.includes(t)).sort(attentionOrder) : d.queue;
  const [lead, ...others] = plan;
  const more = others.length > 4 && !h.showMore;
  const rest = !h.onlyRisk && d.rest.length;
  const expanded = h.showRest ?? !lead;
  const display = (t, main) => t.intent ? response(h,t,main) : t.items ? main ? first(h,t) : row(h,t)
    : main ? spotlight(h,t,titleOf) : signal(h,t,titleOf,true);
  return `<section class="db-plan">
    ${lead ? display(lead,true) : d.later.length && !h.onlyRisk ? '' : noFocus(h,d)}
    ${others.length ? heading(h.onlyRisk ? tr('Also needs attention') : tr('Up next'),others.length) + others.slice(0,more ? 4 : undefined).map(t => display(t,false)).join('') : ''}
    ${more ? button('more',`${tr('Show another')} ` + (others.length - 4) + ` ${tr('items')}`,'down','quiet') : ''}
    ${!h.onlyRisk && d.later.length ? `<section data-later>${heading(tr('Review later'),d.later.length)}${d.later.map(t => row(h,t)).join('')}</section>` : ''}
    ${rest ? `<button class="db-disclosure" data-op="rest" aria-expanded="${!!expanded}">
      ${tr('{0} Other dates and unscheduled', icon(expanded?'down':'chevron',14))} <span>${d.rest.length}</span></button>
      ${expanded ? d.rest.slice(0,h.restLimit || 8).map(t => row(h,t)).join('') : ''}
      ${expanded && d.rest.length > (h.restLimit || 8) ? button('rest-more',tr('Show more'),'down','quiet') : ''}` : ''}
  </section>`;
}

export function question(c) {
  return c?.question || (c?.preview || []).map(line => plain(line).trim()).reverse()
    .find(line => /[?？]$/.test(line) && line.length >= 6 && !/^(?:[$>❯]|.*\bshortcuts\b)/i.test(line)) || '';
}

function pipeline(r) {
  const review = reviewing(r);
  return `<div class="db-pipe"><span class="${r.delivery ? 'good' : 'live'}">${tr('{0}Development', icon(r.delivery ? 'check' : 'terminal',13))}</span>
    ${r.review ? `<i></i><span class="${r.verdict ? 'good' : review ? 'live' : ''}">${tr('{0}Review', icon('shield',13))}</span>` : ''}
    <i></i><span class="${r.phase === 'verdict' ? 'live' : ''}">${tr('Acceptance')}</span></div>`;
}

function signal(h,s,titleOf,compact = false) {
  const title = signalTitle(s,titleOf);
  const ws = h.state.workspaces.find(w => w.path === s.ws)?.name;
  const detail = s.state === 'waiting' ? question(s.card) : '';
  const action = s.run ? s.prompt || progress(s.run) : s.state === 'verify' ? tr('Read-only check') :
    s.state === 'waiting' && s.prompt !== tr('Needs a response') ? s.prompt : tr('View session');
  const risk = s.risk ? badge(s.risk,'warn') : '';
  const context = s.linked?.items || s.related;
  if (compact) return `<article class="db-next db-wait db-selectable" data-cursor="${esc(s.id)}">
    <div class="vc-row"><button class="db-open" data-op="signal" ${idOf(s)}>
      <time>${s.date ? esc(s.date.label) : tr('Waiting for you')}</time>
      <span class="db-line"><strong>${esc(detail || title)}</strong>
        <span>${risk}${agentName(s)} ${esc(ws || '')}${detail ? ' · '+esc(title) : ''}</span></span></button>
      ${opt('signal',s,action,'right','db-minor')}</div>
    ${context?.length ? opt('signal-material',s,`${tr('View related material ·')} ` + context.length,'link') : ''}</article>`;
  return `<div class="db-agent db-selectable${s.waiting ? ' db-wait' : ''}" data-cursor="${esc(s.id)}">
    <button data-op="signal" ${idOf(s)} class="db-agent-open">
      <span class="vc-row db-agent-meta"><i></i>${agentName(s)}
        <span class="vc-trunc" title="${esc(s.ws || ws || '')}">${esc(ws || '')}</span><span class="vc-spacer"></span>${risk || icon('chevron',14)}</span>
      <strong>${esc(detail || title)}</strong>
      ${detail ? `<span class="db-agent-note">${esc(title)}</span>` : ''}
      ${s.date ? `<span class="db-agent-note">${esc(s.date.label)}</span>` : ''}
      ${s.run ? pipeline(s.run) : ''}
      ${s.waiting ? `<span class="db-agent-go">${esc(action)} ${icon('right',14)}</span>` : ''}
    </button>
    ${context?.length ? opt('signal-material',s,`${tr('View related material ·')} ` + context.length,'link') : ''}</div>`;
}

function rail(h,d,titleOf) {
  const busy = d.running.filter(t => !h.onlyRisk || t.risk);
  if (!busy.length) return '';
  return `<aside class="db-rail">
    ${heading(h.onlyRisk ? tr('Active risks') : tr('Agents at work'),busy.length)}
    ${busy.map(s => signal(h,s,titleOf)).join('')}
  </aside>`;
}

export function daily(h,d) {
  const titleOf = cardTitles(h.state.cards);
  const date = new Date(d.now).toLocaleDateString(language,{month:'long',day:'numeric',weekday:'short'}).replace(tr('Week'),` ${tr('· Week')}`);
  const { buttonText, warning } = health(h,d);
  const loading = h.organizing;
  const progress = rail(h,d,titleOf);
  const empty = !h.demo && !h.feeds.length && !d.count && !d.running.length && !d.all.length;
  const eligible = d.all.filter(t => !t.busy && !t.until);
  const arranged = eligible.filter(t => t.suggestion).length;
  const used = h.insights?.get(h.spec.id)?.goal;
  const hint = h.demo && h.sample.mode === 'quick' ? tr('I only have 15 minutes') : !h.demo && arranged ? used : '';
  const ai = h.demo ? button('arrange',tr('Try AI planning'),'spark','db-arrange') :
    loading ? button('stop-brief',tr('Organizing · Stop'),'x','db-arrange') :
    eligible.length ? button('arrange',arranged ? tr('Reschedule') : tr('Prioritize with AI'),'spark','db-arrange') : '';
  const focus = hint || (arranged && !h.demo) ? `<div class="db-aim vc-row">${icon('spark',14)}
      <span class="vc-trunc" title="${esc(hint || '')}">${esc(hint || tr('Organized by Codex'))}</span>
      ${!h.demo ? `<small>${tr('{0} / {1} items', arranged, eligible.length)}</small>` : ''}
      ${!h.demo && arranged < eligible.length && !loading ? button('next-batch',tr('Organize next batch'),'right','quiet tight') : ''}
      <span class="vc-spacer"></span>${loading ? '' : small('local',tr('Restore local order'),'x')}</div>` : '';
  const undo = h.undoResponse ? `<div class="db-undo vc-row" role="status">${icon('check')}<span class="vc-trunc">${tr('Marked as handled · {0}', esc(h.undoResponse.item.title))}</span>${button('response-undo',tr('Undo'),'back','quiet tight')}</div>` : '';
  return toolbar(h) + `<main class="db-scroll" data-scroll="day"><div class="db-wrap">
    <div class="db-top"><div>
      <div class="db-date">${h.demo ? badge(`${tr('Demo ·')} ` + clock(d.now),'demo') : ''}${esc(date)}</div>
      <div class="db-intro"><h2>${tr('Today')}</h2>${summary(h,d)}</div>
    </div><div class="db-top-actions">${ai}${h.demo || empty || !h.spec.opts.sources.length ? '' : buttonText}</div></div>
    ${warning}${focus}${undo}${h.onlyRisk ? `<div class="db-warn">${tr('Risks only {0}', button('risks',tr('Show everything'),'x','quiet tight'))}</div>` : ''}
    ${h.briefError && !h.demo ? `<div class="db-warn">${icon('alert')}${esc(h.briefError)} ${button('arrange',tr('Retry'),'spark','quiet tight')}</div>` : ''}
    <div class="db-columns${progress ? '' : ' db-solo'}">${work(h,d,titleOf)}${progress}</div>
  </div></main>`;
}

export function handoff(h, detail) {
  return `<header class="vc-head">${button('back',tr('Today'),'back','quiet')}
      <h1>${tr('Confirm plan')}</h1><span class="vc-spacer"></span>${h.demo ? badge(tr('Demo · No execution'),'demo') : ''}</header>
    <section class="vc-detail db-handoff">${detail(h)}</section>`;
}
