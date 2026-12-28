import { esc } from '../../ansi.js';
import { icon,button } from '../ui.js';
import { packageCall } from '../packages/catalog.js';
import { compatibility, POINT, FORMAT, signed } from '../../../plugins/source-sdk/protocol.js';
import { verifySource, provider, binding, loadSources } from './runtime.js';

export function isSource(text) {
  try {return JSON.parse(text)?.format === FORMAT;} catch {return false;}
}
const access = (id,input) => input === 'linear.mcp' ? '读取当前 Linear 账号的任务和评论。凭据由 Vimber 保管。'
  : input === 'outlook.flagged' ? '只同步指定文件夹的标旗邮件，不下载附件。令牌由 Vimber 保管，不会传给来源脚本。'
  : input === 'feishu.my_tasks' ? '只读当前账号负责的未完成任务，不读取聊天消息。令牌由 Vimber 保管，不会传给来源脚本。'
  : input === 'snapshot' ? '只读本机 feeds/'+id+'.json。脚本没有网络、终端和其他来源的访问权。'
  : '只使用包内数据。脚本没有网络、文件或终端访问权。';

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
  const {input,capabilities} = m.contributes[POINT];
  if (h.registry.plugins.some(p=>p.id===m.id)) throw Error('该标识已被其他插件使用');
  const old = h.sourcePackages?.find(s=>s.id===m.id);
  const upgrading = !!(old && !old.removed);
  const status = compatibility(m,provider(h));
  if (connect && (upgrading || status)) throw Error(status || '来源已安装，请返回数据来源查看');
  // Installing without its provider leaves a package dormant. Never displace
  // a working source with an incompatible revision.
  if (status && old?.active) throw Error(status+'，当前来源保留');
  const label = upgrading ? '更新来源' : '安装来源';
  const credential = input==='outlook.flagged' ? 'Microsoft Graph 用户访问令牌' : '飞书用户访问令牌';
  let installed=false;
  h.ask(label+' · '+m.name,
    connect ? `<section class="vp-intro">
      <strong>${icon('shield')} 已核验官方签名 · ${esc(m.name)} v${esc(m.version)}</strong>
      <p>${esc(m.description)}</p></section>
      <p class="vc-text">连接时需要 ${credential}。默认只在本次运行期间使用令牌。</p>
      <p class="vc-sub">确认连接后才会同步。也可以先安装，稍后在「数据来源」中连接。</p>`
    : `<section class="vp-intro"><strong>${esc(m.name)}</strong> <span class="vc-hash">${esc(upgrading && old.version ? 'v'+old.version+' → ' : '')}v${esc(m.version)}</span>
      <p>${esc(m.description)}</p>
      <p class="vc-sub">${esc(m.id)} · Work Station ${esc(m.dependencies['work-station'])} · 任务${capabilities.includes('projects')?'、项目':''}${capabilities.includes('comments')?'、评论':''}${capabilities.includes('attachments')?'、附件链接':''}</p></section>
      <p class="vp-notice">${icon('shield')} ${signed(m.id)?'已核验官方签名':'第三方来源 · 未核验发布者'}　${esc(access(m.id,input))}</p>
      <p class="vc-sub">${esc(status ? status+'，安装后暂不运行。' : upgrading ? '保留启用状态。已连接的来源将使用新版同步。' : '安装后在 Work Station 的「来源」中连接。不会自动派发。')}</p>`,
    connect ? '安装并继续 ⌘↵' : label, async () => {
      const { sandbox } = await import('../packages/sandbox.js');
      const probe = sandbox();
      try {await probe.source(code);} finally {probe.stop();}
      await change(h,{action:'install',raw,expected:old?.revision ?? null},
        m.name+' 已'+(upgrading?'更新':'安装')+(old?.enabled===false&&!old.removed?' · 仍为停用状态':''));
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
  if (!pkg) throw Error('没有这项官方来源');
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
    if (!isSource(file.content)) throw Error('请选择工作台来源包（.vimber）');
    return reviewSource(h,file.content,id);
  }
  const s = h.sourcePackages?.find(x=>x.id===id);
  if (!s) throw Error('来源已变更，请重新加载');
  const b=binding(s);
  if (op==='toggle') {
    if (s.blocked && !s.enabled) throw Error(s.blocked);
    return change(h,{action:'enable',binding:b,enabled:!s.enabled},
      s.name+(s.enabled?' 已停用 · 现有会话会保留':' 已启用'));
  }
  const next = s.previous;
  const actions={
    remove:['卸载来源','停止同步并移除来源包。保留已派发的会话和本机缓存。若要同时移除来源授权和任务缓存，请先在工作台断开。'],
    restore:['恢复随附版','使用随 Vimber 安装的版本，保留已有会话和配置。'],
    rollback:['回退到 v'+next?.version,next && ('上一个版本将恢复以下访问范围。'+access(id,next.contributes[POINT].input))],
  };
  const [label,note] = actions[op] || [];
  if (!note) throw Error('该操作不可用');
  if (op==='rollback' && s.active && compatibility(next,provider(h))) throw Error('上个版本与当前 Work Station 不兼容');
  h.ask(label+' · '+s.name,'<p>'+esc(note)+'</p>',label,
    ()=>change(h,{action:op,binding:b},s.name+' · 已'+label),op==='remove');
}

export function sourceCards(h) {
  if (h.sourceError) return `<p class="vc-text">来源加载失败 · ${esc(h.sourceError)}</p>`;
  if (!h.sourcePackages?.length || !h.official?.get('work-station')?.pack && h.sourcePackages.every(p=>p.bundled&&!p.overridden)) return '';
  return `<section class="vc-panel vp-sources"><div class="vc-row vc-wrap"><h2>${icon('layers',18)} Work Station · 数据来源</h2>
    <span class="vc-spacer"></span>${button('package-source-install','从文件安装来源…','folder','outline')}</div>
    ${h.sourcePackages.map(p=>{
      const op=(key,label,glyph='',extra='')=>button('package-source-'+key,label,glyph,'quiet tight '+extra,`data-id="${esc(p.id)}"`);
      return `<div class="vc-row vc-wrap" data-extension="${esc(p.id)}">
        <strong>${esc(p.name)}</strong>
        <span class="vc-hash">${esc(p.version?'v'+p.version:'')} · ${esc(p.removed?'已卸载':p.blocked||(p.enabled?'已启用':'已停用'))}</span>
        <span class="vc-spacer"></span>${p.removed?'':[
          !p.broken && (!p.blocked||p.enabled) && op('toggle',p.enabled?'停用':'启用'),
          op('update','更新…','sync'),
          p.previous && op('rollback','回退 v'+p.previous.version),
          op('remove','卸载','trash','danger')].filter(Boolean).join('')}
        ${p.bundled&&(p.removed||p.broken||p.overridden)?op('restore','恢复随附版'):''}
      </div>`;
    }).join('')}</section>`;
}
