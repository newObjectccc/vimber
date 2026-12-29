import { tr } from '../../i18n.js';
import { esc } from '../../ansi.js';
import { keyHint, keymap } from '../../bindings/runtime.js';
import { menuTitle } from '../../bindings/map.js';
import { button, block, check, icon, key } from '../ui.js';
import { packageCall, reference, previewInstall } from './catalog.js';
import { capabilities, needsSessions, validateGrants, panelLabels } from './manifest.js';

import { checkedShortcut } from '../shortcuts.js';
import { isDriver } from '../official/catalog.js';
import { reviewDriver } from '../official/manager.js';
import { isSource, reviewSource, manageSource } from '../sources/manager.js';
export { checkedShortcut };

export function packageCard(p) {
  const attr = `data-id="${esc(p.id)}"`;
  const shortcut = keyHint('plugin.' + p.id,p.keys.open?.replace('<Space>',menuTitle(keymap) + ' ') || '');
  return `<section class="vc-panel vp-package" data-package="${esc(p.id)}">
    <div class="vc-row vc-wrap">
      <h2>${icon(p.view.icon,18)} ${esc(p.view.title)}</h2><span class="vc-hash">${tr('v{0} · Standalone plugin', esc(p.version))}</span>
      <span class="vc-spacer"></span>
      ${p.enabled ? button('open-plugin',tr('Open'),'right','quiet',attr) : `<span class="vc-sub">${tr('Inactive')}</span>`}
      ${button('package-toggle',p.enabled ? tr('Disable') : tr('Enable'),'','outline',attr)}
    </div>
    <p class="vc-text">${esc(p.description)}</p>
    <div class="vc-row vc-wrap"><span class="vc-hash">${esc(p.id)}</span> ${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}
      <span class="vc-spacer"></span>
      ${button('package-permissions',`${tr('Permissions')} ` + p.package.grants.length + '/' + p.permissions.length,'shield','quiet tight',attr)}
      ${button('package-update',tr('Update…'),'sync','quiet tight',attr)}
      ${button('package-remove',tr('Uninstall'),'trash','quiet tight danger',attr)}
    </div>
    ${block(tr('Plugin manifest'),`<pre class="vc-code">${esc(JSON.stringify({ ...p.spec, enabled:undefined, package:undefined }, null, 2))}</pre>`)}
  </section>`;
}

export function sampleCards(plugins, samples = []) {
  return samples.filter(s => !plugins.some(p => p.id === s.manifest.id)).map(({manifest:m}) =>
    `<section class="vp-sample vc-row vc-wrap"><div class="vp-mark">${icon(m.view.icon,22)}</div>
      <div class="vp-sample-copy"><strong>${tr('Try a standalone plugin · {0}', esc(panelLabels(m).title))}</strong><p>${esc(panelLabels(m).description)}</p></div>
      ${button('package-sample',tr('Review and install'),'plus','outline',`data-id="${esc(m.id)}"`)}
    </section>`).join('');
}

function grantFields(p, selected) {
  if (!p.permissions.length) return `<p class="vc-text">${tr('This plugin requests no permissions.')}</p>`;
  return `<div class="vp-grants">
    ${p.permissions.map(k => {
      const [title, detail] = capabilities[k];
      return `<label class="vp-grant"><input type="checkbox" name="grant" value="${k}"${check(selected.includes(k))}>
        <span><strong>${title}</strong><small>${detail}</small>
          ${k === 'network.read' ? p.endpoints.map(url => `<code>${esc(url)}</code>`).join('') : ''}</span></label>`;
    }).join('')}
  </div>`;
}

function connectDependencies(dialog) {
  const read = dialog.querySelector('input[value="sessions.read"]');
  if (!read) return;
  const refresh = () => {
    for (const input of dialog.querySelectorAll('input[name=grant]')) {
      if (!needsSessions.includes(input.value)) continue;
      input.disabled = !read.checked;
      if (input.disabled) input.checked = false;
    }
  };
  read.addEventListener('change',refresh);
  refresh();
}

async function apply(h, op, args, message, enabling) {
  if (op === 'install') {
    const { sandbox } = await import('./sandbox.js');
    const probe = sandbox();
    try { await probe.start(args.bundle.code, true); }
    finally { probe.stop(); }
  }
  if (enabling) checkedShortcut(enabling,h.registry.active,h.agents);
  await packageCall(h,op,args);
  await h.reload();
  if (op === 'install' && h.panel === 'manager') {
    const id = args.bundle.manifest.id;
    const item = [...h.page.querySelectorAll('[data-package]')].find(el => el.dataset.package === id);
    item?.scrollIntoView({ block:'nearest' });
  }
  h.notice(message);
}

export function editPermissions(h, p) {
  const note = p.permissions.includes('storage') ? tr('Revoking storage access keeps existing preferences until you uninstall.') : '';
  h.ask(`${tr('Manage permissions ·')} ` + p.view.title,
    `<p class="vc-sub">${tr('{0}　v{1}　Takes effect on save. {2}', esc(p.id), esc(p.version), note)}</p>` +
    grantFields(p,p.package.grants), tr('Save permissions'), form => apply(h,'settings',{
      ...reference(p), enabled:p.enabled, grants:validateGrants(p.permissions, form.getAll('grant')),
    }, tr('Permissions updated')));
  connectDependencies(h.dialog);
}

export function reviewPackage(h, source, updateId) {
  const { bundle, panel:p, prior } = previewInstall(h.files, h.switches, source);
  if (updateId && updateId !== p.id) throw Error(`${tr('Choose a package with the plugin ID')} ` + updateId + ` ${tr('to match this installation')}`);
  const shortcut = checkedShortcut(p,h.registry.active,h.agents);
  const version = prior ? `v${prior.version} → v${p.version}` : 'v' + p.version;
  const title = prior ? tr('Confirm plugin update') : tr('Install standalone plugin');
  const explain = prior ? tr('Replaces code and keeps enabled status and local preferences. Reauthorize permissions when updating.') :
    tr('Verify the source. All permissions are optional. Unchecked information stays private.');
  h.ask(title,
    `<section class="vp-intro">
      <div class="vc-row vc-wrap">${icon(p.view.icon,20)} <strong>${esc(p.view.title)}</strong><span class="vc-hash">${esc(version)}</span></div>
      <p class="vc-sub">${esc(p.id)}　${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}</p>
      <p>${esc(p.description)}</p></section>
      <p class="vp-notice">${explain}</p>` +
      grantFields(p,[]) +
      `<p class="vc-sub">${tr('The script runs only when opened. Change permissions or uninstall at any time from the plugin manager.')}</p>`,
    prior ? tr('Update plugin') : tr('Install plugin'), form => apply(h,'install',{
      bundle, grants:validateGrants(p.permissions, form.getAll('grant')), expected:prior?.package.revision || null,
    }, (prior ? `${tr('Updated permissions for')} ` : `${tr('Installed')} `) + p.view.title + (prior?.enabled === false ? ` ${tr('· Remains disabled')}` : ' · :' + p.command + ` ${tr('Open')}`), p));
  connectDependencies(h.dialog);
}

export async function managePackage(h, op, id) {
  if (op.startsWith('package-source-')) return manageSource(h,op.slice(15),id);
  const p = h.registry.plugins.find(p => p.id === id && p.package);
  if (op === 'package-install' || op === 'package-update') {
    const file = await h.host.invoke('choose_plugin_file',{bundle:true});
    if (file && h.panel === 'manager') {
      if (isSource(file.content)) {
        if (id) throw Error(tr('Choose a package for the current panel'));
        reviewSource(h,file.content);
      } else if (isDriver(file.content)) reviewDriver(h,file.content,id);
      else reviewPackage(h,file.content,id);
    }
  } else if (op === 'package-sample') {
    reviewPackage(h,JSON.stringify(h.views.samples.find(s => s.manifest.id === id)));
  } else if (!p) {
    throw Error(tr('Plugin changed. Reload to continue.'));
  } else if (op === 'package-permissions') {
    editPermissions(h,p);
  } else if (op === 'package-toggle') {
    await apply(h,'settings',{ ...reference(p),enabled:!p.enabled,grants:p.package.grants }, p.enabled ? tr('Disabled. Preferences kept.') : `${tr('Enabled')} ` + p.view.title, !p.enabled && p);
  } else if (op === 'package-remove') {
    h.ask(tr('Uninstall “') + p.view.title + tr('”?'),
      `<p>${tr('Removes plugin {0}, its permissions and saved preferences. Projects and sessions are kept.', esc(p.id))}</p>`,
      tr('Uninstall plugin'),() => apply(h,'remove',reference(p),`${tr('Uninstalled')} ` + p.view.title),true);
  }
}
