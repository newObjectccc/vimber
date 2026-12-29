import { tr } from '../../i18n.js';
import { esc } from '../../ansi.js';
import { icon,button } from '../ui.js';
import { packageCall } from '../packages/catalog.js';
import { compatibility, POINT, FORMAT, signed } from '../../../plugins/source-sdk/protocol.js';
import { verifySource, provider, binding, loadSources, sourceLabels } from './runtime.js';

export function isSource(text) {
  try {return JSON.parse(text)?.format === FORMAT;} catch {return false;}
}
const access = (id,input) => input === 'linear.mcp' ? tr('Reads tasks and comments for the current Linear account. Vimber retains the credentials.')
  : input === 'outlook.flagged' ? tr('Syncs flagged mail in the chosen folder without downloading attachments. Vimber keeps the token private from the source script.')
  : input === 'feishu.my_tasks' ? tr('Reads only unfinished tasks assigned to this account. Chat messages are excluded. Vimber keeps the token private from the source script.')
  : input === 'snapshot' ? tr('Reads only local feeds/')+id+tr('.json. The script cannot access the network, terminal or other sources.')
  : tr('Uses bundled data only. The script cannot access the network, files or terminal.');

async function change(h,change,message) {
  await packageCall(h,'extension',{change});
  // Keep the focused task, editor and source chooser mounted across an update.
  h.sourcePackages = await loadSources(h);
  h.sourceError = '';
  await h.refresh();
  h.notice(message);
}

export function reviewSource(h,raw,updateId,connect=false) {
  const {manifest:m,code} = verifySource(raw,updateId);
  const {name,description} = sourceLabels(m);
  const {input,capabilities} = m.contributes[POINT];
  if (h.registry.plugins.some(p=>p.id===m.id)) throw Error(tr('Another plugin already uses this ID'));
  const old = h.sourcePackages?.find(s=>s.id===m.id);
  const upgrading = !!(old && !old.removed);
  const status = compatibility(m,provider(h));
  if (connect && (upgrading || status)) throw Error(status || tr('Source already installed. See Data sources.'));
  // Installing without its provider leaves a package dormant. Never displace
  // a working source with an incompatible revision.
  if (status && old?.active) throw Error(status+tr('. Current source kept'));
  const label = upgrading ? tr('Update source package') : tr('Install source');
  const credential = input==='outlook.flagged' ? tr('Microsoft Graph user access token') : tr('Feishu user access token');
  let installed=false;
  h.ask(label+' · '+name,
    connect ? `<section class="vp-intro">
      <strong>${tr('{0} Official signature verified · {1} v{2}', icon('shield'), esc(name), esc(m.version))}</strong>
      <p>${esc(description)}</p></section>
      <p class="vc-text">${tr('Connection requires a {0}. By default the token lasts until you quit.', credential)}</p>
      <p class="vc-sub">${tr('Sync starts only after you confirm. You can install now and connect later in Data sources.')}</p>`
    : `<section class="vp-intro"><strong>${esc(name)}</strong> <span class="vc-hash">${esc(upgrading && old.version ? 'v'+old.version+' → ' : '')}v${esc(m.version)}</span>
      <p>${esc(description)}</p>
      <p class="vc-sub">${tr('{0} · Work Station {1} · Tasks{2}{3}{4}', esc(m.id), esc(m.dependencies['work-station']), capabilities.includes('projects')?tr(', projects'):'', capabilities.includes('comments')?tr(', comments'):'', capabilities.includes('attachments')?tr(', attachment links'):'')}</p></section>
      <p class="vp-notice">${icon('shield')} ${signed(m.id)?tr('Official signature verified'):tr('Third-party source · Unverified publisher')}　${esc(access(m.id,input))}</p>
      <p class="vc-sub">${esc(status ? status+tr('. It will stay inactive after installation.') : upgrading ? tr('Keeps the current status. Connected sources will sync using the new version.') : tr('Connect in Work Station under Sources after installation. Nothing is dispatched automatically.'))}</p>`,
    connect ? tr('Install and continue ⌘↵') : label, async () => {
      const { sandbox } = await import('../packages/sandbox.js');
      const probe = sandbox();
      try {await probe.source(code);} finally {probe.stop();}
      await change(h,{action:'install',raw,expected:old?.revision ?? null},
        name+` ${tr('Done ·')}`+(upgrading?tr('Update'):tr('Install'))+(old?.enabled===false&&!old.removed?` ${tr('· Remains disabled')}`:''));
      installed=true;
    });
  // Wait for the installation dialog to release focus before asking for an account.
  if (connect) return new Promise(resolve=>h.dialog.addEventListener('close',()=>resolve(installed),{once:true}));
}

// Ship optional signed packages offline. They enter the ordinary installer
// only after selection, and never replace a locally updated or disabled copy.
export async function offerSource(h,id,enabled,stillSelected=()=>true) {
  const panel=h.panel;
  const pkg = id==='source-outlook' ? await import('../../../plugins/sources/source-outlook.vimber?raw')
    : id==='source-feishu' ? await import('../../../plugins/sources/source-feishu.vimber?raw') : null;
  if (!pkg) throw Error(tr('No such official source'));
  // Leaving the chooser with Esc does not change the active Work Station panel.
  if (!enabled() || !h.visible || panel!==h.panel || h.dialog.open || !stillSelected()) return false;
  const installed=await reviewSource(h,pkg.default,id,true);
  return installed && enabled() && h.visible && panel===h.panel;
}

export async function manageSource(h,op,id) {
  if (op==='folder') return h.rpc('openFolder',{folder:'feeds'});
  if (op==='install' || op==='update') {
    const panel=h.panel;
    const file=await h.host.invoke('choose_plugin_file',{bundle:true});
    if (!file || !h.visible || panel!==h.panel) return;
    if (!isSource(file.content)) throw Error(tr('Choose a Work Station source package (.vimber)'));
    return reviewSource(h,file.content,id);
  }
  const s = h.sourcePackages?.find(x=>x.id===id);
  if (!s) throw Error(tr('Source changed. Reload to continue.'));
  const b=binding(s);
  if (op==='toggle') {
    if (s.blocked && !s.enabled) throw Error(s.blocked);
    return change(h,{action:'enable',binding:b,enabled:!s.enabled},
      s.name+(s.enabled?` ${tr('Disabled · Existing sessions kept')}`:` ${tr('Enabled')}`));
  }
  const next = s.previous;
  const actions={
    remove:[tr('Uninstall source'),tr('Stops syncing and removes the source package. Assigned sessions and local cache stay. To remove credentials and task cache too, disconnect in Work Station first.')],
    restore:[tr('Restore bundled version'),tr('Use the version bundled with Vimber. Keep existing sessions and settings.')],
    rollback:[tr('Roll back to version ')+next?.version,next && (tr('The previous version restores the following access. ')+access(id,next.contributes[POINT].input))],
  };
  const [label,note] = actions[op] || [];
  if (!note) throw Error(tr('Action unavailable'));
  if (op==='rollback' && s.active && compatibility(next,provider(h))) throw Error(tr('Previous version incompatible with this Work Station release'));
  h.ask(label+' · '+s.name,'<p>'+esc(note)+'</p>',label,
    ()=>change(h,{action:op,binding:b},s.name+` ${tr('· Done ·')}`+label),op==='remove');
}

export function sourceCards(h) {
  if (h.sourceError) return `<p class="vc-text">${tr('Source load failed · {0}', esc(h.sourceError))}</p>`;
  if (!h.sourcePackages?.length || !h.official?.get('work-station')?.pack && h.sourcePackages.every(p=>p.bundled&&!p.overridden)) return '';
  return `<section class="vc-panel vp-sources"><div class="vc-row vc-wrap"><h2>${tr('{0} Work Station · Data sources', icon('layers',18))}</h2>
    <span class="vc-spacer"></span>${button('package-source-install',tr('Install source from file…'),'folder','outline')}</div>
    ${h.sourcePackages.map(p=>{
      const op=(key,label,glyph='',extra='')=>button('package-source-'+key,label,glyph,'quiet tight '+extra,`data-id="${esc(p.id)}"`);
      return `<div class="vc-row vc-wrap" data-extension="${esc(p.id)}">
        <strong>${esc(p.name)}</strong>
        <span class="vc-hash">${esc(p.version?'v'+p.version:'')} · ${esc(p.removed?tr('Uninstalled'):p.blocked||(p.enabled?tr('Enabled'):tr('Inactive')))}</span>
        <span class="vc-spacer"></span>${p.removed?'':[
          !p.broken && (!p.blocked||p.enabled) && op('toggle',p.enabled?tr('Disable'):tr('Enable')),
          op('update',tr('Update…'),'sync'),
          p.previous && op('rollback',tr('Roll back to v')+p.previous.version),
          op('remove',tr('Uninstall'),'trash','danger')].filter(Boolean).join('')}
        ${p.bundled&&(p.removed||p.broken||p.overridden)?op('restore',tr('Restore bundled version')):''}
      </div>`;
    }).join('')}</section>`;
}
