import { tr } from '../i18n.js';
import { fullCatalog } from './official/catalog.js';
import { manageDriver } from './official/manager.js';
import { managePackage } from './packages/manager.js';
import { esc } from '../ansi.js';
import { keymap, keyHint } from '../bindings/runtime.js';
import { menuTitle } from '../bindings/map.js';
import { plan, inbox, ref, reviewing, sourceName, worker, closed, reviewConcern, reviewBasis, hasNewerInput } from './inbox.js';
import { previewFields, manualFields, connectionFields, deriveFields, previewDerived } from './panels.js';
import { reminders } from './follow-up.js';
import { previewProposal, validProposal, sendProposal } from './handoff.js';
import { sandbox } from './demo.js';
import { check, provider } from './ui.js';
import { routeChoice, targetFor, resolvePlugins } from './registry.js';

const textField = (title, name, rows, max, hint, value = '') => `<label>${esc(title)}<textarea required name="${name}" rows="${rows}" maxlength="${max}" placeholder="${esc(hint)}">${esc(value)}</textarea></label>`;
const explain = text => `<p class="vc-text">${esc(text)}</p>`;

async function pasteTask(h) {
  if (h.panel !== 'today' || h.demo) return;
  const spec = h.spec;
  let text = '', hint = '';
  try {
    text = await h.host.invoke('clipboard_read');
    if (!text?.trim()) hint = tr('The clipboard has no text. Type here instead.');
    else if (text.length > 16000) hint = tr('Text exceeds 16,000 characters. Copy a shorter excerpt.');
  } catch { hint = tr('Can’t read the clipboard. Paste or type below.'); }
  if (h.panel !== 'today' || h.demo || h.spec !== spec || h.dialog.open) return;
  manual(h,null,hint);
  if (!hint) h.dialog.querySelector('[name=body]').value = text;
}

function manual(h, old, hint = '') {
  const quick = h.panel === 'today' && !old;
  const fields = quick ? `${hint ? explain(hint) : ''}<label>${tr('What needs follow-up?')}
      <textarea required name="body" rows="5" maxlength="16000" placeholder="${tr('Paste an email, conversation or request. The first line becomes the title.')}"></textarea></label>
      <details class="vc-block"><summary>${tr('Add a title, project or source link')}</summary>
        <label>${tr('Custom title')}<input name="title" maxlength="300"></label>
        <label>${tr('Project code')}<input name="project" maxlength="100" placeholder="${tr('For example PAY')}"></label>
        <label>${tr('Source link')}<input name="url" type="url" maxlength="4096" placeholder="https://"></label>
      </details><p class="vc-sub">${tr('{0}Saved locally. No agent will be called.', h.demo ? tr('Switching to your work. ') : '')}</p>` : manualFields(old);
  h.ask(old ? tr('Edit local task') : quick ? tr('Add to Today') : tr('Add task'), fields, old ? tr('Save changes') : quick ? tr('Add to Today') : tr('Save to My Tasks'), async values => {
    const data = Object.fromEntries(values);
    if (quick && !data.title.trim()) data.title = [...data.body.trim().split('\n')[0]].slice(0,80).join('');
    if (!data.title.trim()) throw new Error(tr('Paste the material to follow up.'));
    const item = await h.rpc('manual', { ...data, previous: old ? ref(old) : null });
    await h.refresh();
    if (h.demo) h.setEnvironment(false);
    h.resetFilter(); h.selected = item.id;
    if (h.panel === 'today') return h.views.pinManual(h,item.id);
    h.paint({ scroll: true, top: true });
  });
}

function derive(h) {
  h.ask(tr('Create a plugin variant'), deriveFields(h), tr('Create and load'), async v => {
    const draft = { parent:v.get('parent'), id:v.get('id').trim(), title:v.get('title').trim(), key:v.get('key').trim() };
    if (v.has('custom')) {
      const feeds = v.get('feed').split(/[\s,，]+/).filter(Boolean);
      draft.sources = [...v.getAll('sources'),...feeds.map(name=>'file.'+name)];
    }
    const candidate = await h.rpc('derive', { draft, save:false });
    const { files, switches, offline } = await fullCatalog(h);
    if (offline) throw Error(tr('Reload plugins and try again'));
    if (files.filter(f => !f.builtin && !f.package && f.file.endsWith('.json')).length >= 64) throw new Error(tr('Plugin directory full. Review your configuration files first.'));
    if (files.some(f => f.file === candidate.file)) throw new Error(tr('A file with this name exists. Choose another plugin ID.'));
    const preview = resolvePlugins([...files, candidate], switches);
    const issue = preview.issues.find(i => i.file === candidate.file);
    if (issue) throw new Error(issue.message);
    const before = resolvePlugins(files, switches);
    if (preview.issues.length > before.issues.length || before.plugins.some(p =>
      !preview.plugins.some(q => q.id === p.id && q.file === p.file))) throw new Error(tr('Conflict with another plugin. Change the ID or shortcut.'));
    await h.rpc('derive', { draft, save:true });
    await h.reload();
    const p = h.registry.plugins.find(q => q.id === draft.id);
    h.notice(p?.enabled ? `${tr('Created')} ` + p.view.title + ' · :' + p.command + (p.keys.open ? ' · ' + keyHint('plugin.' + p.id,menuTitle(keymap) + ' ' + draft.key) : '') : tr('File saved. Check its status in the plugin manager.'));
  });
  previewDerived(h.dialog.querySelector('form'),h.registry);
}

async function commitPlan(h, p, proposal) {
  if (p.auto && !p.isolated && hasOtherWriter(h, p.workspace)) throw new Error(tr('Another task is active in this directory. Check the workspace first.'));
  await h.host.flush();
  if (proposal && !validProposal(h,proposal)) throw new Error(tr('The content or target changed. Return to Today and confirm again.'));
  const r = await h.rpc('dispatch', { plan: p });
  h.forms.delete([p.plugin, false, p.items[0].id].join('/'));
  h.proposal = null;
  if (h.panel === 'handoff') h.panel = 'today';
  await h.refresh();
  let issue;
  if (proposal?.delivery) {
    try { await sendProposal(h,proposal,r); }
    catch (error) { issue = error; }
    await h.refresh();
  }
  h.showRun(r.id);
  await h.host.flush();
  if (issue) h.notice(issue,true);
}

async function dispatch(h, quickAuto = false) {
  const p = plan(h.spec, h.form, h.state, h.data);
  if (h.demo) {
    const r = h.sample.dispatch(p);
    h.forms.delete([p.plugin, true, p.items[0].id].join('/')); h.showRun(r.id);
    return;
  }
  const compact = h.panel === 'handoff' && !h.form.adjusting;
  if (compact) {
    const proposal = h.proposal;
    if (!validProposal(h,proposal) || !proposal.prompt || proposal.error) {
      await previewProposal(h);
      throw new Error(tr('Content changed. Check the current plan before confirming.'));
    }
    if (!quickAuto && !p.auto) return commitPlan(h,p,proposal);
    if (quickAuto) {
      if (!proposal.quick || p.card || p.agent !== 'codex') throw new Error(tr('Automatic execution requires a new Codex session.'));
      p.auto = true;
      p.isolated = true;
    }
  }
  const { prompt } = await h.rpc('preview', { plan: p });
  const base = p.auto ? await h.rpc('preflight', { workspace: p.workspace, id: p.id, isolated: p.isolated }) : null;
  if (base) Object.assign(p, { expectedBase: base.base, expectedBranch: base.branch });
  if (p.auto && !p.isolated && hasOtherWriter(h, p.workspace)) {
    throw new Error(tr('Another session or workflow is active in this directory. Finish it first or choose a separate Git worktree.'));
  }
  h.ask(tr('Review assignment'), previewFields(h, p, prompt, base), p.auto ? tr('Authorize and start') : tr('Save and link draft'),
    () => commitPlan(h,p));
}

function hasOtherWriter(h, path) {
  return h.state.cards.some(c => (c.cwd || c.ws) === path && ['working', 'waiting', 'starting'].includes(h.status(c))) ||
    h.real.runs.some(r => (r.worktree || r.workspace) === path && !closed(r));
}

function related(h, f) {
  const others = inbox(h.data, h.spec).pending.filter(r => r.id !== f.item.id);
  const fields = others.map(({ item }) => `<label class="vc-check vc-related"><input name="related" type="checkbox" value="${esc(item.id)}"${check(f.related.some(i => i.id === item.id))}>${provider(item.source)} ${esc(item.title)}</label>`).join('');
  h.ask(tr('Related material'), explain(tr('Only tasks you select are combined. Attach up to five. They won’t be dispatched separately while this assignment runs.')) + fields, tr('Apply'), values => {
    const ids = values.getAll('related');
    if (ids.length > 5) throw new Error(tr('Attach up to five items'));
    f.related = others.filter(r => ids.includes(r.id)).map(r => ref(r.item)); h.paint();
  });
}

async function chooseWorkspace(h, f, path) {
  if (!path || !f || f !== h.form || h.demo) return;
  const workspace = await h.host.addWorkspace(path);
  Object.assign(f, { workspace, warning:'', mapped:false, picked:true, card:'', auto:false, isolated:false });
  h.proposal = null; h.paint();
  if (h.panel === 'handoff') return previewProposal(h);
}

async function saveRoute(h, row, f, forget) {
  if (h.demo || !row?.item.project || !f) return;
  const { state, spec } = h, before = state.pluginRoutes, project = row.item.project;
  state.pluginRoutes = routeChoice(spec, state, project, forget ? null : f.workspace);
  try { await h.host.flush(); }
  catch (error) { state.pluginRoutes = before; throw error; }
  // Don't silently redirect a pending dispatch, an attachment or a manual
  // workspace choice when updating defaults for the next task.
  const route = targetFor(h.routing, project, state.workspaces, state.ws);
  if (!f.workspace) Object.assign(f, { workspace: route.path, warning: route.warning });
  for (const item of h.real.items.filter(i => i.project === project)) {
    const other = h.forms.get([spec.id, false, item.id].join('/'));
    if (!other || other === f || other.picked || other.target !== 'new' || other.auto) continue;
    Object.assign(other, { workspace: route.path, warning: route.warning, mapped: route.mapped });
  }
  f.mapped = route.mapped && route.path === f.workspace;
  h.paint();
  h.notice(forget ? tr('Local choice cleared. Future tasks will use plugin matching rules.') : `${tr('Remembered the workspace for')} ` + project + ` ${tr('in this plugin only.')}`);
}

async function changeRun(h, run, kind, values = {}) {
  if (h.demo) h.sample.next(run, kind);
  else {
    await h.rpc('action', { action: { id: run.id, seq: run.seq, kind, ...values } });
    await h.refresh();
  }
  h.paint(); h.host.render();
}

async function flow(h, op) {
  const r = h.run;
  if (!r) return;
  if (op === 'cancel') {
    return h.ask(tr('Stop this workflow?'), explain(h.demo ? tr('The sample task will return to the queue.') :
      (worker(r) ? tr('Vimber will request that this automatic run stop.') : tr('Later steps will stop. Manually started terminals will keep running.')) +
      ' ' + tr('Existing sessions, changes and records will remain. Check progress before assigning again.')), tr('Stop workflow'), () => changeRun(h, r, 'cancel'), true);
  }
  if (h.demo) return changeRun(h, r, op);
  const review = reviewing(r), card = review ? r.reviewCard : r.card;
  switch (op) {
    case 'canvas':
      if (!h.host.byId(r.card)) throw new Error(tr('Development session archived. Restore the original card from sidebar history.'));
      h.exit(); h.host.canvas(r); return;
    case 'draft': {
      const prompt = await h.rpc('prompt', { id: r.id, review });
      h.ask(review ? tr('Independent review material') : tr('Implementation draft'), `<pre class="vc-code">${esc(prompt)}</pre>`, tr('Copy content'), async () => {
        await h.rpc('copyPrompt', { id: r.id, review });
        h.notice(tr('Copied. Check the session before pasting and sending.'));
      });
      return;
    }
    case 'reveal': await h.rpc('revealWorktree', { id: r.id }); return;
    case 'patch': {
      const patch = await h.rpc('patch', { id: r.id });
      h.ask(tr('Diff captured at handoff'), `<pre class="vc-code">${esc(patch)}</pre>`); return;
    }
    case 'handoff': case 'open-session': {
      const target = h.host.byId(card);
      if (!target || target.ws !== r.workspace || target.agent !== r.agent || (target.cwd || target.ws) !== (r.worktree || r.workspace)) throw new Error(tr('Target archived or changed. Draft kept. Restore the original session from the sidebar.'));
      const rule = h.session(target);
      if (rule.blocked) throw new Error(rule.blocked);
      if (op === 'handoff') {
        if (target.deliveryPending) throw new Error(tr('Delivery uncertain. Check the original session first.'));
        if (['working', 'waiting', 'starting'].includes(h.status(target))) throw new Error(tr('The target is busy or waiting for authorization. Check the canvas. Your draft will be kept.'));
        await h.rpc('copyPrompt', { id: r.id, review });
      }
      h.exit(); await h.host.terminal(card, op === 'handoff');
      return;
    }
    case 'confirm-receipt': {
      const target = h.host.byId(card);
      if (!target?.deliveryPending) throw new Error(tr('Send status changed. Check again.'));
      h.ask(tr('What happened in the original session?'),
        `<label>${tr('Verify outcome')}<select name="receipt" required><option value="" disabled selected>${tr('Choose an option')}</option>` +
        `<option value="sent">${tr('Sent, continue tracking')}</option><option value="draft">${tr('Unsent, keep draft')}</option></select></label>` +
        explain(tr('Updates the local record only. Cancel if unsure. Nothing will be resent.')), tr('Record outcome'), async values => {
          if (!target.deliveryPending || h.host.byId(card)!==target || h.run?.seq !== r.seq ||
              h.run?.id !== r.id || h.session(target).blocked) throw new Error(tr('Session changed. Check again.'));
          if (values.get('receipt') === 'sent') await changeRun(h,r,'sent');
          delete target.deliveryPending;
          try { await h.host.flush(); }
          catch (error) { target.deliveryPending = true; throw error; }
          h.paint(); h.host.render();
        });
      return;
    }
    case 'sent':
      h.ask(tr('Confirm it was sent in the terminal?'), explain(tr('This records your confirmation. Nothing else will be sent to the session.')), tr('I sent it'), () => changeRun(h, r, op)); return;
    case 'deliver':
      h.ask(tr('Confirm implementation handoff'), textField(tr('Work completed'), 'summary', 4, 8000, tr('List files changed, approach or commit IDs')) +
        textField(tr('Verification evidence'), 'verification', 4, 4000, tr('Include commands, results and gaps. Describe the changes if there’s no Git baseline.')) +
        explain(r.review ? tr('Confirmation rereads all sources, checks versions and prepares an independent review in a new session.') : tr('Confirm to proceed to acceptance.')),
      tr('Confirm handoff'), v => changeRun(h, r, op, Object.fromEntries(v))); return;
    case 'reviewed':
      h.ask(tr('Record independent review'), `<label>${tr('Review result')}<select name="reviewStatus" required><option value="" disabled selected>${tr('Choose a result')}</option>
          <option value="pass">${tr('Passed')}</option><option value="changes">${tr('Changes needed')}</option><option value="blocked">${tr('Blocked')}</option></select></label>` +
        textField(tr('Review conclusion'), 'summary', 6, 8000, tr('Check each acceptance criterion against the changes. Describe gaps and required fixes.')),
        tr('Save review'), v => changeRun(h, r, op, Object.fromEntries(v))); return;
    case 'previous': h.showRun(r.origin, h.fromCanvas, h.fromManager); return;
    case 'sendBack':
      h.ask(tr('Return to the original session for changes?'), explain(tr('This round stays on record. Review notes and the original task become a draft in the original development session. Confirm before sending. After delivery, start a separate review session and confirm each remaining step manually.')),
        tr('Draft revisions'), async () => {
          await h.host.flush();
          const draft = await h.rpc('action', { action: { id:r.id, seq:r.seq, kind:op } });
          await h.refresh(); h.showRun(draft.id,h.fromCanvas,h.fromManager);
        }); return;
    case 'reopen':
      await h.rpc('hide', { ...ref(reviewBasis(r)[0]), hidden:false });
      await h.refresh(); h.notice(tr('Main task returned to the queue. Previous acceptance records kept.')); return;
    case 'takeOver':
      h.ask(tr('Switch to manual handling?'), explain(tr('Confirm the original process has stopped. Check existing changes and sessions. There will be no automatic retries. You will confirm delivery and review.')),
        tr('Switch to manual'), () => changeRun(h, r, op)); return;
    case 'accept': {
      const concern = reviewConcern(r);
      const remaining = reminders(r,h.state).filter(m => !m.done).length;
      h.ask(concern ? tr('Accept despite failed review?') : tr('Accept this delivery?'),
        explain(hasNewerInput(r, h.data) ? tr('The task or attached material changed. Only the reviewed version will be accepted. New content returns to the queue.')
          : tr('Confirm you checked the changes and evidence. Current versions of linked tasks will be archived locally without updating external sources.')) +
        (remaining ? explain(`${tr('You still have')} ` + remaining + ` ${tr('items to reply to or decide on. They will stay in Today after acceptance.')}`) : '') +
        (concern ? textField(tr('Reason for manual acceptance'), 'summary', 4, 500, tr('Describe how you verified and resolved the review findings.')) : ''),
        remaining ? tr('Accept and keep reminder') : tr('Accept and archive'), v => changeRun(h, r, op, Object.fromEntries(v)), concern); return;
    }
    case 'useNew':
      h.ask(tr('Review the updated source?'), explain(tr('The original assignment will be kept. Review will use the verified version and pause again if it changes.')),
        tr('Continue review'), () => changeRun(h, r, op)); return;
    case 'recheck': return changeRun(h, r, op);
  }
}

export async function operate(h, op, { id, version, tab, source, folder, example }) {
  if (h.panel === 'manager' && op.startsWith('driver-')) return manageDriver(h, op, id);
  if (h.panel === 'manager' && op.startsWith('package-')) return managePackage(h, op, id);
  const row = ['inbox','handoff'].includes(h.panel) && h.selectedRow(), f = h.form;
  switch (op) {
    case 'close': case 'back': h.back(); return;
    case 'manager': h.manage(); return;
    case 'derive': derive(h); return;
    case 'manage-run': h.showRun(id, false, true); return;
    case 'remember-route': case 'forget-route': return saveRoute(h, row, f, op === 'forget-route');
    case 'sources':
      if (h.demo) h.setEnvironment(false);
      h.sourcesBack = h.panel === 'inbox' ? 'inbox' : h.home;
      h.panel = 'sources'; h.paint(); h.host.render(); return;
    case 'live': case 'sandbox': h.setEnvironment(op === 'sandbox'); return;
    case 'reset-demo':
      for (const k of h.replyDrafts.keys()) if (k.startsWith(h.spec.id + '/true/')) h.replyDrafts.delete(k);
      h.sample = sandbox(h.spec); h.samples.set(h.spec.id, h.sample);
      for (const k of h.forms.keys()) if (k.startsWith(h.spec.id + '/true/')) h.forms.delete(k);
      h.setEnvironment(true); return;
    case 'sync': void h.syncAll().catch(e => h.notice(e,true)); return;
    case 'sync-full': case 'sync-one': return h.syncSource(source, { full: op === 'sync-full' });
    case 'connect':
      h.ask(`${tr('Connect')} ` + sourceName(source), connectionFields(source, h.feeds.find(x => x.source === source)), tr('Connect and sync'),
        v => h.syncSource(source, { token: v.get('token').trim(), remember: v.has('remember'), folder: v.get('folder') })); return;
    case 'disconnect':
      h.ask(`${tr('Disconnect')} ` + sourceName(source) + tr('?'), explain(tr('Connection details and sync cache will be cleared. Snapshots of assigned tasks will remain. Reviews that depend on this source will pause.')),
        tr('Confirm disconnect'), async () => {
          await h.rpc('disconnect', { source }); h.syncErrors.delete(source); await h.refresh();
        }, true); return;
    case 'folder': await h.rpc('openFolder', { folder }); return;
    case 'toggle': case 'reset-switch': {
      const p = h.registry.plugins.find(p => p.id === id);
      if (p.enabled) await h.officialDrivers?.get(id)?.driver.pauseBackground?.();
      await h.rpc('toggle', { plugin: id, enabled: op === 'toggle' ? !p.enabled : null });
      await h.reload(); return;
    }
    case 'open-plugin': h.open(h.registry.active.find(p => p.id === id)); return;
    case 'reload':
      h.forms.clear(); await h.reload(); h.notice(h.registry.issues.length ? tr('Available plugins loaded. Check configuration warnings.') : tr('Configuration reloaded')); return;
    case 'install':
      await h.rpc('install', { example }); await h.reload();
      h.notice(example === 'personal' ? tr('Created plugins/personal.json. Edit it in the plugins folder.') : `${tr('Team Triage installed ·')} ` + menuTitle(keymap) + ` ${tr('r to open')}`);
      return;
    case 'choose-project': return chooseWorkspace(h,f,await h.host.invoke('choose_project'));
    case 'new-workspace':
      h.ask(tr('Add workspace'), `<label>${tr('Local project directory')}<input name="path" placeholder="~/Projects/my-app" required></label>` +
        explain(tr('Choose an existing directory to add to the canvas. Files inside stay unchanged.')), tr('Add and select'), async v => {
        const path = v.get('path').trim();
        if (!path) throw new Error(tr('Enter a project directory.'));
        return chooseWorkspace(h,f,path);
      }); return;
    case 'all': case 'clear-search': h.resetFilter(); break;
    case 'tab': h.tab = tab; h.selected = ''; break;
    case 'search':
      if (h.panel === 'today') { h.resetFilter(); h.panel = 'inbox'; }
      h.searching = !h.searching; h.search = ''; h.paint({ search: h.searching }); h.host.render(); return;
    case 'select':
      h.selected = id;
      if (h.selectedRow()?.run) { h.showRun(id); return; }
      break;
    case 'pipeline': h.showRun(h.selected); return;
    case 'paste-task': return pasteTask(h);
    case 'add': manual(h); return;
    case 'edit': manual(h, row.item); return;
    case 'compare-accepted':
      if (row?.prior) h.ask(tr('Compare task versions'), h.views.versionDiff(row.prior, row.item));
      return;
    case 'hide': case 'restore':
      if (h.demo) {
        if (op === 'restore') {
          h.data.items.push(row.item); h.data.hidden = h.data.hidden.filter(i => i.id !== row.item.id);
          h.paint(); h.host.render();
        }
        return;
      }
      await h.rpc('hide', { ...ref(row.item), hidden: op === 'hide' });
      await h.refresh(); h.notice(op === 'hide' ? tr('Archived. Restore it from the archive.') : tr('Back in the queue')); return;
    case 'original': await h.rpc('original', { id, version }); return;
    case 'related': related(h, f); return;
    case 'adopt': case 'notes':
      h.ask(op === 'adopt' ? tr('Review AI suggestion') : tr('Additional acceptance criteria'), `<label>${tr('For this assignment only')}<textarea rows="7" name="notes" maxlength="4000" placeholder="${tr('For example, test concurrent refunds and attach the results.')}">${esc(op === 'adopt' ? f.suggestion : f.notes)}</textarea></label>`,
        op === 'adopt' ? tr('Add to instructions') : tr('Save'), v => {
          f.notes = v.get('notes').trim(); h.proposal = null; h.paint();
          if (h.panel === 'handoff') return previewProposal(h);
        }); return;
    case 'new': case 'existing':
      Object.assign(f, { target: op, card: '', auto: false, isolated: false }); h.paint(); return;
    case 'adjust':
      if (f.adjusting) f.manualOnly = !f.auto;
      f.adjusting = !f.adjusting; h.proposal = null;
      h.paint({top:true});
      if (!f.adjusting) await previewProposal(h);
      return;
    case 'retry-preview': await previewProposal(h); return;
    case 'preview-plan': {
      if (h.demo) {
        const originals = [f.item,...f.related].map(r=>h.data.items.find(i=>i.id===r.id)).filter(Boolean);
        h.ask(tr('Demo · Full source'),originals.map(i=>`<h3>${esc(i.title)}</h3><p class="vc-copyable">${esc(i.body)}</p>`).join('')+
          (f.notes ? explain(f.notes) : ''));
        return;
      }
      if (f.auto) return dispatch(h);
      const proposal = h.proposal;
      if (!validProposal(h,proposal) || !proposal.prompt) return h.notice(tr('Check the project and material, then preview the content.'),true);
      const { plan:p,prompt,delivery } = proposal;
      h.ask(tr('Review assignment'),previewFields(h,p,prompt,null,!!delivery),
        delivery ? tr('Confirm and send') : tr('Save draft'),() => commitPlan(h,p,proposal)); return;
    }
    case 'quick-auto': await dispatch(h,true); return;
    case 'dispatch': await dispatch(h); return;
    default:
      if (h.panel === 'today') await h.views.dayAction(h,op,id);
      else if (h.panel === 'flow' && op.startsWith('response')) await h.views.responseAction(h,op,id);
      else if (h.panel === 'flow') await flow(h, op);
      return;
  }
  h.paint({ scroll: true, top: true });
}
