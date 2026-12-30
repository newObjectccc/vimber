import { tr, localize, language } from '../../i18n.js';
import { esc } from '../../ansi.js';
import { button, icon, key, check, time } from '../ui.js';
import publishers from '../../../plugins/official-keys.json' with { type:'json' };
import { slotFor } from '../contributions.js';
import { driverCall, previewDriver, verifyDriver } from './catalog.js';
import { checkedShortcut } from '../shortcuts.js';
import { checkUpdates, driverBusy, installDriver, compareVersions } from './updates.js';

let detail;
localize(() => {
  detail = {
    workflow:tr('Can read Linear issues, edit project documents and start and manage agent sessions at your request.'),
    repository:tr('Can read workspace changes and stage, commit, switch branches and sync remotes at your request.'),
  };
});

export function driverActions(state, attrs) {
  if (!state?.pack) return '';
  const {pinned, queued} = state.updates;
  return button('driver-source', tr('Update source'), 'layers','quiet tight',attrs) +
    button('driver-pin',pinned ? tr('Unpin') : tr('Pin'),'pin','quiet tight',attrs) +
    (!pinned && !queued ? button('package-update',tr('Update from file…'),'pull','quiet tight',attrs) : '') +
    (state.previous && !queued && !pinned ? button('driver-back',tr('Roll back to v')+state.previous,'back','quiet tight',attrs) : '') +
    (!pinned && !queued && state.content && state.defaultPack ? button('driver-restore',tr('Restore bundled v') + state.defaultPack.version,'','quiet tight',attrs) : '') +
    button('driver-remove',tr('Uninstall'),'trash','quiet tight danger',attrs);
}

export function updateStrip(s,attrs) {
  const { repo, automatic, pinned, queued } = s.updates;
  const { offer } = s;
  const note = pinned ? tr('Pinned to v')+s.pack.version : queued ? tr('Queued for idle update to v')+(s.queued || '?') :
    offer ? tr('Update available · v')+offer.pack.version : s.checked && !s.updateError ? (repo ? tr('Up to date') : tr('No local updates')) : '';
  const info = [offer?.source || repo || tr('Bundled and local files only'), automatic ? tr('Automatic checks') : tr('Manual checks'),
    s.checked ? time(s.checked) : ''].filter(Boolean).map(esc).join(' · ');
  return `<div class="vc-row vc-wrap vu-source" role="status">
      ${note ? '<strong>'+esc(note)+'</strong>' : ''}<span class="vc-sub">${info}</span>
      <span class="vc-spacer"></span>${queued ? button('driver-cancel',tr('Cancel pending update'),'x','outline tight',attrs) :
        offer ? button('driver-update',tr('View update'),'pull','primary tight',attrs) : ''}
    </div>${s.queueError || s.updateError ? '<p class="vc-sub vu-warning">'+esc(s.queueError || s.updateError)+'</p>' : ''}`;
}

export function availableDrivers(h) {
  return [...(h.official?.values() || [])].map(state => {
    const { id, defaultPack, content, error } = state;
    if (h.registry.plugins.some(p => p.builtin && p.id === id)) return '';
    const slot = slotFor(id), attrs = `data-id="${esc(id)}"`;
    const note = defaultPack ? tr('Bundled v') + defaultPack.version : tr('Not installed');
    return `<section class="vc-panel vc-row vc-wrap" data-driver-available="${esc(id)}">
      <div class="vp-sample-copy">
        <div class="vc-row vc-wrap"><h2>${icon(slot.icon,18)} ${esc(slot.title)}</h2><span class="vc-hash">${esc(note)}</span></div>
        <p>${esc(slot.description)}</p>
      </div>
      ${error || content ? button('driver-remove',tr('Remove'),'trash','quiet tight danger',attrs) : ''}
      ${defaultPack ? button('driver-restore',tr('Reinstall'),'plus','outline',attrs)
        : button('package-update',tr('Choose package…'),'folder','outline',attrs) +
          button('driver-fetch',tr('Get from GitHub'),'pull','primary',attrs+' title="'+esc(publishers[id].repository)+'"')}
    </section>`;
  }).join('');
}

// Dismissing this dialog abandons the result even if another download of
// the same plugin starts before the first request finishes.
async function fetchForReview(h, state) {
  const {id} = state;
  h.ask(slotFor(id).title, `<p data-fetch role="status">${tr('Checking the latest signed release on GitHub…')}</p>
    <p class="vc-sub">${esc(publishers[id].repository)}</p>`);
  const status = h.dialog.querySelector('[data-fetch]');
  const active = () => h.panel === 'manager' && h.dialog.open && h.dialog.contains(status);
  let source;
  try {
    source = await driverCall(h,'fetchOfficial',{id});
    if (!active()) return;
    if (h.official.get(id) !== state) throw Error(tr('Plugin changed. Reload to continue.'));
  } catch (error) {
    if (active()) {
      status.classList.add('vu-warning');
      status.textContent = tr('{0} You can also choose a .vimber file in the plugin manager.',String(error));
    }
    return;
  }
  h.dialog.close();
  try { reviewDriver(h,source,id); } catch (error) { h.notice(error,true); }
}

function operation(prior, next) {
  if (!prior) return tr('Install');
  const direction = compareVersions(next.version,prior.version);
  return direction === 0 ? tr('Reinstall') : direction < 0 ? tr('Roll back') : tr('Update');
}

export function reviewDriver(h, source, updateId, restore = false, rollback = false) {
  const pack = verifyDriver(source,updateId);
  const { id } = pack;
  const state = h.official.get(id);
  if (!state) throw Error(tr('Official plugin catalog unavailable. Reload and retry.'));
  if (state.updates?.pinned) throw Error(tr('This version is pinned. Unpin it in the plugin manager first.'));
  const p = previewDriver(h,pack);
  const shortcut = checkedShortcut(p,h.registry.active,h.agents);
  const prior = state.pack;
  const label = restore && prior ? tr('Restore bundled version') : operation(prior,pack);
  const defer = prior && driverBusy(h,id);
  const canQueue = label === tr('Update') && !restore && !rollback;
  if (defer && !canQueue) throw Error(tr('Plugin busy. Try again after the workflow finishes.'));
  const version = (prior ? 'v' + prior.version + ' → ' : '') + 'v' + pack.version;
  h.ask(label + ' · ' + slotFor(id).title,
    `<section class="vp-intro">
      <div class="vc-row vc-wrap">${icon(p.view.icon,20)} <strong>${esc(p.view.title)}</strong>
        <span class="vc-hash">${esc(version)}</span></div>
      <p class="vc-sub">${esc(id)}　${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}</p>
      <p>${detail[pack.service]}</p>
      ${typeof pack.changes === 'string' ? '<p class="vu-changes">'+esc((language === 'zh-CN' && typeof pack.changesZh === 'string' ? pack.changesZh : pack.changes).slice(0,1800))+'</p>' : ''}
      ${pack.mcp && !prior?.mcp ? `<p>${tr('New optional MCP tools require separate authorization. Installation won’t start monitoring.')}</p>` : ''}
      ${rollback ? `<p>${tr('Rolling back pins this version.')}</p>` : ''}
      ${defer ? `<p>${tr('A workflow is running. Confirm to save the package. It will install once the workflow ends and you leave the plugin view.')}</p>` : ''}
      </section>
      <p class="vp-notice">${tr('{0} Publisher signature verified. This plugin runs in Vimber’s window with the same access as the host.', icon('shield'))}</p>
      <p class="vc-sub">${tr('Projects, sessions and personal settings will be kept.{0}', p.enabled ? tr('Available immediately after confirmation.') : tr('Stays disabled after installation.'))}</p>`,
    defer ? tr('Update when idle') : rollback ? tr('Roll back and pin') : label,async () => {
      if (defer || canQueue && driverBusy(h,id)) {
        await driverCall(h,'queue',{id,expected:state.revision,content:source});
        await h.reload();h.notice(tr('Update scheduled after the current workflow. Cancel at any time.'));return;
      }
      const result = await installDriver(h,state,source,rollback ? 'rollback' : restore ? 'restore' : 'install');
      h.notice(tr('Done ·') + label + ' ' + p.view.title + ' v' + pack.version + (result.enabled ? ' · :' + result.command + ` ${tr('Open')}` : ` ${tr('· Disabled')}`));
    },label === tr('Roll back'));
}

export function manageDriver(h,op,id) {
  if (op === 'driver-check') { void checkUpdates(h,true); return; }
  const state = h.official.get(id);
  if (!state) throw Error(tr('Plugin changed. Reload to continue.'));
  if (op === 'driver-fetch' && !state.pack && !state.defaultPack) {
    void fetchForReview(h,state);
    return;
  }
  const {repo,automatic,pinned,previous,queued} = state.updates;
  const configure = async options => {
    await driverCall(h,'configure',{id,expected:state.revision,repo,automatic,pinned,...options});
    await h.reload();
    if (!options.pinned) void checkUpdates(h, true);
  };
  if (op === 'driver-source') {
    const official = publishers[id].repository;
    h.ask(`${tr('Update source ·')} `+slotFor(id).title,`
      <div class="vc-row vc-wrap">
        ${button('use-official',tr('Use official GitHub'),'pull','outline tight')}
        ${button('use-local',tr('Local only'),'folder','quiet tight')}
      </div>
      <label class="vu-repo">${tr('Public GitHub repository')}<input name="repo" autocomplete="off" value="${esc(repo)}" placeholder="${tr('owner/repository')}"></label>
      <p class="vc-sub">${tr('Leave blank for local checks only. Saving a repository checks its public releases. You still confirm each update.')}</p>
      <p class="vc-sub">${esc(h.host.tilde(h.host.home))}/plugin-updates/${esc(id)}.vimber</p>
      <label class="vc-check"><input type="checkbox" name="automatic"${check(automatic)}> ${tr('Check at startup and every 6 hours')}</label>
      ${queued ? `<p>${tr('Saving will cancel the pending update.')}</p>` : ''}`,tr('Save'),v => configure({repo:v.get('repo'),automatic:v.has('automatic')}));
    const input = h.dialog.querySelector('[name="repo"]');
    const fill = value => { input.value = value; input.focus(); };
    h.dialog.querySelector('[data-op="use-official"]').onclick = () => fill(official);
    h.dialog.querySelector('[data-op="use-local"]').onclick = () => fill('');
    return;
  }
  if (op === 'driver-pin') {
    if (queued) throw Error(tr('Cancel the pending update first'));
    return configure({pinned:!pinned});
  }
  if (op === 'driver-update' && state.offer) return reviewDriver(h,state.offer.content,id);
  if (op === 'driver-back' && previous) return reviewDriver(h,previous,id,false,true);
  if (op === 'driver-cancel') return driverCall(h,'queue',{id,expected:state.revision,content:null}).then(() => h.reload());
  if (op === 'driver-restore') return reviewDriver(h,state.bundled,id,true);
  if (op !== 'driver-remove') return;
  const title = slotFor(id).title;
  const restore = state.defaultPack ? tr('Reinstall the bundled version from the plugin manager.') : tr('Reinstall later with a signed package.');
  h.ask(tr('Uninstall “') + title + tr('”?'),
    `<p>${tr('Removes the plugin entry, shortcuts and local package. Projects, sessions, personal settings and running tasks will remain.')}</p>${id==='work-station' ? `<p>${tr('AI monitoring will pause. Resume it manually after reinstalling.')}</p>` : ''}<p class="vc-sub">${restore}</p>`,
    tr('Uninstall plugin'),async () => {
      await h.officialDrivers?.get(id)?.driver.pauseBackground?.();
      await driverCall(h,'remove',{id,expected:state.revision});
      await h.reload();
      h.notice(`${tr('Uninstalled')} ` + title + ` ${tr('· Sessions and settings kept')}`);
    },true);
}
