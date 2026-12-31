import { linuxDesktop } from '../platform.js';
import { tr, localize } from '../i18n.js';
import { driverActions, updateStrip, availableDrivers } from './official/manager.js';
import { packageCard, sampleCards } from './packages/manager.js';
import { sourceCards } from './sources/manager.js';
import { canDerive, slotFor } from './contributions.js';
import { esc } from '../ansi.js';
import { keymap, shortcut as binding, keyHint } from '../bindings/runtime.js';
import { menuTitle } from '../bindings/map.js';
import { cardTitles } from '../canvas.js';
import { agentName } from '../canvas-dom.js';
import { SERVICES, localRouting } from './registry.js';
import { sourceName, closed, phaseName, badge } from './inbox.js';
import { icon, button, provider, small, check, time, block, errorBox, key } from './ui.js';

let information;
localize(() => {
  information = {
    'linear.mine': {
      what: tr('Open issues assigned to me'),
      credential: tr('Linear read-only API key or OAuth access token'),
      hint: tr('Use a personal key starting with lin_api_ or an OAuth access token. Only your current organization is queried. Team codes map to workspaces.'),
    },
    'outlook.flagged': {
      what: tr('Flagged messages in a specific mail folder'),
      credential: tr('Microsoft Graph user access token'),
      hint: tr('Requires delegated User.Read and Mail.Read permissions. Stores only flagged subjects, previews and references. No attachments. Large mailboxes sync in batches.'),
    },
    'feishu.my_tasks': {
      what: tr('My unfinished tasks'),
      credential: tr('Feishu user_access_token'),
      hint: tr('Requires task:task:read. Reads only tasks assigned to you. No chat messages or application tokens.'),
    },
  };
});

const pageTop = (title, glyph, sub, buttons) => `<header class="vc-head vp-head">
  <h1>${icon(glyph, 20)}${title}</h1><span class="vc-head-note">${sub}</span>
  <span class="vc-spacer"></span>${buttons}${small('close', `${tr('Back ·')} ` + binding('station.back'), 'x')}</header>`;

export function manager(h) {
  const { plugins, issues } = h.registry;
  const pending = h.real.runs.filter(r => !closed(r) && !h.registry.active.some(p => p.id === r.plugin));
  const top = pageTop(tr('Plugin manager'), 'plugin', h.registry.active.length + ` ${tr('enabled')}`,
    button('folder', tr('Plugin directory'), 'folder', 'quiet', 'data-folder="plugins"') + button('reload', tr('Reload'), 'sync', 'outline') +
    (plugins.some(canDerive) ? button('derive', tr('Create a plugin variant'), 'plus', 'outline') : '') +
    button('package-install', tr('Install plugin…'), 'pull', 'primary'));
  return top + `<main class="vc-page-body" data-scroll="manager"><div class="vc-content">
    ${h.official?.size ? `<div class="vc-row vc-wrap vu-top">
      ${button('driver-check',h.checking ? tr('Checking…') : tr('Check for updates'),'sync','outline tight',h.checking ? 'disabled' : '')} ${key('u')}
      <span class="vc-sub">${tr('Official plugins · Review before installing')}</span><span class="vc-spacer"></span>
      ${button('folder',tr('Local update folder'),'folder','quiet tight','data-folder="plugin-updates"')}</div>` : ''}
    ${h.error ? errorBox(h.error) : ''}
    ${h.menuError ? errorBox(tr('System plugin menu unavailable. Use the sidebar or commands.') + h.menuError) : ''}
    ${issues.map(i => errorBox(i.file + ' · ' + i.message)).join('')}
    ${pending.length ? `<section class="vc-panel"><h2>${tr('Workflows still running after disabling or removing plugins')}</h2>
      ${pending.map(r => `<div class="vc-row vc-managed-run"><span class="vc-status ${badge(r)}">${phaseName[r.phase]}</span>
        <span class="vc-trunc">${esc(r.inputs[0].title)}</span><span class="vc-spacer"></span>
        ${button('manage-run', tr('View workflow'), 'flow', 'outline tight', `data-id="${esc(r.id)}"`)}</div>`).join('')}</section>` : ''}
    ${availableDrivers(h)}
    ${sourceCards(h)}
    ${plugins.map(p => {
      if (p.package) return packageCard(p);
      const attr = `data-id="${esc(p.id)}"`;
      const state = p.builtin && h.official?.get(p.id);
      const shortcut = keyHint('plugin.' + p.id,p.keys.open?.replace('<Space>',menuTitle(keymap) + ' ') || '');
      const slot = state && slotFor(p.id);
      const runs = h.real.runs.filter(r => r.plugin === p.id && !closed(r));
      return `<section class="vc-panel vp-package"${state ? ` data-driver="${esc(p.id)}"` : ''}>
        <div class="vc-row vc-wrap">
          <h2>${icon(p.view.icon, 18)} ${esc(p.view.title)}</h2>
          <span class="vc-hash">v${esc(state?.pack?.version || p.version)} · ${state ? tr('Official plugin') + (state.content ? '' : ` ${tr('· Bundled')}`) : tr('Local')}</span>
          <span class="vc-spacer"></span>
          ${p.enabled ? button('open-plugin', tr('Open'), 'right', 'quiet', attr) : `<span class="vc-sub">${tr('Inactive')}</span>`}
          ${button('toggle', p.enabled ? tr('Disable') : tr('Enable'), '', 'outline', attr)}
        </div>
        <p class="vc-text">${esc(slot && p.view.kind === slot.kind ? slot.description : p.file)}</p>
        ${state ? updateStrip(state,attr) : ''}
        ${p.parent ? `<p class="vc-sub">${tr('Based on {0}', esc(p.parent))}</p>` : ''}
        <div class="vc-row vc-wrap">${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}
          ${!slot || slot.kind !== p.view.kind ? p.opts.sources.map(s => provider(s)).join('') : ''}
          <span class="vc-spacer"></span>${Object.hasOwn(h.switches, p.id) ? button('reset-switch', tr('Use configuration'), 'sync', 'quiet tight', attr) : ''}
          ${driverActions(state,attr)}
        </div>
        ${runs.length ? `<p class="vc-sub">${tr('{0} unfinished workflows. Disabling does not stop background tasks. Stop them in the workflow first.', runs.length)}</p>` : ''}
        ${block(tr('Effective configuration'), (state ? `<p class="vc-sub">${tr('{0} · Config version {1}@{2} · {3} template', esc(p.file), esc(p.id), p.version, esc(p.spec.view.kind))}</p>` : '') + `<pre class="vc-code">${esc(JSON.stringify({ ...p.spec, view: p.view, opts: localRouting(p, h.host.state).opts, enabled: p.enabled }, null, 2))}</pre>`)}
      </section>`;
    }).join('')}
    ${sampleCards(plugins, h.views?.samples)}
    <section class="vc-panel"><h2>${tr('Local JSON plugins · API v1')}</h2>
      <p class="vc-text">${tr('Loads JSON files from {0}/plugins/. Generate personal settings to customize entries. Team Triage includes two local examples.', esc(h.host.tilde(h.host.home)))}</p>
      <div class="vc-actions">
        ${plugins.some(p=>p.builtin && p.id==='work-station') ? button('install', tr('Generate personal settings'), 'doc', 'outline', 'data-example="personal"') : ''}
        ${button('install', tr('Install sample plugin'), 'layers', 'outline', 'data-example="triage"')}
        ${button('folder', tr('Task files directory'), 'folder', 'quiet', 'data-folder="feeds"')}
      </div>
      <p class="vc-sub">${tr('Plugins share window appearance. {0} adjusts opacity, {1} edits configuration. Generating files keeps existing settings. Personal files only need overrides. Version mismatches are reported separately.', key(binding('menu.opacity')), key(binding('menu.config')))}</p>
    </section>
  </div></main>`;
}

export function deriveFields(h) {
  const parents = h.registry.plugins.filter(canDerive);
  const taken = new Set(h.registry.plugins.flatMap(p=>[p.id,p.command]));
  let n = 1;
  while (taken.has(n === 1 ? 'focus' : 'focus-' + n)) n++;
  const shortcut = [...'ivuygkqjrz'].find(k=>!h.registry.plugins.some(p=>p.keys.open==='<Space>'+k)) || '';
  return `<div class="vc-derive-fields"><label>${tr('Based on')}<select name="parent" required>${parents.map(p => {
    const ref = p.id + '@' + p.version;
    return `<option value="${esc(ref)}">${esc(h.registry.baseByRef(ref).view.title)} · ${esc(ref)}</option>`;
  }).join('')}</select></label>
  <label>${tr('Sidebar and menu name')}<input name="title" maxlength="36" placeholder="${tr('For example My Focus')}" value="My Focus${n===1?'':' '+n}" required></label></div>
  <div class="vc-grid">
    <label>${tr('Plugin ID and command')}<input name="id" pattern="[a-z][a-z0-9\\-]{0,39}" title="${tr('Start with a lowercase letter. Use lowercase letters, digits and hyphens.')}" maxlength="40" value="focus${n===1?'':'-'+n}" required></label>
    <label>${tr('Key after {0} (optional)', esc(menuTitle(keymap)))}<input name="key" maxlength="1" pattern="[a-z]" placeholder="${tr('Leave blank to skip binding')}" value="${shortcut}"></label>
  </div>
  <div class="vc-derive-preview" aria-label="${tr('Entry preview')}" data-preview></div>
  <label class="vc-check"><input type="checkbox" name="custom">${tr('Choose sources separately')}</label>
  <fieldset hidden disabled data-custom>
    <div class="vc-row vc-wrap">${Object.keys(SERVICES).map(s => `<label class="vc-check"><input type="checkbox" name="sources" value="${s}">${provider(s)}</label>`).join('')}</div>
    <label>${tr('Local task filenames (optional)')}<input name="feed" placeholder="${tr('For example triage. Separate names with commas.')}" maxlength="680"></label>
  </fieldset>
  <p class="vc-sub">${tr('Uses the base view, icon, agent and workflow. Source permissions and task state are shared with other entries. Appearance follows Vimber.')}</p>`;
}

// Preview the author's pinned defaults, exactly like resolvePlugins. Changing
// the parent never carries one plugin's private routing into another.
export function previewDerived(form, registry) {
  const custom = form.elements.namedItem('custom');
  const fields = form.querySelector('[data-custom]');
  const preview = form.querySelector('[data-preview]');
  const render = () => {
    fields.hidden = fields.disabled = !custom.checked;
    const data = new FormData(form);
    const base = registry.baseByRef(data.get('parent'));
    const id = data.get('id').trim(), shortcut = data.get('key').trim();
    const sources = base.opts.sources;
    if (!custom.checked) {
      for (const box of fields.querySelectorAll('[name=sources]')) box.checked = sources.includes(box.value);
      form.elements.namedItem('feed').value = sources.filter(s=>s.startsWith('file.')).map(s=>s.slice(5)).join(', ');
    }
    preview.innerHTML = `<div class="vc-row">${icon(base.view.icon,18)}
      <strong class="vc-trunc">${esc(data.get('title').trim() || tr('Entry name'))}</strong><span class="vc-spacer"></span>
      ${id ? key(':' + id) : ''}${shortcut ? key(menuTitle(keymap)+' '+shortcut) : ''}</div>
      <p>${base.view.kind==='dailyBrief' ? tr('Daily brief') : tr('Material list')} · ${esc(base.opts.agent)} · ${base.opts.workflow==='implement-then-review' ? tr('Implementation then independent review') : tr('Implementation only')}</p>
      ${custom.checked ? '' : `<div class="vc-row vc-wrap">${tr('Use inherited sources {0}', sources.length ? sources.map(s=>provider(s)).join('') : tr('Manual only'))}</div>`}`;
  };
  form.addEventListener('input',render);
  form.addEventListener('change',render);
  render();
}

export function sources(h) {
  const top = pageTop(tr('Data sources'), 'layers', tr('Read only'),
    button('sync', h.syncing ? tr('Syncing…') : tr('Sync connected'), 'sync', 'outline', h.syncing ? 'disabled' : ''));
  return top + `<main class="vc-page-body" data-scroll="sources"><div class="vc-content">
    <p class="vc-text">${tr('Opening Work Station refreshes connected tasks. Sync results and assignment snapshots stay local. Emails, tasks and issues remain unchanged.')}</p>
    ${h.spec.opts.sources.map(source => {
      const feed = h.feeds.find(f => f.source === source), local = source.startsWith('file.');
      const attr = `data-source="${esc(source)}"`, busy = h.syncingSources.has(source);
      const status = busy ? tr('Syncing') : feed ? feed.connected ? feed.more ? tr('More to sync') : tr('Connected') : tr('Reauthorization needed') : local ? tr('Local file') : tr('Not linked');
      const subtitle = local ? 'feeds/' + source.slice(5) + '.json' : information[source].what;
      const ad = (op, text, glyph, cls = 'outline') => button(op, text, glyph, cls, attr + (busy ? ' disabled' : ''));
      const error = h.syncErrors.get(source);
      return `<section class="vc-panel">
        <div class="vc-row"><h2>${provider(source)}</h2>
          <span class="vc-status ${feed?.connected && !error ? 'good' : 'dim'}">${status}</span>
          <span class="vc-spacer"></span>
          ${local ? button('folder', tr('Open folder'), 'folder', 'quiet', 'data-folder="feeds"') : ad('connect', feed ? tr('Update authorization') : tr('Connect'), 'link', feed ? 'quiet' : 'primary')}
          ${local || feed?.connected ? ad('sync-one', feed?.more ? tr('Continue sync') : tr('Sync'), 'sync') : ''}
        </div>
        <p class="vc-text">${esc(subtitle)}${feed?.folder ? ' · ' + esc(feed.folder) : ''}</p>
        ${feed ? `<div class="vc-row vc-wrap vc-sub">
          ${tr('{0} {1} · {2} items\n          {3}', icon('clock', 14), time(feed.at), h.real.items.filter(i => i.source === source).length, !local ? ` ${tr('· Account …')}` + esc(feed.account.slice(-7)) + (feed.remembered ? ` ${(linuxDesktop ? tr('· Keyring') : tr('· Keychain'))}` : ` ${tr('· This run only')}`) : '')}
          <span class="vc-spacer"></span>
          ${source === 'outlook.flagged' ? ad('sync-full', tr('Full sync'), '', 'quiet tight') : ''}
          ${ad('disconnect', local ? tr('Remove cache') : tr('Disconnect'), '', 'quiet tight danger')}
        </div>` : ''}
        ${error ? errorBox(error) : ''}
      </section>`;
    }).join('') || `<p class="vc-text">${tr('This plugin currently accepts manual entries only. Add sources in configuration.')}</p>`}
    <p class="vc-sub">${linuxDesktop ? tr('Tokens last until you quit. Remembering a token requires an unlocked Secret Service keyring. Disconnecting clears the source cache and keeps assignment snapshots.') : tr('By default tokens last until you quit. Save to macOS Keychain for future launches. Renew expired tokens. Disconnecting clears the source cache and keeps assignment snapshots.')}</p>
  </div></main>`;
}

export function connectionFields(source, feed) {
  const meta = information[source];
  if (!Object.hasOwn(SERVICES, source)) throw new Error(tr('This source reads a local file'));
  return `<p class="vc-text">${meta.hint}</p>
    <label>${meta.credential}
      <input type="password" name="token" placeholder="${tr('Enter on this device only')}" autocomplete="off" spellcheck="false" required maxlength="32768">
    </label>
    ${source === 'outlook.flagged' ? `<label>${tr('Mail folder ID or well-known name')}<input name="folder" value="${esc(feed?.folder || 'inbox')}" required maxlength="512"></label>` : ''}
    <label class="vc-check"><input name="remember" type="checkbox"${check(feed?.remembered)}>${linuxDesktop ? tr('Save to the desktop keyring') : tr('Save to macOS Keychain')}</label>
    <p class="vc-sub">${tr('Read-only requests go only to the official {0} API. Sync starts after connecting.', esc(sourceName(source)))}</p>`;
}

export function manualFields(i = {}) {
  return `<label>${tr('Task title')}<input name="title" placeholder="${tr('What needs to be done?')}" value="${esc(i.title || '')}" required maxlength="300"></label>
    <label>${tr('Original and acceptance criteria')}<textarea name="body" rows="6" maxlength="16000" placeholder="${tr('Paste requirements or reproduction steps. Remove sensitive details before sending.')}">${esc(i.body || '')}</textarea></label>
    <div class="vc-grid"><label>${tr('Project code')}<input name="project" maxlength="100" placeholder="${tr('For example PAY')}" value="${esc(i.project || '')}"></label>
    <label>${tr('Source link')}<input name="url" maxlength="4096" type="url" placeholder="https://" value="${esc(i.url || '')}"></label></div>
    <p class="vc-sub">${tr('Stored locally. Preview again before assigning.')}</p>`;
}

export function previewFields(h, plan, prompt, base, sending = false) {
  const card = h.state.cards.find(c => c.id === plan.card);
  return `<div class="vc-summary">
    <p>${icon('folder')} ${esc(plan.workspace)}</p>
    <p>${icon('terminal')} ${agentName(plan)} · ${plan.card ? tr('Resume “') + esc(card ? cardTitles(h.state.cards)(card) : tr('Original session')) + tr('”') : tr('New session')} · ${plan.review ? tr('Implementation then independent review') : tr('Implementation only')}</p>
    ${card?.cwd ? `<p>${tr('{0} Resume worktree · {1}', icon('folder'), esc(card.cwd))}</p>` : ''}
    ${base?.worktree ? `<p>${tr('{0} New worktree · {1}', icon('folder'), esc(base.worktree))}</p>` : ''}
    ${base ? `<p>${icon('flow')} ${esc(base.branch)} · ${esc(base.base.slice(0, 9))}${base.targetBranch ? ' → ' + esc(base.targetBranch) : ''}</p>` : ''}
  </div>
  <pre class="vc-code vc-prompt">${esc(prompt)}</pre>
  ${plan.auto ? `<div class="vc-note warning">${icon('alert')}<span>${tr('Runs local Codex and uses model credits. {0}{1}Verify that you trust the project and its CLI configuration.', plan.isolated ? tr('Development uses a new worktree without uncommitted changes from the original directory. ') : tr('Development can modify this workspace. '), plan.review ? tr('After delivery, sources are read again. A new read-only session receives the original, diff and verification record. ') : '')}</span></div>
    <label class="vc-check"><input type="checkbox" name="confirm" required>${plan.isolated ? tr('I checked the content and agree to create and retain a local branch and worktree') : tr('I checked the message and will reserve this workspace for the run')}</label>` :
    sending ? `<p class="vc-text">${tr('Confirmation sends to the current session and may use model credits. You confirm delivery and review.')}</p>` :
    `<p class="vc-text">${tr('Links the task and saves a draft without typing into the terminal. Next you can copy the content and open the target session.')}</p>`}`;
}
