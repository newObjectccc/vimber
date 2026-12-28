import { esc } from '../../ansi.js';
import { keyHint, keymap } from '../../bindings/runtime.js';
import { compile, menuTitle } from '../../bindings/map.js';
import { catalog as keyCatalog } from '../../bindings/catalog.js';
import { button, block, check, icon, key } from '../ui.js';
import { packageCall, reference, previewInstall } from './catalog.js';
import { capabilities, needsSessions, validateGrants } from './manifest.js';

// Compile the same user mappings as the live dispatcher, including mappings
// for plugins that have never been installed or are currently disabled.
export function checkedShortcut(p, active, agents, bindings = keymap) {
  const plugins = [...active.filter(item => item.id !== p.id), p];
  const preview = compile(keyCatalog(agents, plugins), bindings);
  if (preview.errors.length) throw Error('插件快捷键不可用 · ' + preview.errors[0]);
  return preview.label('plugin.' + p.id, true, '');
}

export function packageCard(p) {
  const attr = `data-id="${esc(p.id)}"`;
  const shortcut = keyHint('plugin.' + p.id,p.keys.open?.replace('<Space>',menuTitle(keymap) + ' ') || '');
  return `<section class="vc-panel vp-package" data-package="${esc(p.id)}">
    <div class="vc-row vc-wrap">
      <h2>${icon(p.view.icon,18)} ${esc(p.view.title)}</h2><span class="vc-hash">v${esc(p.version)} · 独立插件</span>
      <span class="vc-spacer"></span>
      ${p.enabled ? button('open-plugin','打开','right','quiet',attr) : '<span class="vc-sub">已停用</span>'}
      ${button('package-toggle',p.enabled ? '停用' : '启用','','outline',attr)}
    </div>
    <p class="vc-text">${esc(p.description)}</p>
    <div class="vc-row vc-wrap"><span class="vc-hash">${esc(p.id)}</span> ${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}
      <span class="vc-spacer"></span>
      ${button('package-permissions','权限 ' + p.package.grants.length + '/' + p.permissions.length,'shield','quiet tight',attr)}
      ${button('package-update','更新…','sync','quiet tight',attr)}
      ${button('package-remove','卸载','trash','quiet tight danger',attr)}
    </div>
    ${block('插件清单',`<pre class="vc-code">${esc(JSON.stringify({ ...p.spec, enabled:undefined, package:undefined }, null, 2))}</pre>`)}
  </section>`;
}

export function sampleCards(plugins, samples = []) {
  return samples.filter(s => !plugins.some(p => p.id === s.manifest.id)).map(({manifest:m}) =>
    `<section class="vp-sample vc-row vc-wrap"><div class="vp-mark">${icon(m.view.icon,22)}</div>
      <div class="vp-sample-copy"><strong>体验独立插件 · ${esc(m.view.title)}</strong><p>${esc(m.description)}</p></div>
      ${button('package-sample','查看并安装','plus','outline',`data-id="${esc(m.id)}"`)}
    </section>`).join('');
}

function grantFields(p, selected) {
  if (!p.permissions.length) return '<p class="vc-text">这个插件不申请任何权限。</p>';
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
  const note = p.permissions.includes('storage') ? '撤销存储权限后，已有偏好会保留至卸载。' : '';
  h.ask('管理权限 · ' + p.view.title,
    `<p class="vc-sub">${esc(p.id)}　v${esc(p.version)}　保存后立即生效。${note}</p>` +
    grantFields(p,p.package.grants), '保存权限', form => apply(h,'settings',{
      ...reference(p), enabled:p.enabled, grants:validateGrants(p.permissions, form.getAll('grant')),
    }, '权限已更新'));
  connectDependencies(h.dialog);
}

export function reviewPackage(h, source, updateId) {
  const { bundle, panel:p, prior } = previewInstall(h.files, h.switches, source);
  if (updateId && updateId !== p.id) throw Error('请选择与当前插件标识 ' + updateId + ' 一致的安装包');
  const shortcut = checkedShortcut(p,h.registry.active,h.agents);
  const version = prior ? `v${prior.version} → v${p.version}` : 'v' + p.version;
  const title = prior ? '确认更新插件' : '安装独立插件';
  const explain = prior ? '将替换现有代码，保留启用状态与本地偏好。更新需要重新授权。' :
    '请核对插件来源。权限均可选，未勾选的内容不会提供给插件。';
  h.ask(title,
    `<section class="vp-intro">
      <div class="vc-row vc-wrap">${icon(p.view.icon,20)} <strong>${esc(p.view.title)}</strong><span class="vc-hash">${esc(version)}</span></div>
      <p class="vc-sub">${esc(p.id)}　${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}</p>
      <p>${esc(p.description)}</p></section>
      <p class="vp-notice">${explain}</p>` +
      grantFields(p,[]) +
      `<p class="vc-sub">打开时才运行脚本。你可以随时在插件管理中更改权限或卸载。</p>`,
    prior ? '更新插件' : '安装插件', form => apply(h,'install',{
      bundle, grants:validateGrants(p.permissions, form.getAll('grant')), expected:prior?.package.revision || null,
    }, (prior ? '已更新 ' : '已安装 ') + p.view.title + (prior?.enabled === false ? ' · 仍为停用状态' : ' · :' + p.command + ' 打开'), p));
  connectDependencies(h.dialog);
}

export async function managePackage(h, op, id) {
  const p = h.registry.plugins.find(p => p.id === id && p.package);
  if (op === 'package-install' || op === 'package-update') {
    const file = await h.host.invoke('choose_plugin_file',{bundle:true});
    if (file && h.panel === 'manager') reviewPackage(h,file.content,id);
  } else if (op === 'package-sample') {
    reviewPackage(h,JSON.stringify(h.views.samples.find(s => s.manifest.id === id)));
  } else if (!p) {
    throw Error('插件已变更，请重新加载');
  } else if (op === 'package-permissions') {
    editPermissions(h,p);
  } else if (op === 'package-toggle') {
    await apply(h,'settings',{ ...reference(p),enabled:!p.enabled,grants:p.package.grants }, p.enabled ? '已停用，偏好已保留' : '已启用 ' + p.view.title, !p.enabled && p);
  } else if (op === 'package-remove') {
    h.ask('卸载「' + p.view.title + '」？',
      `<p>将删除插件 ${esc(p.id)}、已授权限和该插件保存的偏好。你的项目与会话会保留。</p>`,
      '卸载插件',() => apply(h,'remove',reference(p),'已卸载 ' + p.view.title),true);
  }
}
