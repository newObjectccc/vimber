import { esc } from '../../ansi.js';
import { button, icon, key } from '../ui.js';
import { slotFor } from '../contributions.js';
import { driverCall, previewDriver, verifyDriver } from './catalog.js';
import { checkedShortcut } from '../shortcuts.js';

const detail = {
  workflow:'可以读取 Linear 任务、编辑项目文档，并按你的操作启动和管理 Agent 会话。',
  repository:'可以查看工作区改动，并按你的操作暂存、提交、切换分支和同步远端。',
};

export function driverActions(state, attrs) {
  if (!state?.pack) return '';
  return button('package-update','更新…','sync','quiet tight',attrs) +
    (state.content && state.defaultPack ? button('driver-restore','恢复随附版 v' + state.defaultPack.version,'','quiet tight',attrs) : '') +
    button('driver-remove','卸载','trash','quiet tight danger',attrs);
}

export function availableDrivers(h) {
  return [...(h.official?.values() || [])].map(state => {
    const { id, defaultPack, content, error } = state;
    if (h.registry.plugins.some(p => p.builtin && p.id === id)) return '';
    const slot = slotFor(id), attrs = `data-id="${esc(id)}"`;
    const note = defaultPack ? '随附版本 v' + defaultPack.version : '未安装';
    return `<section class="vc-panel vc-row vc-wrap" data-driver-available="${esc(id)}">
      <div class="vp-sample-copy">
        <div class="vc-row vc-wrap"><h2>${icon(slot.icon,18)} ${esc(slot.title)}</h2><span class="vc-hash">${esc(note)}</span></div>
        <p>${esc(slot.description)}</p>
      </div>
      ${error || content ? button('driver-remove','移除','trash','quiet tight danger',attrs) : ''}
      ${defaultPack ? button('driver-restore','重新安装','plus','outline',attrs) : button('package-update','选择安装包…','pull','outline',attrs)}
    </section>`;
  }).join('');
}

function operation(prior, next) {
  if (!prior) return '安装';
  const a = prior.version.split('.').map(Number), b = next.version.split('.').map(Number);
  const index = a.findIndex((v,i) => v !== b[i]);
  return index < 0 ? '重新安装' : a[index] > b[index] ? '回退' : '更新';
}

export function reviewDriver(h, source, updateId, restore = false) {
  const pack = verifyDriver(source,updateId);
  const { id } = pack;
  const state = h.official.get(id);
  if (!state) throw Error('官方插件目录不可用，请重新加载后再试');
  const p = previewDriver(h,pack);
  const shortcut = checkedShortcut(p,h.registry.active,h.agents);
  const prior = state.pack;
  const label = restore && prior ? '恢复随附版' : operation(prior,pack);
  const version = (prior ? 'v' + prior.version + ' → ' : '') + 'v' + pack.version;
  h.ask(label + ' · ' + slotFor(id).title,
    `<section class="vp-intro">
      <div class="vc-row vc-wrap">${icon(p.view.icon,20)} <strong>${esc(p.view.title)}</strong>
        <span class="vc-hash">${esc(version)}</span></div>
      <p class="vc-sub">${esc(id)}　${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}</p>
      <p>${detail[pack.service]}</p></section>
      <p class="vp-notice">${icon('shield')} 已验证发布者签名。此插件与 Vimber 在同一窗口中运行，具有和主程序相同的访问权限。</p>
      <p class="vc-sub">已有项目、会话和个人配置均会保留。${p.enabled ? '确认后立即可用。' : '安装后仍为停用状态。'}</p>`,
    label,async () => {
      const { probe } = await import('./runtime.js');
      if (p.enabled) await probe(h,pack);
      await driverCall(h,restore ? 'restore' : 'install',{
        id,expected:state.revision, ...(!restore && {content:source}),
      });
      await h.reload();
      const result = h.registry.plugins.find(item => item.builtin && item.id === id);
      if (!result) throw Error('插件加载失败，请在插件管理中检查状态');
      h.page.querySelector(`[data-driver="${id}"]`)?.scrollIntoView({ block:'nearest' });
      h.notice('已' + label + ' ' + p.view.title + ' v' + pack.version + (result.enabled ? ' · :' + result.command + ' 打开' : ' · 已停用'));
    },label === '回退');
}

export function manageDriver(h,op,id) {
  const state = h.official.get(id);
  if (!state) throw Error('插件已变更，请重新加载');
  if (op === 'driver-restore') return reviewDriver(h,state.bundled,id,true);
  if (op !== 'driver-remove') return;
  const title = slotFor(id).title;
  const restore = state.defaultPack ? '可从插件管理重新安装随附版本。' : '以后可用签名包重新安装。';
  h.ask('卸载「' + title + '」？',
    `<p>将移除插件入口、快捷键和本地安装包。项目、会话和个人配置会保留，正在执行的任务不会停止。</p><p class="vc-sub">${restore}</p>`,
    '卸载插件',async () => {
      await driverCall(h,'remove',{id,expected:state.revision});
      await h.reload();
      h.notice('已卸载 ' + title + ' · 会话和配置已保留');
    },true);
}
