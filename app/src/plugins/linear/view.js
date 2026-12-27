import { markdown, needsPreview } from './markdown.js';
import { esc, plain } from '../../ansi.js';
import { icon, key, time, small, errorBox } from '../ui.js';
import { roles, labels, priority, sessionInfo } from './activity.js';

const name = id => ({ codex: 'Codex', claude: 'Claude', grok: 'Grok', droid: 'Droid', pi: 'Pi' })[id] || id || '未安装';
const btn = (op, label, hint, ico = '', cls = '', attrs = '') =>
  `<button type="button" class="ls-btn ${cls}" data-op="${op}" ${attrs}>${ico ? icon(ico) : ''}<span>${esc(label)}</span>${hint ? key(hint) : ''}</button>`;
const close = () => small('back', '返回画布 · Esc', 'x');

function header(s) {
  const { feed, busy, job } = s;
  const status = job ? '等待浏览器授权' : busy === 'sync' ? '同步中…' : s.syncError ? (feed ? '上次同步 · ' + time(feed.at) : '连接失败') :
    feed?.connected ? '只读 · ' + time(feed.at) : feed ? '授权已过期' : '未连接';
  return `<header class="ls-top">
    <h1>${icon('sunrise', 20)}${esc(s.h.spec.view.title)}</h1><span class="ls-slash">/</span>
    <span class="ls-service">${icon('linear', 16)} Linear</span>
    <span class="vc-spacer"></span><span class="ls-status ${s.syncError ? 'warn' : ''}" role="status">${esc(status)}</span>
    ${feed?.connected ? btn('sync', '刷新', 'r', 'sync', 'ls-quiet', busy ? 'disabled' : '') : ''}
    ${feed ? small('disconnect','断开 Linear · Shift D','link', busy ? 'disabled' : '') : ''}
    ${close()}</header>`;
}

function connect(s) {
  const waiting = !!s.job;
  return `<main class="ls-welcome">
    <section>
      <div class="ls-symbol">${icon('linear', 28)}<span></span>${icon('flow', 27)}</div>
      <h2>${waiting ? '在浏览器中授权 Linear' : '从一条 Linear Issue 开始'}</h2>
      <p>${waiting ? '授权完成后，分给你的 Issue 会自动出现在这里。' :
        '只看分给你的 Issue 和重要变化。写好共识和验收用例，就能一次启动两个 Agent 会话。'}</p>
      ${s.syncError ? errorBox(s.syncError) : ''}
      ${waiting ? btn('cancel','取消授权','Esc','', 'ls-border') : btn('connect','授权 Linear','Enter','external','ls-primary')}
      <small>${waiting ? '只申请读取权限 · 等待最多 3 分钟' : '只读授权 · 登录凭据保存在 macOS 钥匙串'}</small>
    </section></main>`;
}

function blank(s, search) {
  const text = search ? '换个编号或关键词试试。' : '新的指派会自动出现在这里。';
  return `<div class="ls-empty">${icon(search ? 'search' : 'check',24)}
    <h2>${search ? '没有匹配的 Issue' : '目前没有待处理的 Issue'}</h2>
    <p>${text}</p>
    ${search ? btn('clear','清除搜索','Esc') : btn('sync','刷新','r','sync','ls-border',s.busy?'disabled':'')}</div>`;
}

function rowText(r) {
  const delta = r.updates[0];
  const extra = r.updates.length > 1 ? ' +' + (r.updates.length - 1) : '';
  return delta ? delta + extra : r.info?.text || r.risk || r.item.stage || '待准备';
}

export function issueList(s) {
  return s.filtered.map(r => `<button class="ls-row ${r.id === s.selected ? 'on' : ''}" type="button"
      aria-current="${r.id === s.selected ? 'true' : 'false'}" data-op="pick" data-id="${esc(r.id)}">
      <span><b>${esc(r.item.code)}</b>
        <small class="${r.info?.alert ? 'warn' : r.updates.length ? 'changed' : r.risk && !r.info ? 'risk' : r.info?.result ? 'ready' : ''}">
          ${r.updates.length ? '● ' : r.info ? icon('flow', 12) : ''}${esc(rowText(r))}</small></span>
      <strong>${esc(r.item.title)}</strong></button>`).join('') ||
    '<p class="ls-muted">没有匹配的条目</p>';
}

function excerpt(text) {
  const lines = text.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const line = lines.find(s => !/^#{1,6}\s/.test(s)) || lines[0] || '';
  return line.replace(/^(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s*)?|\d+\.\s+)/, '').slice(0,200);
}

function docs(s) {
  return ['consensus','acceptance'].map((doc,i) => {
    const value = s.docs?.[doc];
    const has = !!value?.body.trim();
    const caption = has ? excerpt(value.body) :
      i ? '写测试用例、预期结果和流程指引' : '写目标、范围和实施约定';
    return `<button class="ls-doc ${has ? 'filled' : ''}" data-op="${doc}" type="button">
      <span class="ls-doc-head">${icon('doc',18)}<strong>${labels[doc]}.md</strong>
      ${value?.dirty || value?.error ? '<small class="warn">未保存</small>' : has ? icon('check',15) : ''}
      <i class="vc-spacer"></i>${key(i?'t':'c')}</span><span class="ls-doc-body">${esc(caption)}</span></button>`;
  }).join('');
}

function agents(s) {
  return `<div class="ls-agents">${roles.map((role,i) => `${i ? '<span class="ls-wire">' + icon('right',16) + '</span>' : ''}
    <button data-op="${role}" type="button" class="ls-agent" title="切换${labels[role]} Agent">
      <span>${labels[role]}</span><b>${esc(name(s.agents[role]))}</b>${key(i ? 'a' : 'e')}</button>`).join('')}</div>`;
}

function prepare(s) {
  const { step, target, docs: pair } = s;
  const wait = target && !pair;
  const label = s.sending ? '正在启动两个会话…' : wait ? (s.docError ? '重新加载' : '读取草稿…') :
    ({project:'选择项目', consensus:'写共识', acceptance:'写验收用例',launch:'启动两个会话'})[step];
  const canLaunch = step === 'launch' && s.agents.work && s.agents.check;
  return `<section class="ls-plan">
    <div class="ls-subhead"><h3>流程准备</h3><span class="vc-spacer"></span>
      ${btn('project',target ? s.host.tilde(target.workspace) : '添加项目','p','folder','ls-path')}</div>
    ${s.docError ? errorBox(s.docError) : ''}
    <div class="ls-docs">${docs(s)}</div>
    <div class="ls-runline">${agents(s)}
      ${btn(wait && s.docError ? 'reload' : step, label, step === 'launch' ? '⌘↵' : 'Enter', step === 'launch'?'play':'right',
      'ls-primary', (s.sending || (wait && !s.docError) || (step==='launch' && !canLaunch))?'disabled':'')}</div>
    <p class="ls-explain">${!s.agents.work ? '未检测到支持首条提示的 Agent。请安装并登录 Codex 等本机 CLI。' :
      '两个会话一起启动。验收 Agent 监听执行会话，确认合入主分支后按用例验收。'}</p>
    ${canLaunch ? '<p class="ls-explain">两份文档和 Issue 快照将提供给所选 Agent，使用本机 CLI 权限与额度。</p>' : ''}
  </section>`;
}

function result(s) {
  const { launch: l, row } = s;
  const pages = row.launches.length;
  const index = row.launches.indexOf(l);
  return `<section class="ls-plan ls-results">
    <div class="ls-subhead"><h3>会话回报</h3><span class="ls-muted">${esc(time(l.at))}</span><span class="vc-spacer"></span>
      ${pages > 1 ? btn('older','上一轮','[','','ls-quiet',index===pages-1?'disabled':'') + btn('newer','下一轮',']','','ls-quiet',!index?'disabled':'') : ''}
      ${l.work.startedAt ? btn('canvas','画布','v','flow','ls-quiet') : ''}
      ${!row.removed ? btn('new','再开一轮','n','plus','ls-quiet') : ''}</div>
    <div class="ls-muted ls-location">${icon('folder',14)} ${esc(s.host.tilde(l.workspace))}</div>
    ${l.error ? errorBox(l.error) : ''}
    ${roles.map((role,i) => {
      const {leg, card, label, alert, warning}=sessionInfo(l,role,s.host);
      const reply=s.replies.get(leg.card)?.text;
      const available = !!leg.startedAt && !!card;
      const fallback = warning && card?.preview?.length ?
        '终端片段 · ' + warning + '\n' + card.preview.map(plain).join('\n').slice(-1300) : '';
      const record = available && (card.archivedAt || !card.sid && s.host.status(card) === 'exited');
      const summary = !i && reply && (reply.length > 350 || reply.split('\n').length > 6)
        ? reply.split('\n').slice(0,5).join('\n').slice(0,340) + '…\n按 1 查看执行会话全文' : reply;
      const placeholder = leg.startedAt && !card ? '请检查项目目录是否仍在画布中。' : leg.startedAt ? (i ? '已发出监听指引，等待验收 Agent 回复。' : '已发送共识与用例，等待执行 Agent 回复。') : '未发送';
      return `<article class="ls-session">
        <div class="ls-subhead"><span class="ls-step">${i+1}</span><strong>${labels[role]} · ${esc(name(leg.agent))}</strong>
        <span class="ls-signal ${alert ? 'warn' : ''}">${esc(label)}</span><span class="vc-spacer"></span>
        ${available ? btn(i?'check-session':'work-session', record ? '查看记录' : '进入会话', String(i+1),'terminal','ls-quiet') : ''}
        ${i && !leg.startedAt && l.work.startedAt ? btn('listener','只启动验收','⌘↵','play','ls-border',s.sending?'disabled':'') : ''}</div>
        <div class="ls-reply ${reply ? '' : 'ls-muted'}">${esc(summary || fallback || placeholder)}</div>
      </article>`;
    }).join('')}</section>`;
}

// Agent status and draft updates can repaint the same Issue many times.
const descriptions = new WeakMap();
function description(item, compact) {
  const entry = descriptions.get(item);
  if (entry?.source === item.body && entry.compact === compact) return entry.html;
  const html = markdown(item.body, {compact});
  descriptions.set(item, {source:item.body, compact, html});
  return html;
}

export function detail(s) {
  const row = s.row;
  if (!row) return blank(s, s.query);
  const {item, updates} = row;
  const showBody = !row.removed && (!s.launch || s.expanded);
  const body = item.body || '';
  const ready = !s.launch && s.step === 'launch' && !updates.length;
  const more = s.launch || needsPreview(item);
  const compact = more && !s.expanded;
  const toggle = (body || item.lastComment) && (ready || more) ?
    btn('expand',s.expanded?'收起详情':'展开详情','l','','ls-quiet' + (more?'':' ls-compact-only')) : '';
  return `<div class="ls-content${ready && !s.expanded ? ' ls-ready' : ''}">
    <div class="ls-meta"><b>${esc(item.code)}</b>
      ${row.removed ? '<span>不在当前列表</span>' : [item.stage,item.priority ? priority[item.priority]+'优先级' : '',item.due ? item.due+' 截止' : '']
        .filter(Boolean).map(v=>'<span>'+esc(v)+'</span>').join('')}
      <span class="vc-spacer"></span>${toggle}${!row.removed ? btn('original','Linear','o','external','ls-quiet') : ''}</div>
    <h2>${esc(item.title)}</h2>
    ${updates.length ? `<div class="ls-changes"><span>${updates.map(esc).join('　·　')}</span>
      ${btn('seen','已读','m','','ls-quiet')}</div>` : ''}
    ${showBody && body ? `<div class="ls-md ls-body ${compact ? 'compact' : 'expanded'}">${description(item, compact)}</div>` : ''}
    ${item.lastComment && (!s.launch || updates.length || s.expanded) ? `<div class="ls-comment"><b>近期评论</b><div class="ls-md${compact ? ' compact' : ''}">${markdown(item.lastComment, {compact})}</div></div>` : ''}
    ${s.launch ? result(s) : row.removed ? '<p class="ls-muted">可能已完成或改派。按 m 移除此提醒。</p>' : prepare(s)}
  </div>`;
}

function picker(s) {
  return `<div class="ls-picker" role="dialog" aria-modal="true" aria-label="选择项目"><div><h2>选择项目</h2>
    ${s.projects.map((p,i)=>`<button type="button" data-op="choose" data-index="${i}" class="ls-row ${s.pickAt===i?'on':''}">
      <span>${p ? icon('folder') + esc(s.host.tilde(p.path)) : icon('plus') + '添加项目'}</span></button>`).join('')}
    <p class="ls-muted">${key('j k')} 选择　${key('Enter')} 确认　${key('Esc')} 返回</p></div></div>`;
}

export function page(s, shell = false) {
  const {feed, rows} = s;
  const welcome = !feed && !rows.length;
  const disconnected = !feed?.connected;
  const reauthorize = disconnected || /授权|钥匙串|账号|凭据|访问令牌/.test(s.syncError);
  return `<div class="ls-station" ${s.picking ? 'inert' : ''}>${header(s)}
    ${welcome ? connect(s) : `
    ${s.syncError || disconnected || s.job ? `<div class="ls-warning"><span>${esc(s.job?'等待浏览器授权…':s.syncError || '重新授权可继续接收 Issue 动态')}</span>
      ${s.job ? btn('cancel','取消','Esc') : reauthorize ? btn('connect','重新授权','⇧L','','ls-border') : btn('sync','重试','r','','ls-border')}</div>` : ''}
    ${!rows.length ? blank(s, '') : `<div class="ls-layout">
      <aside class="ls-list">
        <div class="ls-list-head"><strong>我的 Issue</strong><span>${rows.length}</span><span class="vc-spacer"></span>${btn('search','搜索','/','search','ls-quiet')}</div>
        ${s.searching || s.query ? `<input data-ls-search ${s.searching?'':'readonly'} aria-label="搜索 Issue" placeholder="编号、标题或内容" value="${esc(s.query)}" spellcheck="false">` : ''}
        <div class="ls-rows" data-ls-list>${shell ? '' : issueList(s)}</div></aside>
      <main data-ls-detail>${shell ? '' : detail(s)}</main></div>`}
      `}</div>${s.picking ? picker(s) : ''}`;
}

export function editorPage(s, doc) {
  const first = doc === 'consensus';
  const item = s.edit.item;
  const consensus = !first && s.docs.consensus.body.trim();
  const context = s.hasReference ? `<aside class="ls-reference" tabindex="-1" data-ls-reference aria-label="对照资料">
    <div class="ls-subhead"><h3>对照资料</h3><span class="vc-spacer"></span>${btn('resume-edit','回到编辑','Esc','','ls-quiet')}</div>
    ${consensus ? `<h4>共识.md</h4><div class="ls-md">${markdown(consensus, {reference:true, local:true})}</div>` : ''}
    ${item.body ? `<h4>${esc(item.code)} · 需求描述</h4><div class="ls-md">${markdown(item.body, {reference:true})}</div>` : ''}
    ${item.lastComment ? `<h4>近期评论</h4><div class="ls-md">${markdown(item.lastComment, {reference:true})}</div>` : ''}
  </aside>` : '';
  const tip = first ? '希望交付什么？有哪些约定、范围和限制？' : '写下操作步骤、预期结果，以及希望 Agent 遵循的流程。';
  return `<section class="ls-station ls-edit">
    <header class="ls-top">${icon('sunrise',20)}<b>${esc(s.row.item.code)}</b><span class="ls-trunc">${esc(s.row.item.title)}</span>
      <span class="vc-spacer"></span>${small('finish','保存并返回 · Esc','x')}</header>
    <main class="${context ? 'has-reference' : ''}"><div class="ls-writing">
      <div class="ls-subhead"><h2>${labels[doc]}.md</h2><span class="vc-spacer"></span>
        <small class="ls-muted">${esc(s.host.tilde(s.target.workspace))}</small></div>
      <p class="ls-tip">${tip}</p>
      <div class="ls-editor"></div>
      <div class="ls-editbar"><b data-mode>INSERT</b><span data-count></span><span class="vc-spacer"></span>
        <span data-save role="status"></span></div>
      <div class="ls-bottom">${context ? btn('reference','对照资料','⌘I','','ls-quiet') : ''}<span class="vc-spacer"></span>${btn('finish','保存并返回','⌘S','','ls-quiet')}
        ${btn('next',first?'写验收用例':'回到流程','⌘↵','right','ls-primary')}</div>
    </div>${context}</main></section>`;
}
