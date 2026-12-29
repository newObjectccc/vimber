import { tr, localize } from '../i18n.js';
import { proposalView } from './handoff-view.js';
import { reminders } from './follow-up.js';
import { agentName } from '../canvas-dom.js';
import { deadline } from './deadlines.js';
import { esc } from '../ansi.js';
import { shortcut } from '../bindings/runtime.js';
import { cardTitles } from '../canvas.js';
import { targetFor, SERVICES } from './registry.js';
import { inbox, matching, closed, worker, halted, reviewing, progress, reviewConcern, statusLabel, choices, stages, badge, itemCode, sourceName, reviewBasis, sameVersion, hasNewerInput } from './inbox.js';
import { icon, button, small, provider, check, on, opt, disable, time, key, titleLink, block, errorBox } from './ui.js';

let priority, tabs;
localize(() => {
  priority = ['', tr('Urgent'), tr('High'), tr('in progress'), tr('Low')];
  tabs = { all: tr('All'), pending: tr('Queued'), active: tr('Workflow'), history: tr('Archive') };
});
const caption = (i, demo) => `<div class="vc-context">${provider(i.source)}${i.code && i.code !== sourceName(i.source) ? ' · ' + esc(i.code) : ''}
  <span class="vc-spacer"></span>${i.priority ? `<span class="priority-${i.priority}">${tr('{0} priority', priority[i.priority])}</span>` : ''}
  <span class="vc-hash" title="${tr('Task version')}">${esc(i.version.slice(0, 7))}</span>
  ${!demo && i.url ? small('original', tr('Open original in browser'), 'external', `data-id="${esc(i.id)}"`) : ''}</div>`;

export function header(h) {
  return `<header class="vc-head">
    ${h.daily ? button('back',tr('Today'),'back','quiet') : `<h1 title="${esc(h.spec.view.title)}">${icon(h.spec.view.icon, 20)}<span class="vc-trunc">${esc(h.spec.view.title)}</span></h1>`}
    ${h.canDemo ? `<div class="vc-seg vc-environment">
      <button type="button" data-op="live" aria-pressed="${!h.demo}" class="${on(!h.demo)}">${tr('My tasks')}</button>
      <button type="button" data-op="sandbox" aria-pressed="${h.demo}" class="${on(h.demo)}">${tr('Demo')}</button>
    </div>` : ''}
    <span class="vc-spacer"></span>
    ${h.demo ? button('reset-demo', tr('Reset demo'), 'sync', 'quiet') :
    small('sync', h.syncing ? tr('Sync in progress') : tr('Sync connected sources'), 'sync', disable(h.syncing))}
    ${button('sources', tr('Data sources'), 'layers', 'quiet')}
    ${button('add', tr('Add task'), 'plus', 'outline')}
    ${small('manager', tr('Plugin manager'), 'plugin')}
    ${small('close', h.daily ? tr('Back to Today · Esc') : tr('Back to canvas · Esc'), 'x')}
  </header>`;
}

function listRow(h, row) {
  const { run, item } = row;
  const suggestion = targetFor(h.routing, item.project, h.state.workspaces, h.state.ws);
  const selected = h.forms.get([h.spec.id, h.demo, item.id].join('/'));
  const project = h.state.workspaces.find(w => w.path === (run?.workspace || selected?.workspace || suggestion.path))?.name;
  return `<button type="button" data-op="select" data-id="${esc(row.id)}" class="vc-item${on(h.selected === row.id)}" aria-current="${h.selected === row.id}">
    <span class="vc-item-top">${provider(item.source, false)}<span class="vc-trunc">${esc(itemCode(item))}</span><span class="vc-spacer"></span>
      ${run ? `<span class="vc-status ${badge(run)}">${progress(run)}</span>` :
        row.prior ? `<span class="vc-status alert">${tr('Updated')}</span>` :
        item.priority ? `<span class="priority-${item.priority}">${priority[item.priority]}</span>` : ''}
    </span>
    <strong>${esc(item.title)}</strong>
    <span class="vc-item-bottom"><span class="vc-trunc">${esc(project || item.project || tr('No workspace selected'))}</span>
      <span class="vc-spacer"></span>${run ? icon('flow', 14) : ''}${run?.inputs.length > 1 ? run.inputs.length + ` ${tr('records')}` : esc(sourceName(item.source))}
    </span>
  </button>`;
}

export function list(h) {
  const group = inbox(h.data, h.spec);
  return `<section class="vc-list">
    <div class="vc-titlebar"><h2>${tr('All material')}</h2><span class="vc-pending">${tr('{0} queued', group.pending.length)}</span>
      <span class="vc-spacer"></span>${small('search', tr('Search tasks · /'), 'search')}</div>
    ${h.searching ? `<input class="vc-search" data-field="search" type="search" placeholder="${tr('Title, project or source')}" value="${esc(h.search)}" aria-label="${tr('Search tasks')}">` : ''}
    <div class="vc-collection">${collection(h, group)}</div>
  </section>`;
}

export function collection(h, group) {
  const rows = matching(group[h.tab], h.search);
  const stale = !h.demo && (h.spec.opts.sources.some(s => h.syncErrors?.has(s)) || h.feeds.some(f => !f.connected));
  return `<nav class="vc-tabs" aria-label="${tr('Filter tasks')}">${Object.entries(tabs).map(([tab, label]) =>
      `<button type="button" class="${on(tab === h.tab)}" data-tab="${tab}" data-op="tab">${label}${tab !== 'history' ? ` <span>${group[tab].length}</span>` : ''}</button>`).join('')}</nav>
    <div class="vc-rows" data-scroll="rows">${rows.map(row => listRow(h, row)).join('') || `<div class="vc-list-empty">${h.search ? tr('No matches') : h.tab === 'history' ? tr('No archived tasks') : h.tab === 'active' ? tr('No assignments yet') : tr('No tasks pending')}</div>`}</div>
    <div class="vc-feed-summary">
      ${h.demo ? tr('{0} Demo only. Nothing is sent or written to your project.', icon('play', 14)) : h.syncing ? tr('{0} Syncing…', icon('sync', 14)) :
        `${stale ? `<span class="alert">${tr('Some sources need attention · Showing cached data')}</span>` :
          icon('layers', 14) + ' ' + h.feeds.filter(f => f.connected).length + ` ${tr('sources connected')}`}
          <span class="vc-spacer"></span>${button('sources', tr('Manage'), '', 'quiet tight')}`}
    </div>`;
}

function empty(h) {
  let title, description, actions;
  if (h.search) {
    title = tr('No matching tasks'); description = tr('Try a project code, source or shorter keyword.'); actions = button('clear-search', tr('Clear search'), 'x', 'outline');
  } else if (h.tab === 'history' || h.tab === 'active') {
    title = h.tab === 'history' ? tr('No archived records yet') : tr('No active workflows');
    description = tr('Start with a queued task. Delivery and review records will appear here.');
    actions = button('all', tr('Back to tasks'), 'back', 'outline');
  } else if (h.demo) {
    title = tr('Demo tasks handled'); description = tr('Switch to My tasks to add your own requests.');
    actions = button('reset-demo', tr('Try again'), 'sync', 'outline') + button('live', tr('Open My tasks'), 'right', 'primary');
  } else {
    title = h.feeds.length ? tr('Queue cleared') : tr('Add your first task to Work Station');
    description = h.feeds.length ? tr('Sync the latest tasks or paste a request.') : tr('Paste a request to assign it. Connect a source to see all work assigned to you here.');
    actions = button('add', tr('Add manually'), 'plus', 'primary') + button('sources', tr('Connect a source'), 'layers', 'outline');
  }
  return `<div class="vc-blank">${icon('inbox', 38)}<h2>${title}</h2><p>${description}</p><div class="vc-actions">${actions}</div></div>`;
}

const step = (label, body) => `<div class="vc-field"><span class="vc-label">${label}</span>${body}</div>`;

function targets(h) {
  const f = h.form, state = h.state, current = state.workspaces.find(w => w.path === f.workspace);
  const project = h.selectedRow().item.project;
  const saved = state.pluginRoutes?.[h.spec.id];
  const chosen = saved && Object.hasOwn(saved, project) ? saved[project] : null;
  const hasProject = project && !h.demo && !['__proto__', 'constructor', 'prototype'].includes(project);
  const cards = choices(state, h.data, f.workspace), fresh = f.target === 'new';
  const card = !fresh && cards.find(c => c.id === f.card);
  // Number against the entire canvas, including namesakes unavailable for handoff.
  const titleOf = cardTitles(state.cards);
  const label = c => (statusLabel[h.status(c)] || tr('Suspended')) + (c.draft ? ` ${tr('· Has draft')}` : '') + ' · ' + c.agent + ' · ' + titleOf(c);
  const busy = card && ['working', 'starting', 'waiting'].includes(h.status(card));
  const workspace = `<div class="vc-inline">
    <select data-field="workspace" aria-label="${tr('Workspace')}" title="${esc(f.workspace)}">${opt('', tr('Choose workspace'), f.workspace, true)}
      ${state.workspaces.map(w => opt(w.path, state.workspaces.filter(x => x.name === w.name).length > 1 ? w.path : w.name, f.workspace)).join('')}</select>
    ${!h.demo ? small('choose-project',tr('Choose project folder'),'folder')+small('new-workspace', tr('Enter project path'), 'plus') : ''}
  </div>`;
  const switcher = `<div class="vc-seg">
    <button type="button" data-op="new" class="${on(fresh)}" aria-pressed="${fresh}">${tr('New session')}</button>
    <button type="button" data-op="existing" class="${on(!fresh)}" aria-pressed="${!fresh}">${tr('Resume')}</button>
  </div>`;
  const agent = `<select data-field="agent" aria-label="${tr('Choose agent')}">${h.agents.map(a => opt(a.id,
    (a.detected || a.id) + (!a.available ? a.issue ? ` ${tr('· Setup needed')}` : ` ${tr('· Not installed')}` : a.detected ? ` ${tr('· Terminal')}` : ''), f.agent, !a.available)).join('')}</select>`;
  const choose = `<select data-field="card" aria-label="${tr('Resume session')}"${disable(!cards.length)}>${opt('', cards.length ? tr('Choose a session to resume') : tr('No resumable sessions'), f.card, true)}
    ${cards.map(c => opt(c.id, label(c), f.card)).join('')}</select>`;
  return `<div class="vc-grid">${step(tr('Workspace') + (f.mapped ? ` ${tr('· Matched')}` : ''), workspace)}${step(tr('Target'), switcher)}</div>
    ${!current && !h.demo ? `<div class="vc-note warning">${esc(f.warning || tr('Add or choose a project folder first.'))} ${button('new-workspace', tr('Add directory'), 'plus', 'tight')}</div>` : ''}
    ${fresh ? agent : choose}
    ${current ? `<div class="vc-sub vc-path">${icon('folder', 13)}${esc(h.demo ? current.name : h.host.tilde(card?.cwd || f.workspace))}</div>` : ''}
    ${hasProject && (chosen || current) ? `<div class="vc-route vc-row vc-wrap"><span class="vc-trunc" title="${esc(project)}">${tr('Project · {0}', esc(project))}</span>
      ${chosen === f.workspace && current ? `<span class="good">${tr('Remembered the workspace for')}</span>` : ''}
      <span class="vc-spacer"></span>
      ${chosen ? button('forget-route', tr('Forget match'), '', 'quiet tight') : ''}
      ${current && chosen !== f.workspace ? button('remember-route', chosen ? tr('Update default folder') : tr('Remember project folder'), 'link', 'quiet tight') : ''}
      </div>` : ''}
    ${!fresh ? `<div class="vc-sub ${busy ? 'alert' : ''}">${!cards.length ? tr('No idle session cards here. Try a new session.') : busy ? tr('Session busy or awaiting authorization. Keep a draft and send when idle.') : tr('Keeps original context. If resuming fails, the draft stays and no new session starts.')}</div>` : ''}`;
}

function materials(h,row,other) {
  const f = h.form, i = row.item;
  return `${caption(i, h.demo)}
      <h2>${esc(i.title)}</h2>
      ${row.prior ? `<div class="vc-note warning vc-wrap">${tr('Source updated since acceptance')}<span class="vc-spacer"></span>${button('compare-accepted', tr('Compare versions'), 'doc', 'outline tight')}</div>` : ''}
      <div class="vc-original">
        <div class="vc-row">${icon('doc', 15)} ${i.source === 'outlook.flagged' ? tr('Email preview · Attachments excluded') : tr('Original task text')}
        <span class="vc-spacer"></span>${titleLink(i.url)}
        ${i.source === 'manual' ? small('edit', tr('Edit task'), 'edit') : ''}</div>
        <div class="vc-copyable">${esc(i.body || tr('No additional description yet'))}</div>
      </div>
      <div class="vc-row vc-extra">
        ${other.length || f.related.length ? button('related', f.related.length ? `${tr('Linked')} ` + f.related.length + ` ${tr('entries')}` : tr('Related material'), 'link', 'quiet tight') : ''}
        ${button('notes', f.notes ? tr('Acceptance criteria added') : tr('Additional acceptance criteria'), 'edit', 'quiet tight')}
        <span class="vc-spacer"></span>${!h.demo ? small('hide', tr('Archive locally and keep the original'), 'archive') : ''}
      </div>`;
}

function handoffInputs(h,row,other) {
  const { form:f } = h;
  const all = [row.item, ...f.related.map(link => other.find(o => sameVersion(o.item,link))?.item)];
  const summary = all.map(i => i ? `<div class="db-input">
      <div class="vc-row">${provider(i.source)}<strong>${esc(i.title)}</strong>${!h.demo && i.url ? small('original',tr('Open original'),'external',`data-id="${esc(i.id)}"`) : ''}</div>
      <div class="vc-copyable">${esc(i.body)}</div></div>` : `<p class="alert">${tr('Material changed. Select it again.')}</p>`).join('');
  const draft = !f.notes && f.suggestion;
  return `<h2>${esc(row.item.title)}</h2>
    <div class="vc-row vc-wrap db-handoff-links">
      ${all.filter(Boolean).map(i => provider(i.source)).join('')}
      ${other.length || f.related.length ? button('related',tr('Choose related material'),'link','quiet tight') : ''}
      ${row.prior ? button('compare-accepted',tr('Compare with last acceptance'),'doc','quiet tight') : ''}
      <span class="vc-spacer"></span>${button('notes',f.notes ? tr('Edit instructions') : tr('Additional instructions'),'edit','quiet tight')}
    </div>
    ${block(`${tr('Will attach')} ` + all.length + ` ${tr('originals · Expand to review')}`,summary)}
    ${draft || f.notes ? `<div class="db-draft">
      <span>${icon(draft ? 'spark' : 'edit',15)} ${draft ? tr('AI suggestion · Not yet included') : tr('Assignment instructions')}</span>
      <p class="vc-copyable">${esc(f.notes || draft)}</p>
      ${draft ? button('adopt',tr('Review and use'),'plus','outline tight') : ''}</div>` : ''}`;
}

function editor(h, row) {
  const f = h.form, i = row.item;
  const fresh = f.target === 'new', automatic = f.agent === 'codex' && fresh;
  const other = inbox(h.data, h.spec).pending.filter(t => t.id !== i.id);
  const stale = f.related.some(link => !other.some(o => sameVersion(o.item,link)));
  const lostTarget = !fresh && f.card && !choices(h.state,h.data,f.workspace).some(c => c.id === f.card);
  const allowed = !!f.workspace && (fresh ? h.agents.some(a => a.available && a.id === f.agent) : !!f.card) && !stale && !lostTarget;
  if (h.panel === 'handoff' && !f.adjusting) return proposalView(h,row,other,allowed);
  const label = h.demo ? tr('Simulate assignment') : f.auto ? tr('Preview automatic assignment') : tr('Preview assignment');
  return `<div class="vc-editor">
    <div class="vc-detail-body" data-scroll="detail">
      ${stale ? `<p class="vc-note warning">${tr('Related material changed or was removed. Select it again before assigning.')}</p>` : ''}
      ${lostTarget ? `<p class="vc-note warning">${tr('The original session can’t resume. Choose another target.')}</p>` : ''}
      ${h.panel === 'handoff' ? handoffInputs(h,row,other) : materials(h,row,other)}
      ${targets(h)}
      <div class="vc-settings">
        <label class="vc-check"><input type="checkbox" data-field="review"${check(f.review)}>${tr('Open a separate review session after delivery')}</label>
        <p>${f.review ? tr('Reread the original task and check changes and results. Pause if requirements change.') : tr('You accept the implementation directly after delivery.')}</p>
        ${!h.demo && automatic ? `<label class="vc-check"><input type="checkbox" data-field="auto"${check(f.auto)}>${tr('Run automatically with Codex')}</label>
        <p>${f.auto ? tr('Uses the local CLI. Implementation can write. Review is read-only.') : tr('Save a draft. You confirm pasting and sending.')}</p>
        ${f.auto ? `<label class="vc-check"><input type="checkbox" data-field="isolated"${check(f.isolated)}>${tr('Run in a separate Git worktree')}</label>
          <p>${f.isolated ? tr('Creates a local branch at the current commit without uncommitted changes. The worktree stays after acceptance.') : tr('Runs directly in the chosen directory. Requires a clean Git workspace for exclusive use.')}</p>` : ''}` : ''}
      </div>
    </div>
    <footer class="vc-footer">${h.panel === 'handoff' ?
      `<span>${tr('Nothing sent until you confirm')}</span><span class="vc-spacer"></span>${button('adjust',tr('View plan'),'right','primary arrow',disable(!allowed))}` :
      `<span>${h.demo ? tr('Demo · No agent will run') : f.auto ? tr('Starts only after confirmation') : tr('No changes to source')}</span>
      <span class="vc-spacer"></span>${button('dispatch', label, 'right', 'primary arrow', disable(!allowed))}`}</footer>
  </div>`;
}

export function detail(h) {
  const row = h.selectedRow();
  if (!row) return empty(h);
  if (row.run) {
    const r = row.run;
    return `<div class="vc-detail-body" data-scroll="detail">${caption(row.item, h.demo)}<h2>${esc(row.item.title)}</h2>
      <p class="vc-copyable">${esc(row.item.body)}</p>
      <div class="vc-run-summary"><span class="vc-status ${badge(r)}">${progress(r)}</span>
        <p>${esc(r.message)}</p>${button('pipeline', tr('View workflow'), 'flow', 'primary')}</div></div>`;
  }
  if (row.kind === 'hidden') {
    return `<div class="vc-detail-body">${caption(row.item, h.demo)}<h2>${esc(row.item.title)}</h2>
      <div class="vc-original vc-copyable">${esc(row.item.body || tr('No additional description'))}</div>
      ${button('restore', tr('Return to queue'), 'back', 'outline')}</div>`;
  }
  return editor(h, row);
}

export function actions(h, r) {
  const action = (op, label, glyph = '', primary = false) => button(op, label, glyph, primary ? 'primary' : 'outline');
  const confirm = (op, label, glyph) => action(op, label, glyph, true);
  if (h.demo) {
    if (r.phase === 'draft') return confirm('sent', tr('Simulate sent confirmation'), 'right');
    if (r.phase === 'doing') return action('turn', tr('End turn only')) + (r.review ? action('change', tr('Simulate changed requirements')) : '') + confirm('deliver', tr('Simulate delivery'), 'check');
    if (r.phase === 'paused') return confirm('useNew', tr('Continue review with new version'), 'right');
    if (r.phase === 'reviewing') return confirm('reviewed', tr('Simulate review completion'), 'check');
    if (r.phase === 'verdict') return confirm('accept', tr('Confirm acceptance'), 'check');
    return action('back', tr('Back to Today'), 'back',!reminders(r,h.state).some(m => !m.done));
  }
  const view = action('canvas', tr('Find on canvas'), 'flow');
  if (closed(r)) return view + (r.phase === 'accepted' && h.data.hidden.some(i => sameVersion(i, reviewBasis(r)[0]))
    ? action('reopen', tr('Return main task to queue'), 'back') : '');
  const cancel = button('cancel', tr('Stop workflow'), '', 'quiet danger');
  const manual = r.phase === 'draft' || r.phase === 'reviewDraft';
  if (manual && h.host.byId(reviewing(r) ? r.reviewCard : r.card)?.deliveryPending) {
    return view + action('confirm-receipt',tr('I checked'),'check') + confirm('open-session',tr('Check original session'),'terminal');
  }
  if (manual) return view + action('draft', tr('View draft'), 'doc') + action('sent', tr('I sent it'), 'check') + confirm('handoff', tr('Copy and open session'), 'terminal');
  if (['doing', 'reviewLive'].includes(r.phase)) return view + action('draft', tr('View material'), 'doc') + action('open-session', tr('Open session'), 'terminal') +
    (r.phase === 'doing' ? confirm('deliver', tr('Confirm handoff'), 'check') : confirm('reviewed', tr('Record review result'), 'check'));
  if (halted(r)) return view + action('takeOver', tr('Handle manually')) +
    (r.phase === 'paused' && r.delivery && !r.reviewCard ? (r.changed.length ? confirm('useNew', tr('Review new version'), 'right') : confirm('recheck', tr('Check again'), 'sync')) : '');
  if (r.phase === 'verdict') {
    if (reviewConcern(r)) return view + action('accept', tr('Manual acceptance'), 'check') + confirm('sendBack', tr('Return for changes'), 'back');
    return view + (r.verdict ? action('sendBack', tr('Return for changes'), 'back') : '') + confirm('accept', tr('Confirm acceptance'), 'check');
  }
  return view + (worker(r) && r.phase !== 'cancelling' ? cancel : '');
}

export function graph(r) {
  return `<div class="vc-graph" aria-label="${tr('Assignment workflow')}">${stages(r).map((node, n) => `
    ${n ? `<div class="vc-edge ${node.tone}"><span>${node.edge}</span><i></i></div>` : ''}
    <div class="vc-node ${node.tone}">
      <div>${icon(node.icon)}<span class="vc-trunc">${esc(node.role)}</span></div>
      <strong>${esc(node.title)}</strong><small>${esc(node.note)}</small>
    </div>`).join('')}</div>`;
}

function history(r) {
  return `<ol class="vc-history">${[...r.history].reverse().map(e => `<li><time>${time(e.at)}</time><span>${esc(e.message)}</span></li>`).join('')}</ol>`;
}
const original = i => `<article class="vc-material">${provider(i.source)} <span class="vc-hash">${esc(i.version.slice(0, 7))}</span>
  <strong>${esc(i.title)}</strong><div class="vc-copyable">${esc(i.body)}</div></article>`;

export function versionDiff(before, after) {
  return `<div class="vc-compare"><div><h3>${tr('Last acceptance')}</h3>${original(before)}</div>
    <div><h3>${tr('Current version')}</h3>${original(after)}</div></div>` +
    (before.title === after.title && before.body === after.body
      ? `<p class="vc-sub">${tr('Title and body are unchanged. The source version or other fields changed. Check the original.')}</p>` : '');
}

function personalSteps(h,r) {
  const steps = reminders(r,h.state);
  return steps.map(({ id, item, intent, done }) => {
    const time = deadline(item,h.demo ? h.sample.now : Date.now());
    const tag = intent === 'reply' ? tr('Reply') : tr('Decide');
    const attrs = `data-id="${esc(id)}"`;
    return `<div class="db-resume vc-row vc-wrap">
      ${icon(done ? 'check' : 'clock',17)}
      <span>${done ? tr('Already processed') : (time ? esc(time.label)+' · ' : '')+tr('Waiting for you')+tag}</span>
      <strong>${esc(item.title)}</strong><span class="vc-spacer"></span>
      ${done ? button('response-restore',tr('Restore reminder'),'back','quiet',attrs) :
      button('response',intent === 'reply' ? tr('Write reply') : tr('View original'),intent === 'reply' ? 'reply' : 'eye',r.phase === 'accepted' ? 'primary' : 'outline',attrs)
      + button('response-done',intent === 'reply' ? tr('I replied') : tr('Handled'),'check','quiet',attrs)}</div>`;
  }).join('');
}

export function pipeline(h, r) {
  const work = h.state.workspaces.find(w => w.path === r.workspace);
  const draft = r.phase === 'draft' || r.phase === 'reviewDraft';
  const pending = !h.demo && draft && h.host.byId(reviewing(r) ? r.reviewCard : r.card)?.deliveryPending;
  const status = pending ? 'alert' : badge(r);
  const showCancel = !closed(r) && !worker(r);
  const stepInfo = r.verdict ? r.verdict : r.delivery ? r.delivery : '';
  return `<div class="vc-run">
    <div class="vc-run-top"><div><div class="vc-row">${icon('flow')} ${esc(work?.name || r.workspace)} / ${esc(itemCode(r.inputs[0]))}
      · ${h.demo ? tr('Demo') : r.auto ? tr('Run with Codex') : tr('Confirm manually')}</div><h2>${esc(r.inputs[0].title)}</h2></div>
      <span class="vc-spacer"></span>${button('back', h.fromManager ? tr('Plugin manager') : h.fromCanvas ? tr('Back to canvas') : tr('Work Station'), 'back', 'outline')}</div>
    <div class="vc-run-main" data-scroll="pipeline">${graph(r)}
      <div class="vc-run-note ${status}">
        <div class="vc-row">${icon(halted(r) || reviewConcern(r) ? 'alert' : r.phase === 'accepted' ? 'check' : 'clock', 18)}
          <strong>${pending ? tr('Verify whether the message was sent') : progress(r)}</strong><span class="vc-spacer"></span>
          ${r.origin ? button('previous', tr('View previous round'), 'back', 'quiet tight') : ''}
          ${showCancel ? button('cancel', tr('Stop workflow'), '', 'quiet danger tight') : ''}</div>
        <p>${pending ? tr('The message may have been pasted or sent. Check the original session, then choose “I checked”. Nothing will be resent.') : esc(r.message)}</p>
        ${r.phase === 'verdict' && hasNewerInput(r, h.data) ? `<p class="alert">${tr('New version available. Accepting applies to the recorded version only. Updates return to the queue.')}</p>` : ''}
        ${draft && !pending && !h.demo ? `<p>${tr('Check that the terminal is ready for input, then press ⌘V and send. Press')} ` + esc(shortcut('app.back')) + ` ${tr('to return to the canvas. Click the workflow tag and choose “I sent it”.')}</p>` : ''}
        ${r.auto && worker(r) && !h.demo ? `<p>${tr('Keep Vimber open during the run. A crash won’t trigger another automatic assignment.')}</p>` : ''}
      </div>
      ${personalSteps(h,r)}
      ${r.feedback ? block(tr('Previous review feedback'), `<div class="vc-copyable">${esc(r.feedback)}</div>`, draft) : ''}
      ${r.worktree ? `<div class="vc-report"><div class="vc-row">
        ${icon('folder', 15)} <strong>${tr('Separate worktree')}</strong> ${esc(r.evidence.branch)}
        <span class="vc-spacer"></span>${button('reveal', tr('Show in Finder'), 'external', 'quiet tight')}</div>
        <div class="vc-path">${esc(r.worktree)}</div></div>` : ''}
      ${r.changed.length ? `<div class="vc-compare"><div><h3>${tr('At assignment')}</h3>${(r.reviewInputs.length ? r.reviewInputs : r.inputs).map(original).join('')}</div>
        <div><h3>${tr('Just reread')}</h3>${r.changed.map(original).join('')}</div></div>` : ''}
      ${stepInfo ? `<div class="vc-report"><h3>${r.verdict ? tr('Review conclusion') : tr('Delivery record')}</h3><div class="vc-copyable">${esc(stepInfo)}</div>
        ${r.verification ? `<p class="vc-copyable">${tr('Development checks · {0}', esc(r.verification))}</p>` : ''}
        ${r.evidence.digest ? `<div class="vc-row">${tr('{0} {1} files · {2}\n          {3}', icon('doc', 14), r.evidence.files.length, esc(r.evidence.digest.slice(0, 10)), h.demo ? '' : button('patch', tr('View saved diff'), 'external', 'quiet tight'))}</div>` : ''}</div>` : ''}
      ${r.verdict && r.delivery ? block(tr('Implementation handoff'), `<div class="vc-copyable">${esc(r.delivery)}</div>`) : ''}
      ${block(`${tr('Original task and acceptance criteria ·')} ` + r.inputs.length, r.inputs.map(original).join('') + (r.notes ? `<p class="vc-copyable">${esc(r.notes)}</p>` : '') +
        (r.reviewInputs.length && r.reviewInputs.some((i,n) => i.version !== r.inputs[n].version) ? `<h3>${tr('Version used for review')}</h3>${r.reviewInputs.map(original).join('')}` : ''))}
      ${block(`${tr('Workflow record ·')} ` + r.history.length, history(r) + `<p class="vc-mono">${esc(r.id)}<br>${esc(r.workspace)}</p>`)}
    </div>
    <footer class="vc-footer"><span class="vc-actions">${actions(h, r)}</span></footer>
  </div>`;
}
