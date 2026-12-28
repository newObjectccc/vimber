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

const information = {
  'linear.mine': {
    what: '分派给我的未关闭 Issue',
    credential: 'Linear 只读 API Key 或 OAuth Access Token',
    hint: '使用 lin_api_ 开头的个人 API Key，或粘贴 OAuth 访问令牌。仅查询当前组织，按团队代号匹配工作区。',
  },
  'outlook.flagged': {
    what: '指定邮件文件夹里带旗标的邮件',
    credential: 'Microsoft Graph 用户访问令牌',
    hint: '需要委托权限 User.Read 和 Mail.Read。只保存加旗标邮件的主题、正文预览和引用，不下载附件。大邮箱分批同步。',
  },
  'feishu.my_tasks': {
    what: '我负责的未完成任务',
    credential: '飞书 user_access_token',
    hint: '需要 task:task:read 权限。仅同步任务中心「我负责的」，不读取群消息，也不使用应用身份令牌。',
  },
};

const pageTop = (title, glyph, sub, buttons) => `<header class="vc-head vp-head">
  <h1>${icon(glyph, 20)}${title}</h1><span class="vc-head-note">${sub}</span>
  <span class="vc-spacer"></span>${buttons}${small('close', '返回 · ' + binding('station.back'), 'x')}</header>`;

export function manager(h) {
  const { plugins, issues } = h.registry;
  const pending = h.real.runs.filter(r => !closed(r) && !h.registry.active.some(p => p.id === r.plugin));
  const top = pageTop('插件管理', 'plugin', h.registry.active.length + ' 个已启用',
    button('folder', '插件目录', 'folder', 'quiet', 'data-folder="plugins"') + button('reload', '重新加载', 'sync', 'outline') +
    (plugins.some(canDerive) ? button('derive', '创建派生插件', 'plus', 'outline') : '') +
    button('package-install', '安装插件…', 'pull', 'primary'));
  return top + `<main class="vc-page-body" data-scroll="manager"><div class="vc-content">
    ${h.official?.size ? `<div class="vc-row vc-wrap vu-top">
      ${button('driver-check',h.checking ? '检查中…' : '检查更新','sync','outline tight',h.checking ? 'disabled' : '')} ${key('u')}
      <span class="vc-sub">官方插件 · 只检查，确认后安装</span><span class="vc-spacer"></span>
      ${button('folder','本机更新目录','folder','quiet tight','data-folder="plugin-updates"')}</div>` : ''}
    ${h.error ? errorBox(h.error) : ''}
    ${h.menuError ? errorBox('系统插件菜单暂不可用，仍可使用侧栏或命令。' + h.menuError) : ''}
    ${issues.map(i => errorBox(i.file + ' · ' + i.message)).join('')}
    ${pending.length ? `<section class="vc-panel"><h2>停用或移除后仍在进行的流程</h2>
      ${pending.map(r => `<div class="vc-row vc-managed-run"><span class="vc-status ${badge(r)}">${phaseName[r.phase]}</span>
        <span class="vc-trunc">${esc(r.inputs[0].title)}</span><span class="vc-spacer"></span>
        ${button('manage-run', '查看流程', 'flow', 'outline tight', `data-id="${esc(r.id)}"`)}</div>`).join('')}</section>` : ''}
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
          <span class="vc-hash">v${esc(state?.pack?.version || p.version)} · ${state ? '官方插件' + (state.content ? '' : ' · 随附') : '本地'}</span>
          <span class="vc-spacer"></span>
          ${p.enabled ? button('open-plugin', '打开', 'right', 'quiet', attr) : '<span class="vc-sub">已停用</span>'}
          ${button('toggle', p.enabled ? '停用' : '启用', '', 'outline', attr)}
        </div>
        <p class="vc-text">${esc(slot && p.view.kind === slot.kind ? slot.description : p.file)}</p>
        ${state ? updateStrip(state,attr) : ''}
        ${p.parent ? `<p class="vc-sub">继承自 ${esc(p.parent)}</p>` : ''}
        <div class="vc-row vc-wrap">${key(':' + p.command)} ${shortcut ? key(shortcut) : ''}
          ${!slot || slot.kind !== p.view.kind ? p.opts.sources.map(s => provider(s)).join('') : ''}
          <span class="vc-spacer"></span>${Object.hasOwn(h.switches, p.id) ? button('reset-switch', '跟随配置', 'sync', 'quiet tight', attr) : ''}
          ${driverActions(state,attr)}
        </div>
        ${runs.length ? `<p class="vc-sub">${runs.length} 条未结束流程。停用不会停止后台任务，请先在流程中明确停止。</p>` : ''}
        ${block('有效配置', (state ? `<p class="vc-sub">${esc(p.file)} · 配置版本 ${esc(p.id)}@${p.version} · ${esc(p.spec.view.kind)} 模板</p>` : '') + `<pre class="vc-code">${esc(JSON.stringify({ ...p.spec, view: p.view, opts: localRouting(p, h.host.state).opts, enabled: p.enabled }, null, 2))}</pre>`)}
      </section>`;
    }).join('')}
    ${sampleCards(plugins, h.views?.samples)}
    <section class="vc-panel"><h2>本地 JSON 插件 · API v1</h2>
      <p class="vc-text">从 ${esc(h.host.tilde(h.host.home))}/plugins/ 加载 JSON 文件。生成个人配置可调整原有入口。Team Triage 附带两条本地示例。</p>
      <div class="vc-actions">
        ${plugins.some(p=>p.builtin && p.id==='work-station') ? button('install', '生成个人配置', 'doc', 'outline', 'data-example="personal"') : ''}
        ${button('install', '安装示例插件', 'layers', 'outline', 'data-example="triage"')}
        ${button('folder', '任务文件目录', 'folder', 'quiet', 'data-folder="feeds"')}
      </div>
      <p class="vc-sub">插件共用窗口外观。${key(binding('menu.opacity'))} 调透明度，${key(binding('menu.config'))} 编辑配置。生成文件时会保留已有配置。个人配置只需写出覆盖项，锁定版本不匹配时会单独提示。</p>
    </section>
  </div></main>`;
}

export function deriveFields(h) {
  const parents = h.registry.plugins.filter(canDerive);
  const taken = new Set(h.registry.plugins.flatMap(p=>[p.id,p.command]));
  let n = 1;
  while (taken.has(n === 1 ? 'focus' : 'focus-' + n)) n++;
  const shortcut = [...'ivuygkqjrz'].find(k=>!h.registry.plugins.some(p=>p.keys.open==='<Space>'+k)) || '';
  return `<div class="vc-derive-fields"><label>继承自<select name="parent" required>${parents.map(p => {
    const ref = p.id + '@' + p.version;
    return `<option value="${esc(ref)}">${esc(h.registry.baseByRef(ref).view.title)} · ${esc(ref)}</option>`;
  }).join('')}</select></label>
  <label>侧栏与菜单名称<input name="title" maxlength="36" placeholder="例如 My Focus" value="My Focus${n===1?'':' '+n}" required></label></div>
  <div class="vc-grid">
    <label>插件标识与命令<input name="id" pattern="[a-z][a-z0-9\\-]{0,39}" title="以小写字母开头，可包含小写字母、数字和连字符" maxlength="40" value="focus${n===1?'':'-'+n}" required></label>
    <label>${esc(menuTitle(keymap))} 后的按键（可选）<input name="key" maxlength="1" pattern="[a-z]" placeholder="留空不绑定" value="${shortcut}"></label>
  </div>
  <div class="vc-derive-preview" aria-label="入口预览" data-preview></div>
  <label class="vc-check"><input type="checkbox" name="custom">单独选择来源</label>
  <fieldset hidden disabled data-custom>
    <div class="vc-row vc-wrap">${Object.keys(SERVICES).map(s => `<label class="vc-check"><input type="checkbox" name="sources" value="${s}">${provider(s)}</label>`).join('')}</div>
    <label>本地任务文件名（可选）<input name="feed" placeholder="例如 triage，多个名称用逗号分隔" maxlength="680"></label>
  </fieldset>
  <p class="vc-sub">沿用基础版本的视图、图标、Agent 和工作流。与其他入口共享来源授权和任务状态。外观始终跟随应用。</p>`;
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
      <strong class="vc-trunc">${esc(data.get('title').trim() || '入口名称')}</strong><span class="vc-spacer"></span>
      ${id ? key(':' + id) : ''}${shortcut ? key(menuTitle(keymap)+' '+shortcut) : ''}</div>
      <p>${base.view.kind==='dailyBrief' ? '每日简报' : '资料列表'} · ${esc(base.opts.agent)} · ${base.opts.workflow==='implement-then-review' ? '开发后独立复审' : '仅开发'}</p>
      ${custom.checked ? '' : `<div class="vc-row vc-wrap">沿用来源 ${sources.length ? sources.map(s=>provider(s)).join('') : '仅手动添加'}</div>`}`;
  };
  form.addEventListener('input',render);
  form.addEventListener('change',render);
  render();
}

export function sources(h) {
  const top = pageTop('数据源', 'layers', '只读',
    button('sync', h.syncing ? '同步中…' : '同步已连接', 'sync', 'outline', h.syncing ? 'disabled' : ''));
  return top + `<main class="vc-page-body" data-scroll="sources"><div class="vc-content">
    <p class="vc-text">连接后打开工作台会刷新任务。同步结果和派发快照保存在本机。不会修改邮件、任务或 Issue。</p>
    ${h.spec.opts.sources.map(source => {
      const feed = h.feeds.find(f => f.source === source), local = source.startsWith('file.');
      const attr = `data-source="${esc(source)}"`, busy = h.syncingSources.has(source);
      const status = busy ? '同步中' : feed ? feed.connected ? feed.more ? '可继续同步' : '已连接' : '需重新授权' : local ? '本地文件' : '未连接';
      const subtitle = local ? 'feeds/' + source.slice(5) + '.json' : information[source].what;
      const ad = (op, text, glyph, cls = 'outline') => button(op, text, glyph, cls, attr + (busy ? ' disabled' : ''));
      const error = h.syncErrors.get(source);
      return `<section class="vc-panel">
        <div class="vc-row"><h2>${provider(source)}</h2>
          <span class="vc-status ${feed?.connected && !error ? 'good' : 'dim'}">${status}</span>
          <span class="vc-spacer"></span>
          ${local ? button('folder', '打开目录', 'folder', 'quiet', 'data-folder="feeds"') : ad('connect', feed ? '更新授权' : '连接', 'link', feed ? 'quiet' : 'primary')}
          ${local || feed?.connected ? ad('sync-one', feed?.more ? '继续同步' : '同步', 'sync') : ''}
        </div>
        <p class="vc-text">${esc(subtitle)}${feed?.folder ? ' · ' + esc(feed.folder) : ''}</p>
        ${feed ? `<div class="vc-row vc-wrap vc-sub">
          ${icon('clock', 14)} ${time(feed.at)} · ${h.real.items.filter(i => i.source === source).length} 条
          ${!local ? ' · 账号 …' + esc(feed.account.slice(-7)) + (feed.remembered ? ' · 钥匙串' : ' · 本次启动') : ''}
          <span class="vc-spacer"></span>
          ${source === 'outlook.flagged' ? ad('sync-full', '全量同步', '', 'quiet tight') : ''}
          ${ad('disconnect', local ? '移除缓存' : '断开', '', 'quiet tight danger')}
        </div>` : ''}
        ${error ? errorBox(error) : ''}
      </section>`;
    }).join('') || '<p class="vc-text">当前插件仅支持手动添加。可在配置中指定来源。</p>'}
    <p class="vc-sub">令牌默认仅本次启动有效。选择保存到 macOS 钥匙串后可跨启动使用，到期仍需更新。断开会清除该来源缓存，已派发的原始快照保留。</p>
  </div></main>`;
}

export function connectionFields(source, feed) {
  const meta = information[source];
  if (!Object.hasOwn(SERVICES, source)) throw new Error('此来源使用本地文件');
  return `<p class="vc-text">${meta.hint}</p>
    <label>${meta.credential}
      <input type="password" name="token" placeholder="仅在本机输入" autocomplete="off" spellcheck="false" required maxlength="32768">
    </label>
    ${source === 'outlook.flagged' ? `<label>邮件文件夹 ID 或已知名称<input name="folder" value="${esc(feed?.folder || 'inbox')}" required maxlength="512"></label>` : ''}
    <label class="vc-check"><input name="remember" type="checkbox"${check(feed?.remembered)}>保存到 macOS 钥匙串</label>
    <p class="vc-sub">仅向 ${esc(sourceName(source))} 的官方接口发起只读请求。连接后立即同步。</p>`;
}

export function manualFields(i = {}) {
  return `<label>任务标题<input name="title" placeholder="这次要完成什么" value="${esc(i.title || '')}" required maxlength="300"></label>
    <label>原文与验收条件<textarea name="body" rows="6" maxlength="16000" placeholder="粘贴需求或复现步骤，去掉不需要发送的敏感信息。">${esc(i.body || '')}</textarea></label>
    <div class="vc-grid"><label>项目代号<input name="project" maxlength="100" placeholder="如 PAY" value="${esc(i.project || '')}"></label>
    <label>原文链接<input name="url" maxlength="4096" type="url" placeholder="https://" value="${esc(i.url || '')}"></label></div>
    <p class="vc-sub">只保存在本机，派发前可再次预览。</p>`;
}

export function previewFields(h, plan, prompt, base, sending = false) {
  const card = h.state.cards.find(c => c.id === plan.card);
  return `<div class="vc-summary">
    <p>${icon('folder')} ${esc(plan.workspace)}</p>
    <p>${icon('terminal')} ${agentName(plan)} · ${plan.card ? '接续「' + esc(card ? cardTitles(h.state.cards)(card) : '原会话') + '」' : '新会话'} · ${plan.review ? '开发后独立复审' : '仅开发'}</p>
    ${card?.cwd ? `<p>${icon('folder')} 接续工作树 · ${esc(card.cwd)}</p>` : ''}
    ${base?.worktree ? `<p>${icon('folder')} 新工作树 · ${esc(base.worktree)}</p>` : ''}
    ${base ? `<p>${icon('flow')} ${esc(base.branch)} · ${esc(base.base.slice(0, 9))}${base.targetBranch ? ' → ' + esc(base.targetBranch) : ''}</p>` : ''}
  </div>
  <pre class="vc-code vc-prompt">${esc(prompt)}</pre>
  ${plan.auto ? `<div class="vc-note warning">${icon('alert')}<span>会调用本机 Codex 并消耗模型额度。${plan.isolated ? '开发将在新的工作树中进行，原目录的未提交内容不会带入。' : '开发可修改此工作区。'}${plan.review ? '交付后会重读来源，并将原文、差异和验证记录交给新的只读会话。' : ''}请确认项目及其 CLI 配置可信。</span></div>
    <label class="vc-check"><input type="checkbox" name="confirm" required>${plan.isolated ? '已核对内容，同意创建并保留本地分支和工作树' : '已核对发送内容，且执行期间独占此工作区'}</label>` :
    sending ? '<p class="vc-text">确认后将发送到当前会话，可能消耗模型额度。交付与复审需要你确认。</p>' :
    '<p class="vc-text">只建立关联并保存草稿，不自动向终端输入。下一步可复制内容并打开目标会话。</p>'}`;
}
