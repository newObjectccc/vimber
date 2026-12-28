import { esc } from '../../ansi.js';
import { button, icon, key } from '../ui.js';
import { slotFor } from '../contributions.js';
import { driverCall, previewDriver, verifyDriver } from './catalog.js';
import { checkedShortcut } from '../shortcuts.js';
import { checkUpdates, driverBusy, installDriver, compareVersions } from './updates.js';
import { check, time } from '../ui.js';

const detail = {
  workflow:'可以读取 Linear 任务、编辑项目文档，并按你的操作启动和管理 Agent 会话。',
  repository:'可以查看工作区改动，并按你的操作暂存、提交、切换分支和同步远端。',
};

export function driverActions(state, attrs) {
  if (!state?.pack) return '';
  const {pinned, queued} = state.updates;
  return button('driver-source', '更新源', 'layers','quiet tight',attrs) +
    button('driver-pin',pinned ? '解除锁定' : '锁定','pin','quiet tight',attrs) +
    (!pinned && !queued ? button('package-update','从文件更新…','pull','quiet tight',attrs) : '') +
    (state.previous && !queued && !pinned ? button('driver-back','回退 v'+state.previous,'back','quiet tight',attrs) : '') +
    (!pinned && !queued && state.content && state.defaultPack ? button('driver-restore','恢复随附版 v' + state.defaultPack.version,'','quiet tight',attrs) : '') +
    button('driver-remove','卸载','trash','quiet tight danger',attrs);
}

export function updateStrip(s,attrs) {
  const { repo, automatic, pinned, queued } = s.updates;
  const { offer } = s;
  const note = pinned ? '已锁定 v'+s.pack.version : queued ? '待空闲时更新至 v'+(s.queued || '?') :
    offer ? '可更新至 v'+offer.pack.version : s.checked && !s.updateError ? '未发现新版' : '';
  const info = [offer?.source || repo || '本机更新目录', automatic ? '自动检查' : '手动检查',
    s.checked ? time(s.checked) : ''].filter(Boolean).map(esc).join(' · ');
  return `<div class="vc-row vc-wrap vu-source" role="status">
      ${note ? '<strong>'+esc(note)+'</strong>' : ''}<span class="vc-sub">${info}</span>
      <span class="vc-spacer"></span>${queued ? button('driver-cancel','取消待更新','x','outline tight',attrs) :
        offer ? button('driver-update','查看更新','pull','primary tight',attrs) : ''}
    </div>${s.queueError || s.updateError ? '<p class="vc-sub vu-warning">'+esc(s.queueError || s.updateError)+'</p>' : ''}`;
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
  const direction = compareVersions(next.version,prior.version);
  return direction === 0 ? '重新安装' : direction < 0 ? '回退' : '更新';
}

export function reviewDriver(h, source, updateId, restore = false, rollback = false) {
  const pack = verifyDriver(source,updateId);
  const { id } = pack;
  const state = h.official.get(id);
  if (!state) throw Error('官方插件目录不可用，请重新加载后再试');
  if (state.updates?.pinned) throw Error('当前版本已锁定，请在插件管理里先解除锁定');
  const p = previewDriver(h,pack);
  const shortcut = checkedShortcut(p,h.registry.active,h.agents);
  const prior = state.pack;
  const label = restore && prior ? '恢复随附版' : operation(prior,pack);
  const defer = prior && driverBusy(h,id);
  const canQueue = label === '更新' && !restore && !rollback;
  if (defer && !canQueue) throw Error('插件正在处理任务，请在流程结束后重试');
  const version = (prior ? 'v' + prior.version + ' → ' : '') + 'v' + pack.version;
  h.ask(label + ' · ' + slotFor(id).title,
    `<section class="vp-intro">
      <div class="vc-row vc-wrap">${icon(p.view.icon,20)} <strong>${esc(p.view.title)}</strong>
        <span class="vc-hash">${esc(version)}</span></div>
      <p class="vc-sub">${esc(id)}　${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}</p>
      <p>${detail[pack.service]}</p>
      ${typeof pack.changes === 'string' ? '<p class="vu-changes">'+esc(pack.changes.slice(0,1800))+'</p>' : ''}
      ${pack.mcp && !prior?.mcp ? '<p>新增可选的 MCP 工具，需单独授权。安装不会开启值班。</p>' : ''}
      ${rollback ? '<p>回退后将锁定这个版本。</p>' : ''}
      ${defer ? '<p>仍有流程在运行。确认后会保存此包，等流程结束并离开插件页面后安装。</p>' : ''}
      </section>
      <p class="vp-notice">${icon('shield')} 已验证发布者签名。此插件与 Vimber 在同一窗口中运行，具有和主程序相同的访问权限。</p>
      <p class="vc-sub">已有项目、会话和个人配置均会保留。${p.enabled ? '确认后立即可用。' : '安装后仍为停用状态。'}</p>`,
    defer ? '空闲后更新' : rollback ? '回退并锁定' : label,async () => {
      if (defer || canQueue && driverBusy(h,id)) {
        await driverCall(h,'queue',{id,expected:state.revision,content:source});
        await h.reload();h.notice('已安排在当前流程结束后更新，可随时取消');return;
      }
      const result = await installDriver(h,state,source,rollback ? 'rollback' : restore ? 'restore' : 'install');
      h.notice('已' + label + ' ' + p.view.title + ' v' + pack.version + (result.enabled ? ' · :' + result.command + ' 打开' : ' · 已停用'));
    },label === '回退');
}

export function manageDriver(h,op,id) {
  if (op === 'driver-check') { void checkUpdates(h,true); return; }
  const state = h.official.get(id);
  if (!state) throw Error('插件已变更，请重新加载');
  const {repo,automatic,pinned,previous,queued} = state.updates;
  const configure = async options => {
    await driverCall(h,'configure',{id,expected:state.revision,repo,automatic,pinned,...options});
    await h.reload();
    if (!options.pinned) void checkUpdates(h, true);
  };
  if (op === 'driver-source') {
    return h.ask('更新源 · '+slotFor(id).title,`
      <label class="vu-repo">GitHub 公开仓库<input name="repo" autocomplete="off" value="${esc(repo)}" placeholder="作者/仓库"></label>
      <p class="vc-sub">留空只检查本机目录和随附版。只接受原发布者签名的正式发行包。</p>
      <p class="vc-sub">${esc(h.host.tilde(h.host.home))}/plugin-updates/${esc(id)}.vimber</p>
      <label class="vc-row"><input type="checkbox" name="automatic"${check(automatic)}> 启动时和每 6 小时检查一次</label>
      ${queued ? '<p>保存后会取消待更新。</p>' : ''}`,'保存',v => configure({repo:v.get('repo'),automatic:v.has('automatic')}));
  }
  if (op === 'driver-pin') {
    if (queued) throw Error('请先取消待更新');
    return configure({pinned:!pinned});
  }
  if (op === 'driver-update' && state.offer) return reviewDriver(h,state.offer.content,id);
  if (op === 'driver-back' && previous) return reviewDriver(h,previous,id,false,true);
  if (op === 'driver-cancel') return driverCall(h,'queue',{id,expected:state.revision,content:null}).then(() => h.reload());
  if (op === 'driver-restore') return reviewDriver(h,state.bundled,id,true);
  if (op !== 'driver-remove') return;
  const title = slotFor(id).title;
  const restore = state.defaultPack ? '可从插件管理重新安装随附版本。' : '以后可用签名包重新安装。';
  h.ask('卸载「' + title + '」？',
    `<p>将移除插件入口、快捷键和本地安装包。项目、会话和个人配置会保留，正在执行的任务不会停止。</p>${id==='work-station' ? '<p>AI 值班将暂停，重新安装后需手动恢复。</p>' : ''}<p class="vc-sub">${restore}</p>`,
    '卸载插件',async () => {
      await h.officialDrivers?.get(id)?.driver.pauseBackground?.();
      await driverCall(h,'remove',{id,expected:state.revision});
      await h.reload();
      h.notice('已卸载 ' + title + ' · 会话和配置已保留');
    },true);
}
