import { proposalView } from './handoff-view.js';
import { reminders } from './follow-up.js';
import { agentName } from '../canvas-dom.js';
import { deadline } from './deadlines.js';
import { esc } from '../ansi.js';
import { shortcut } from '../bindings/runtime.js';
import { cardTitles } from '../canvas.js';
import { targetFor, SERVICES } from './registry.js';
import { inbox, matching, closed, worker, halted, reviewing, progress, reviewConcern, statusLabel, choices, stages, badge, itemCode, sourceName, reviewBasis, sameVersion, hasNewerInput } from './inbox.js';
import { icon, button, small, provider, check, on, opt, disable, time, key, titleLink, block, errorBox } from './ui.js';

const priority = ['', '紧急', '高', '中', '低'];
const tabs = { all: '全部', pending: '待派发', active: '流程', history: '归档' };
const caption = (i, demo) => `<div class="vc-context">${provider(i.source)}${i.code && i.code !== sourceName(i.source) ? ' · ' + esc(i.code) : ''}
  <span class="vc-spacer"></span>${i.priority ? `<span class="priority-${i.priority}">${priority[i.priority]}优先级</span>` : ''}
  <span class="vc-hash" title="任务版本">${esc(i.version.slice(0, 7))}</span>
  ${!demo && i.url ? small('original', '在浏览器打开原文', 'external', `data-id="${esc(i.id)}"`) : ''}</div>`;

export function header(h) {
  return `<header class="vc-head">
    ${h.daily ? button('back','今天','back','quiet') : `<h1 title="${esc(h.spec.view.title)}">${icon(h.spec.view.icon, 20)}<span class="vc-trunc">${esc(h.spec.view.title)}</span></h1>`}
    ${h.canDemo ? `<div class="vc-seg vc-environment">
      <button type="button" data-op="live" aria-pressed="${!h.demo}" class="${on(!h.demo)}">我的任务</button>
      <button type="button" data-op="sandbox" aria-pressed="${h.demo}" class="${on(h.demo)}">示例</button>
    </div>` : ''}
    <span class="vc-spacer"></span>
    ${h.demo ? button('reset-demo', '重置示例', 'sync', 'quiet') :
    small('sync', h.syncing ? '正在同步' : '同步已连接的来源', 'sync', disable(h.syncing))}
    ${button('sources', '数据源', 'layers', 'quiet')}
    ${button('add', '添加任务', 'plus', 'outline')}
    ${small('manager', '插件管理', 'plugin')}
    ${small('close', h.daily ? '返回今天 · Esc' : '返回画布 · Esc', 'x')}
  </header>`;
}

function listRow(h, row) {
  const { run, item } = row;
  const suggestion = targetFor(h.routing, item.project, h.state.workspaces, h.state.ws);
  const selected = h.forms.get([h.spec.id, h.demo, item.id].join('/'));
  const project = h.state.workspaces.find(w => w.path === (run?.workspace || selected?.workspace || suggestion.path))?.name;
  return `<button type="button" data-op="select" data-id="${esc(row.id)}" class="vc-item${on(h.selected === row.id)}" aria-current="${h.selected === row.id}">
    <span class="vc-item-top">${provider(item.source, false)}<span class="vc-trunc">${esc(itemCode(item))}</span><span class="vc-spacer"></span>
      ${run ? `<span class="vc-status ${badge(run)}">${progress(run)}</span>` :
        row.prior ? '<span class="vc-status alert">有更新</span>' :
        item.priority ? `<span class="priority-${item.priority}">${priority[item.priority]}</span>` : ''}
    </span>
    <strong>${esc(item.title)}</strong>
    <span class="vc-item-bottom"><span class="vc-trunc">${esc(project || item.project || '未选工作区')}</span>
      <span class="vc-spacer"></span>${run ? icon('flow', 14) : ''}${run?.inputs.length > 1 ? run.inputs.length + ' 条资料' : esc(sourceName(item.source))}
    </span>
  </button>`;
}

export function list(h) {
  const group = inbox(h.data, h.spec);
  return `<section class="vc-list">
    <div class="vc-titlebar"><h2>全部资料</h2><span class="vc-pending">${group.pending.length} 待派发</span>
      <span class="vc-spacer"></span>${small('search', '搜索任务 · /', 'search')}</div>
    ${h.searching ? `<input class="vc-search" data-field="search" type="search" placeholder="标题、项目或来源" value="${esc(h.search)}" aria-label="搜索任务">` : ''}
    <div class="vc-collection">${collection(h, group)}</div>
  </section>`;
}

export function collection(h, group) {
  const rows = matching(group[h.tab], h.search);
  const stale = !h.demo && (h.spec.opts.sources.some(s => h.syncErrors?.has(s)) || h.feeds.some(f => !f.connected));
  return `<nav class="vc-tabs" aria-label="筛选任务">${Object.entries(tabs).map(([tab, label]) =>
      `<button type="button" class="${on(tab === h.tab)}" data-tab="${tab}" data-op="tab">${label}${tab !== 'history' ? ` <span>${group[tab].length}</span>` : ''}</button>`).join('')}</nav>
    <div class="vc-rows" data-scroll="rows">${rows.map(row => listRow(h, row)).join('') || `<div class="vc-list-empty">${h.search ? '没有匹配项' : h.tab === 'history' ? '暂无归档' : h.tab === 'active' ? '还没有派发流程' : '暂无待处理任务'}</div>`}</div>
    <div class="vc-feed-summary">
      ${h.demo ? `${icon('play', 14)} 仅演示，不发送或写入项目` : h.syncing ? `${icon('sync', 14)} 正在同步…` :
        `${stale ? '<span class="alert">部分来源需检查 · 显示缓存</span>' :
          icon('layers', 14) + ' ' + h.feeds.filter(f => f.connected).length + ' 个来源已连接'}
          <span class="vc-spacer"></span>${button('sources', '管理', '', 'quiet tight')}`}
    </div>`;
}

function empty(h) {
  let title, description, actions;
  if (h.search) {
    title = '没有匹配的任务'; description = '试试项目代号、来源或更短的关键词。'; actions = button('clear-search', '清除搜索', 'x', 'outline');
  } else if (h.tab === 'history' || h.tab === 'active') {
    title = h.tab === 'history' ? '暂无归档记录' : '暂无进行中的流程';
    description = '可以从待派发任务开始，所有交付和复审记录都能在这里查到。';
    actions = button('all', '回到任务列表', 'back', 'outline');
  } else if (h.demo) {
    title = '示例任务已处理'; description = '切换到我的任务，即可添加自己的需求。';
    actions = button('reset-demo', '再试一次', 'sync', 'outline') + button('live', '进入我的任务', 'right', 'primary');
  } else {
    title = h.feeds.length ? '待处理列表已清空' : '把第一条任务放进工作台';
    description = h.feeds.length ? '你可以同步最新任务，或手动粘贴一条需求。' : '粘贴一条需求即可派发。连接来源后，也能在这里集中处理分配给你的工作。';
    actions = button('add', '手动添加', 'plus', 'primary') + button('sources', '连接数据源', 'layers', 'outline');
  }
  return `<div class="vc-blank">${icon('inbox', 38)}<h2>${title}</h2><p>${description}</p><div class="vc-actions">${actions}</div></div>`;
}

const step = (label, body) => `<div class="vc-field"><span class="vc-label">${label}</span>${body}</div>`;

function targets(h) {
  const f = h.form, state = h.state, current = state.workspaces.find(w => w.path === f.workspace);
  const project = h.selectedRow().item.project;
  const saved = state.pluginRoutes?.[h.spec.id];
  const chosen = saved && Object.hasOwn(saved, project) ? saved[project] : null;
  const hasProject = project && !h.demo && !['__proto__', 'constructor', 'prototype'].includes(project);
  const cards = choices(state, h.data, f.workspace), fresh = f.target === 'new';
  const card = !fresh && cards.find(c => c.id === f.card);
  // Number against the entire canvas, including namesakes unavailable for handoff.
  const titleOf = cardTitles(state.cards);
  const label = c => (statusLabel[h.status(c)] || '休眠') + (c.draft ? ' · 有草稿' : '') + ' · ' + c.agent + ' · ' + titleOf(c);
  const busy = card && ['working', 'starting', 'waiting'].includes(h.status(card));
  const workspace = `<div class="vc-inline">
    <select data-field="workspace" aria-label="工作区" title="${esc(f.workspace)}">${opt('', '选择工作区', f.workspace, true)}
      ${state.workspaces.map(w => opt(w.path, state.workspaces.filter(x => x.name === w.name).length > 1 ? w.path : w.name, f.workspace)).join('')}</select>
    ${!h.demo ? small('choose-project','选项目文件夹','folder')+small('new-workspace', '输入项目路径', 'plus') : ''}
  </div>`;
  const switcher = `<div class="vc-seg">
    <button type="button" data-op="new" class="${on(fresh)}" aria-pressed="${fresh}">新会话</button>
    <button type="button" data-op="existing" class="${on(!fresh)}" aria-pressed="${!fresh}">接续</button>
  </div>`;
  const agent = `<select data-field="agent" aria-label="选择 Agent">${h.agents.map(a => opt(a.id,
    (a.detected || a.id) + (!a.available ? a.issue ? ' · 需配置' : ' · 未安装' : a.detected ? ' · 终端' : ''), f.agent, !a.available)).join('')}</select>`;
  const choose = `<select data-field="card" aria-label="接续会话"${disable(!cards.length)}>${opt('', cards.length ? '选择要接续的会话' : '没有可接续的会话', f.card, true)}
    ${cards.map(c => opt(c.id, label(c), f.card)).join('')}</select>`;
  return `<div class="vc-grid">${step('工作区' + (f.mapped ? ' · 已匹配' : ''), workspace)}${step('目标', switcher)}</div>
    ${!current && !h.demo ? `<div class="vc-note warning">${esc(f.warning || '先添加或选择一个项目目录。')} ${button('new-workspace', '添加目录', 'plus', 'tight')}</div>` : ''}
    ${fresh ? agent : choose}
    ${current ? `<div class="vc-sub vc-path">${icon('folder', 13)}${esc(h.demo ? current.name : h.host.tilde(card?.cwd || f.workspace))}</div>` : ''}
    ${hasProject && (chosen || current) ? `<div class="vc-route vc-row vc-wrap"><span class="vc-trunc" title="${esc(project)}">项目 · ${esc(project)}</span>
      ${chosen === f.workspace && current ? '<span class="good">已记住</span>' : ''}
      <span class="vc-spacer"></span>
      ${chosen ? button('forget-route', '忘记匹配', '', 'quiet tight') : ''}
      ${current && chosen !== f.workspace ? button('remember-route', chosen ? '更新默认目录' : '记住此项目的目录', 'link', 'quiet tight') : ''}
      </div>` : ''}
    ${!fresh ? `<div class="vc-sub ${busy ? 'alert' : ''}">${!cards.length ? '该工作区没有空闲的会话卡，试试新会话。' : busy ? '会话忙碌或等待授权。先保留草稿，空闲后再发送。' : '保留原会话上下文。接续失败会保留草稿，不会自动新建。'}</div>` : ''}`;
}

function materials(h,row,other) {
  const f = h.form, i = row.item;
  return `${caption(i, h.demo)}
      <h2>${esc(i.title)}</h2>
      ${row.prior ? `<div class="vc-note warning vc-wrap">验收后来源有更新<span class="vc-spacer"></span>${button('compare-accepted', '对照版本', 'doc', 'outline tight')}</div>` : ''}
      <div class="vc-original">
        <div class="vc-row">${icon('doc', 15)} ${i.source === 'outlook.flagged' ? '邮件预览 · 不含附件' : '任务原文'}
        <span class="vc-spacer"></span>${titleLink(i.url)}
        ${i.source === 'manual' ? small('edit', '编辑任务', 'edit') : ''}</div>
        <div class="vc-copyable">${esc(i.body || '暂无补充描述')}</div>
      </div>
      <div class="vc-row vc-extra">
        ${other.length || f.related.length ? button('related', f.related.length ? '已关联 ' + f.related.length + ' 条' : '关联资料', 'link', 'quiet tight') : ''}
        ${button('notes', f.notes ? '已补充验收条件' : '补充验收条件', 'edit', 'quiet tight')}
        <span class="vc-spacer"></span>${!h.demo ? small('hide', '本地归档，保留来源原文', 'archive') : ''}
      </div>`;
}

function handoffInputs(h,row,other) {
  const { form:f } = h;
  const all = [row.item, ...f.related.map(link => other.find(o => sameVersion(o.item,link))?.item)];
  const summary = all.map(i => i ? `<div class="db-input">
      <div class="vc-row">${provider(i.source)}<strong>${esc(i.title)}</strong>${!h.demo && i.url ? small('original','打开原文','external',`data-id="${esc(i.id)}"`) : ''}</div>
      <div class="vc-copyable">${esc(i.body)}</div></div>` : '<p class="alert">资料有变化，请重新选择</p>').join('');
  const draft = !f.notes && f.suggestion;
  return `<h2>${esc(row.item.title)}</h2>
    <div class="vc-row vc-wrap db-handoff-links">
      ${all.filter(Boolean).map(i => provider(i.source)).join('')}
      ${other.length || f.related.length ? button('related','选择关联资料','link','quiet tight') : ''}
      ${row.prior ? button('compare-accepted','对照上次验收','doc','quiet tight') : ''}
      <span class="vc-spacer"></span>${button('notes',f.notes ? '编辑说明' : '补充说明','edit','quiet tight')}
    </div>
    ${block('将附上 ' + all.length + ' 条原文 · 展开核对',summary)}
    ${draft || f.notes ? `<div class="db-draft">
      <span>${icon(draft ? 'spark' : 'edit',15)} ${draft ? 'AI 建议 · 尚未加入派发' : '派发说明'}</span>
      <p class="vc-copyable">${esc(f.notes || draft)}</p>
      ${draft ? button('adopt','核对并采用','plus','outline tight') : ''}</div>` : ''}`;
}

function editor(h, row) {
  const f = h.form, i = row.item;
  const fresh = f.target === 'new', automatic = f.agent === 'codex' && fresh;
  const other = inbox(h.data, h.spec).pending.filter(t => t.id !== i.id);
  const stale = f.related.some(link => !other.some(o => sameVersion(o.item,link)));
  const lostTarget = !fresh && f.card && !choices(h.state,h.data,f.workspace).some(c => c.id === f.card);
  const allowed = !!f.workspace && (fresh ? h.agents.some(a => a.available && a.id === f.agent) : !!f.card) && !stale && !lostTarget;
  if (h.panel === 'handoff' && !f.adjusting) return proposalView(h,row,other,allowed);
  const label = h.demo ? '模拟派发' : f.auto ? '预览自动派发' : '预览派发';
  return `<div class="vc-editor">
    <div class="vc-detail-body" data-scroll="detail">
      ${stale ? '<p class="vc-note warning">关联资料已更新或移除，请重新选择关联资料后再派发。</p>' : ''}
      ${lostTarget ? '<p class="vc-note warning">原会话已不可接续，请重新选择目标。</p>' : ''}
      ${h.panel === 'handoff' ? handoffInputs(h,row,other) : materials(h,row,other)}
      ${targets(h)}
      <div class="vc-settings">
        <label class="vc-check"><input type="checkbox" data-field="review"${check(f.review)}>交付后新开独立会话复审</label>
        <p>${f.review ? '重读原任务，核对本次改动与验证结果。需求变化时暂停。' : '开发交付后由你直接验收。'}</p>
        ${!h.demo && automatic ? `<label class="vc-check"><input type="checkbox" data-field="auto"${check(f.auto)}>使用 Codex 自动执行</label>
        <p>${f.auto ? '调用本机 CLI。开发可写，复审只读。' : '先保存草稿，由你确认粘贴和发送。'}</p>
        ${f.auto ? `<label class="vc-check"><input type="checkbox" data-field="isolated"${check(f.isolated)}>在独立 Git 工作树中执行</label>
          <p>${f.isolated ? '从当前提交新建本地分支，不带入未提交修改。验收后保留工作树。' : '直接在所选目录执行，需要干净、独占的 Git 工作区。'}</p>` : ''}` : ''}
      </div>
    </div>
    <footer class="vc-footer">${h.panel === 'handoff' ?
      `<span>确认前不会发送</span><span class="vc-spacer"></span>${button('adjust','查看安排','right','primary arrow',disable(!allowed))}` :
      `<span>${h.demo ? '示例 · 不会调用 Agent' : f.auto ? '确认前不会启动' : '不回写来源'}</span>
      <span class="vc-spacer"></span>${button('dispatch', label, 'right', 'primary arrow', disable(!allowed))}`}</footer>
  </div>`;
}

export function detail(h) {
  const row = h.selectedRow();
  if (!row) return empty(h);
  if (row.run) {
    const r = row.run;
    return `<div class="vc-detail-body" data-scroll="detail">${caption(row.item, h.demo)}<h2>${esc(row.item.title)}</h2>
      <p class="vc-copyable">${esc(row.item.body)}</p>
      <div class="vc-run-summary"><span class="vc-status ${badge(r)}">${progress(r)}</span>
        <p>${esc(r.message)}</p>${button('pipeline', '查看流程', 'flow', 'primary')}</div></div>`;
  }
  if (row.kind === 'hidden') {
    return `<div class="vc-detail-body">${caption(row.item, h.demo)}<h2>${esc(row.item.title)}</h2>
      <div class="vc-original vc-copyable">${esc(row.item.body || '没有补充描述')}</div>
      ${button('restore', '移回待派发', 'back', 'outline')}</div>`;
  }
  return editor(h, row);
}

export function actions(h, r) {
  const action = (op, label, glyph = '', primary = false) => button(op, label, glyph, primary ? 'primary' : 'outline');
  const confirm = (op, label, glyph) => action(op, label, glyph, true);
  if (h.demo) {
    if (r.phase === 'draft') return confirm('sent', '模拟确认发送', 'right');
    if (r.phase === 'doing') return action('turn', '仅结束一轮') + (r.review ? action('change', '模拟需求变化') : '') + confirm('deliver', '模拟交付', 'check');
    if (r.phase === 'paused') return confirm('useNew', '按新版继续复审', 'right');
    if (r.phase === 'reviewing') return confirm('reviewed', '模拟复审完成', 'check');
    if (r.phase === 'verdict') return confirm('accept', '确认验收', 'check');
    return action('back', '回到今天', 'back',!reminders(r,h.state).some(m => !m.done));
  }
  const view = action('canvas', '定位画布', 'flow');
  if (closed(r)) return view + (r.phase === 'accepted' && h.data.hidden.some(i => sameVersion(i, reviewBasis(r)[0]))
    ? action('reopen', '主任务移回待派发', 'back') : '');
  const cancel = button('cancel', '停止流程', '', 'quiet danger');
  const manual = r.phase === 'draft' || r.phase === 'reviewDraft';
  if (manual && h.host.byId(reviewing(r) ? r.reviewCard : r.card)?.deliveryPending) {
    return view + action('confirm-receipt','我核对过了','check') + confirm('open-session','打开原会话核对','terminal');
  }
  if (manual) return view + action('draft', '查看草稿', 'doc') + action('sent', '我已发送', 'check') + confirm('handoff', '复制并打开会话', 'terminal');
  if (['doing', 'reviewLive'].includes(r.phase)) return view + action('draft', '查看材料', 'doc') + action('open-session', '进入会话', 'terminal') +
    (r.phase === 'doing' ? confirm('deliver', '确认交付', 'check') : confirm('reviewed', '记录复审结论', 'check'));
  if (halted(r)) return view + action('takeOver', '转人工处理') +
    (r.phase === 'paused' && r.delivery && !r.reviewCard ? (r.changed.length ? confirm('useNew', '按新版复审', 'right') : confirm('recheck', '重新核对', 'sync')) : '');
  if (r.phase === 'verdict') {
    if (reviewConcern(r)) return view + action('accept', '人工验收', 'check') + confirm('sendBack', '退回修改', 'back');
    return view + (r.verdict ? action('sendBack', '退回修改', 'back') : '') + confirm('accept', '确认验收', 'check');
  }
  return view + (worker(r) && r.phase !== 'cancelling' ? cancel : '');
}

export function graph(r) {
  return `<div class="vc-graph" aria-label="派发流程图">${stages(r).map((node, n) => `
    ${n ? `<div class="vc-edge ${node.tone}"><span>${node.edge}</span><i></i></div>` : ''}
    <div class="vc-node ${node.tone}">
      <div>${icon(node.icon)}<span class="vc-trunc">${esc(node.role)}</span></div>
      <strong>${esc(node.title)}</strong><small>${esc(node.note)}</small>
    </div>`).join('')}</div>`;
}

function history(r) {
  return `<ol class="vc-history">${[...r.history].reverse().map(e => `<li><time>${time(e.at)}</time><span>${esc(e.message)}</span></li>`).join('')}</ol>`;
}
const original = i => `<article class="vc-material">${provider(i.source)} <span class="vc-hash">${esc(i.version.slice(0, 7))}</span>
  <strong>${esc(i.title)}</strong><div class="vc-copyable">${esc(i.body)}</div></article>`;

export function versionDiff(before, after) {
  return `<div class="vc-compare"><div><h3>上次验收</h3>${original(before)}</div>
    <div><h3>当前版本</h3>${original(after)}</div></div>` +
    (before.title === after.title && before.body === after.body
      ? '<p class="vc-sub">标题和正文未变，来源版本或其他字段有更新。请核对原文。</p>' : '');
}

function personalSteps(h,r) {
  const steps = reminders(r,h.state);
  return steps.map(({ id, item, intent, done }) => {
    const time = deadline(item,h.demo ? h.sample.now : Date.now());
    const tag = intent === 'reply' ? '回复' : '决定';
    const attrs = `data-id="${esc(id)}"`;
    return `<div class="db-resume vc-row vc-wrap">
      ${icon(done ? 'check' : 'clock',17)}
      <span>${done ? '已处理' : (time ? esc(time.label)+' · ' : '')+'等你'+tag}</span>
      <strong>${esc(item.title)}</strong><span class="vc-spacer"></span>
      ${done ? button('response-restore','恢复提醒','back','quiet',attrs) :
      button('response',intent === 'reply' ? '写回复' : '看原文',intent === 'reply' ? 'reply' : 'eye',r.phase === 'accepted' ? 'primary' : 'outline',attrs)
      + button('response-done',intent === 'reply' ? '我已回复' : '我已处理','check','quiet',attrs)}</div>`;
  }).join('');
}

export function pipeline(h, r) {
  const work = h.state.workspaces.find(w => w.path === r.workspace);
  const draft = r.phase === 'draft' || r.phase === 'reviewDraft';
  const pending = !h.demo && draft && h.host.byId(reviewing(r) ? r.reviewCard : r.card)?.deliveryPending;
  const status = pending ? 'alert' : badge(r);
  const showCancel = !closed(r) && !worker(r);
  const stepInfo = r.verdict ? r.verdict : r.delivery ? r.delivery : '';
  return `<div class="vc-run">
    <div class="vc-run-top"><div><div class="vc-row">${icon('flow')} ${esc(work?.name || r.workspace)} / ${esc(itemCode(r.inputs[0]))}
      · ${h.demo ? '示例' : r.auto ? 'Codex 自动执行' : '人工确认'}</div><h2>${esc(r.inputs[0].title)}</h2></div>
      <span class="vc-spacer"></span>${button('back', h.fromManager ? '插件管理' : h.fromCanvas ? '回画布' : '工作台', 'back', 'outline')}</div>
    <div class="vc-run-main" data-scroll="pipeline">${graph(r)}
      <div class="vc-run-note ${status}">
        <div class="vc-row">${icon(halted(r) || reviewConcern(r) ? 'alert' : r.phase === 'accepted' ? 'check' : 'clock', 18)}
          <strong>${pending ? '需要核对发送结果' : progress(r)}</strong><span class="vc-spacer"></span>
          ${r.origin ? button('previous', '查看上一轮', 'back', 'quiet tight') : ''}
          ${showCancel ? button('cancel', '停止流程', '', 'quiet danger tight') : ''}</div>
        <p>${pending ? '消息可能已经粘贴或发送。先看原会话，再回来选择「我核对过了」。不会重复发送。' : esc(r.message)}</p>
        ${r.phase === 'verdict' && hasNewerInput(r, h.data) ? '<p class="alert">已有新版本。本次只验收当前记录中的版本，更新内容将回到待派发。</p>' : ''}
        ${draft && !pending && !h.demo ? '<p>复制后先看终端是否处于输入状态，再按 ⌘V 并发送。按 ' + esc(shortcut('app.back')) + ' 回画布，点卡片的流程标签，确认「我已发送」。</p>' : ''}
        ${r.auto && worker(r) && !h.demo ? '<p>运行时请保持应用打开。异常退出后不会自动重复派发。</p>' : ''}
      </div>
      ${personalSteps(h,r)}
      ${r.feedback ? block('上一轮复审意见', `<div class="vc-copyable">${esc(r.feedback)}</div>`, draft) : ''}
      ${r.worktree ? `<div class="vc-report"><div class="vc-row">
        ${icon('folder', 15)} <strong>独立工作树</strong> ${esc(r.evidence.branch)}
        <span class="vc-spacer"></span>${button('reveal', '在访达中打开', 'external', 'quiet tight')}</div>
        <div class="vc-path">${esc(r.worktree)}</div></div>` : ''}
      ${r.changed.length ? `<div class="vc-compare"><div><h3>派发时</h3>${(r.reviewInputs.length ? r.reviewInputs : r.inputs).map(original).join('')}</div>
        <div><h3>刚刚重读</h3>${r.changed.map(original).join('')}</div></div>` : ''}
      ${stepInfo ? `<div class="vc-report"><h3>${r.verdict ? '复审结论' : '交付记录'}</h3><div class="vc-copyable">${esc(stepInfo)}</div>
        ${r.verification ? `<p class="vc-copyable">开发验证 · ${esc(r.verification)}</p>` : ''}
        ${r.evidence.digest ? `<div class="vc-row">${icon('doc', 14)} ${r.evidence.files.length} 个文件 · ${esc(r.evidence.digest.slice(0, 10))}
          ${h.demo ? '' : button('patch', '查看冻结差异', 'external', 'quiet tight')}</div>` : ''}</div>` : ''}
      ${r.verdict && r.delivery ? block('开发交付说明', `<div class="vc-copyable">${esc(r.delivery)}</div>`) : ''}
      ${block('任务原文与验收条件 · ' + r.inputs.length, r.inputs.map(original).join('') + (r.notes ? `<p class="vc-copyable">${esc(r.notes)}</p>` : '') +
        (r.reviewInputs.length && r.reviewInputs.some((i,n) => i.version !== r.inputs[n].version) ? `<h3>复审采用的版本</h3>${r.reviewInputs.map(original).join('')}` : ''))}
      ${block('流程记录 · ' + r.history.length, history(r) + `<p class="vc-mono">${esc(r.id)}<br>${esc(r.workspace)}</p>`)}
    </div>
    <footer class="vc-footer"><span class="vc-actions">${actions(h, r)}</span></footer>
  </div>`;
}
