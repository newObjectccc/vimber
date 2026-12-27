import { esc, plain } from '../ansi.js';
import { keyHint } from '../bindings/runtime.js';
import { cardTitles } from '../canvas.js';
import { agentName } from '../canvas-dom.js';
import { icon, button, small, provider, disable } from './ui.js';
import { reviewing, progress, sourceName } from './inbox.js';
import { clock, deadline } from './deadlines.js';
import { responseKey } from './follow-up.js';
import { dueText, revisit, attentionOrder } from './brief.js';

const idOf = t => `data-id="${esc(t.id)}"`;
const opt = (op, t, label, glyph, cls = 'quiet tight') => button(op, label, glyph, cls, idOf(t));
const short = (s, n) => s.length > n ? s.slice(0,n).trimEnd() + '…' : s;
const name = s => (s || 'Agent').replace(/^./, c => c.toUpperCase());
const badge = (text, kind = '') => `<span class="db-label ${kind}">${esc(text)}</span>`;
const delivery = t => t.match ? '让 ' + name(t.match.agent) + ' 继续' : '交给 Agent';
const title = t => t.suggestion?.action || t.item.title;
function snooze(t, now, compact) {
  const at = revisit(t,now);
  if (at <= now || t.until) return '';
  return opt('later',t,clock(at) + ' 再看','clock',compact ? 'quiet tight' : 'quiet');
}

function source(i) {
  const suffix = i.source === 'outlook.flagged' && i.received && Number.isFinite(Date.parse(i.received))
    ? clock(Date.parse(i.received)) : i.source === 'linear.mine' ? i.code : '';
  return `<span class="db-source">${provider(i.source, !suffix)}${esc(suffix)}</span>`;
}

function health(h, day) {
  const configured = h.spec.opts.sources, feeds = h.feeds;
  const active = configured.filter(s => h.demo || feeds.some(f => f.source === s && f.connected));
  const bad = h.demo ? [] : configured.filter(s => h.syncErrors.has(s) || feeds.some(f => f.source === s && !f.connected));
  const oldest = Math.min(...feeds.map(f => f.at));
  const min = Math.max(0, Math.floor((day.now - oldest) / 60000));
  const old = !h.demo && feeds.length && min > 30;
  const partial = !h.demo && feeds.some(f => f.more);
  const alert = bad.length ? bad.map(sourceName).join('、') + ' 未同步，结果可能不全' :
    partial ? '尚有未同步内容' : old ? '正在看较早的缓存' : '';
  const coverage = active.length < configured.length ? active.length + '/' + configured.length + ' 来源 · ' : '';
  const status = h.demo ? '示例数据' : h.syncing ? '同步中…' : !active.length ? '连接来源' :
    alert ? '检查来源' : coverage + (min ? min + ' 分钟前' : '刚刚同步');
  const summary = active.map(sourceName).join('、');
  const buttonText = `<button class="db-feeds" data-op="sources" title="${esc(summary || '连接工作来源')}">
    ${active.slice(0,4).map(s => provider(s, false)).join('') || icon('layers')}<span>${esc(status)}</span></button>`;
  const warning = alert ? `<div class="db-warn">${icon('alert')}${esc(alert)}${button('sources', '查看', 'right','quiet tight')}</div>` : '';
  return { buttonText, warning };
}

function toolbar(h) {
  return `<header class="vc-head db-head">
    <h1>${icon(h.spec.view.icon,20)}<span class="vc-trunc">${esc(h.spec.view.title)}</span></h1>
    ${button('library','全部资料','layers','quiet') + small('search','搜索所有资料 · /','search')}
    <span class="vc-spacer"></span>
    ${h.demo ? button('live','回到我的工作','back','db-demo-switch') + small('reset-demo','重置示例','sync') :
    (h.canDemo && (h.feeds.length || h.day.all.length || h.day.count || h.day.running.length) ? button('sandbox','看示例','play','quiet') : '') + (h.feeds.length ? small('sync','同步来源','sync', disable(h.syncing)) : '')}
    ${button('add','加一件事','plus','quiet db-add','title="粘贴一件事 · a"') + small('manager','插件管理','plugin') + small('close','返回画布 · Esc','x')}
  </header>`;
}

function summary(h, day) {
  const pieces = [];
  if (day.count) pieces.push(`<span class="db-total"><b>${day.count}</b> 件等你处理</span>`);
  if (day.risks.length) pieces.push(`<button class="db-risk-link" data-op="risks" aria-pressed="${!!h.onlyRisk}">${icon('alert',14)} ${day.risks.length} 件有风险</button>`);
  if (day.later.length) pieces.push(`<button class="db-jump" data-op="jump-later">${day.later.length} 件稍后看</button>`);
  return pieces.length ? `<div class="db-overview">${pieces.join('<span>·</span>')}</div>` : '';
}

export function evidence(items, now, demo, suggestion) {
  return items.map(i => {
    const date = deadline(i, now);
    const cited = suggestion?.source === i.id;
    const label = [i.code !== sourceName(i.source) ? i.code : '', i.stage, i.priority === 1 ? '紧急' : '',
      date ? (date.unknown ? [i.due,i.dueZone].filter(Boolean).join(' ') + ' · 时区待核对' : date.label) : '未设期限'].filter(Boolean);
    return `<section class="db-original">
      <div class="vc-row">${provider(i.source)}<span>${esc(label.join(' · '))}</span><span class="vc-spacer"></span>
        ${i.url && !demo ? button('original','打开原文','external','quiet tight',idOf(i)+' data-version="'+esc(i.version)+'"') : ''}</div>
      <strong>${esc(i.title)}</strong>
      ${cited ? `<blockquote>${icon('spark',13)} “${esc(suggestion.quote)}”</blockquote>` : ''}
      ${i.body ? `<div class="vc-copyable">${esc(i.body)}</div>` : ''}
      ${i.source === 'outlook.flagged' ? '<small>邮件预览 · 不含附件</small>' : ''}</section>`;
  }).join('');
}

function context(h, t, compact = false) {
  if (h.expanded !== t.id) return '';
  const canPin = !t.due && !t.risk;
  const explanation = t.match ? `<p>${icon('terminal',14)} ${agentName(t.match)} · ${esc(cardTitles(h.state.cards)(t.match))} · 编号相同，接续前请核对。</p>` : '';
  return `<div class="db-evidence">
    ${compact && t.suggestion ? `<p>${icon('spark',14)} ${esc(t.suggestion.why)}</p>` : ''}
    ${t.items.length > 1 ? `<p>${icon('link',14)} ${t.key ? '共同提及 ' + esc(t.key) : '同一封邮件的往来'} · 按最早的已知截止时间排列</p>` : ''}
    ${explanation}${evidence(t.items, h.day.now, h.demo, t.suggestion)}
    <div class="vc-actions db-tools">
      ${t.reply || t.personal ? opt('prepare',t,'交给 Agent','terminal') : ''}
      ${!t.reply && !t.personal && t.items.some(i=>i.source==='outlook.flagged') ? opt('reply',t,'先写回复','reply') : ''}
      ${t.personal ? opt('reply',t,'自己写回复','reply') : ''}
      ${!h.demo && !t.until && !h.organizing ? opt('one',t,'只整理这件','spark') : ''}
      ${canPin ? opt(t.pinned ? 'unmark' : 'pin',t,t.pinned ? '取消今天处理' : '今天处理','pin') : ''}
      ${compact ? snooze(t,h.day.now,true) : ''}
      ${compact || !(t.reply || t.personal) ? opt('handled',t,t.reply ? '我已回复' : '我已处理','check') : ''}
      <span class="vc-spacer"></span>${opt('evidence',t,'收起','down')}
    </div></div>`;
}

function cta(t, large) {
  if (t.personal) return opt('decide',t,'查看并决定','eye',large ? 'primary arrow' : 'db-minor');
  const reply = t.reply;
  const text = reply ? (t.suggestion?.draft ? '看回复草稿' : '写回复') : delivery(t);
  return opt(reply ? 'reply' : 'prepare',t,text,reply ? 'reply' : large ? 'right' : 'terminal',large ? 'primary arrow' : 'db-minor');
}

function label(t) {
  const due = dueText(t);
  const bits = [];
  if (t.risk && !t.date?.overdue) bits.push(badge(t.risk, 'warn'));
  bits.push(`<time>${icon('clock',14)}${esc(due)}${t.date && !t.date.unknown && !t.date.dayOnly && !t.date.overdue ? ' 前' : ''}</time>`);
  if (t.suggestion && !t.risk && !t.due && !t.pinned) bits.push(badge('AI 建议'));
  return bits.join('');
}

function explain(t) {
  if (t.suggestion) return t.suggestion.why;
  const related = t.items.length > 1 ? '另有 ' + (t.items.length - 1) + ' 条相关资料。' : '';
  const origin = t.requested || t.date?.item || t.item;
  let body = (origin.body || '').trim();
  if (origin.source === 'manual' && body.split('\n',1)[0].trim() === origin.title) body = body.slice(origin.title.length).trim();
  if (body) return (origin.source === 'manual' ? '' : sourceName(origin.source) + ' 原文 · ') + short(body.replace(/\s+/g,' '),100);
  if (t.match) return related + '发现同编号的 ' + name(t.match.agent) + ' 会话，可以接着上次的上下文继续。';
  if (t.reply) return related + '先核对来信，再准备回复。';
  if (t.personal) return related + '打开原文核对，决定是否需要回应。';
  return related + (t.risk ? '请先核对影响范围，再决定如何处理。' : '下一步先看看交给谁，确认后才会开始。');
}

function first(h, t) {
  const meta = t.suggestion ? (h.demo ? 'AI 示例' : 'Codex 建议') : t.pinned ? '' : t.due ? '来源截止时间' : '建议关注';
  return `<article class="db-first db-selectable${t.risk ? ' db-at-risk' : ''}" data-cursor="${esc(t.id)}">
    <div class="db-meta"><b>现在先做</b>${label(t)}<span class="vc-spacer"></span>
      ${meta ? `<small>${icon(t.suggestion ? 'spark' : 'bookmark',14)} ${esc(meta)}</small>` : ''}</div>
    <h2>${esc(title(t))}</h2>
    <p class="db-why">${esc(explain(t))}</p>
    <div class="db-origin">
      <button data-op="evidence" ${idOf(t)} aria-expanded="${h.expanded === t.id}">
        ${t.items.slice(0,3).map(source).join('<i>+</i>')}${t.items.length > 3 ? ' +' + (t.items.length - 3) : ''}
        <span>${h.expanded === t.id ? '收起原文' : '看原文'}</span>${icon('down',14)}
      </button>
    </div>
    <div class="vc-actions">${t.until ? '' : cta(t,true)}
      ${t.reply || t.personal ? opt('handled',t,t.reply ? '我已回复' : '我已处理','check','quiet') : ''}
      ${snooze(t,h.day.now,false)}
      ${t.until ? opt('unmark',t,'现在处理','back','quiet') : ''}
    </div>${context(h,t)}</article>`;
}

function copied(h,t,stamp,op) {
  if (!stamp || h.copiedReply !== stamp) return '';
  return `<div class="db-copied vc-row vc-wrap" role="status">${icon('check',14)} 草稿已复制。请到原应用发出，再回来标记。
    ${opt(op,t,'我已回复','check','outline tight')}</div>`;
}

function row(h,t) {
  const category = t.reply ? '等你回复' : t.personal ? '等你决定' : t.match ? '已有会话' : '';
  const why = t.suggestion && !t.due && !t.risk && !t.pinned ? 'AI 建议' : t.pinned ? '我选的今天' : '';
  return `<article class="db-next db-selectable" data-cursor="${esc(t.id)}">
    <div class="vc-row"><button class="db-open" data-op="evidence" ${idOf(t)} aria-expanded="${h.expanded === t.id}">
      <time class="${t.risk ? 'alert' : ''}">${esc(dueText(t))}</time>
      <span class="db-line"><strong>${esc(title(t))}</strong>
        <span>${t.risk && !t.date?.overdue ? badge(t.risk,'warn') : ''}
          ${t.items.slice(0,2).map(i => provider(i.source)).join('')}${t.items.length > 2 ? '+' + (t.items.length - 2) : ''}
          ${esc(why || category)}${icon('down',13)}</span></span></button>
      ${t.until ? opt('unmark',t,'现在处理','back','db-minor') : cta(t,false)}</div>
    ${t.reply && h.expanded !== t.id ? copied(h,t,t.stamp,'handled') : ''}
    ${context(h,t,true)}</article>`;
}

// Keep the source title intact. When two canvas cards have the same name,
// show the same number here as in the reader and the handoff confirmation.
function signalTitle(s, titleOf) {
  if (!s.card) return s.title;
  const display = titleOf(s.card);
  if (display === s.card.title) return s.title;
  return s.title === s.card.title ? display : display + ' · ' + s.title;
}

function spotlight(h,s,titleOf) {
  const title = signalTitle(s,titleOf);
  const sample = s.state === 'waiting' && question(s.card);
  const where = h.state.workspaces.find(w => w.path === s.ws)?.name;
  const task = s.prompt || '等你回应';
  const label = s.run ? s.prompt || '看进度' : s.state === 'verify' ? '核对发送' : '查看会话';
  const description = sample ? title : s.run?.message || (s.state === 'verify'
    ? '先查看终端是否收到上次输入，避免重复发送。核对后可在画布用 :checked 解除。'
    : '先查看会话上下文，按 i 接回终端，按 q 回到今天。');
  return `<article data-cursor="${esc(s.id)}" class="db-first db-spot db-wait${s.risk ? ' db-at-risk' : ''}">
    <div class="db-meta"><b>${esc(task)}</b>${s.risk && s.risk !== task ? badge(s.risk,'warn') : ''}
      ${s.date ? `<time>${esc(s.date.label)}</time>` : ''}
      <span class="vc-spacer"></span>${icon('terminal',15)}${agentName(s)}${where ? `<span class="vc-trunc">· ${esc(where)}</span>` : ''}</div>
    <h2>${esc(sample || title)}</h2>
    <p class="db-why">${esc(description)}</p>
    <div class="vc-actions">${opt('signal',s,label,'right','primary arrow')}
      ${s.linked?.items?.length || s.related?.length ? opt('signal-material',s,'看相关资料','link') : ''}</div>
    </article>`;
}

function noFocus(h,d) {
  let top = '今天还没有明确的截止项', copy = '你可以从下面挑一件安排在今天。', actions = '';
  if (h.onlyRisk) { top = '需要留意的风险来自会话'; copy = '请查看相关的会话和流程。'; }
  else if (!h.demo && !h.feeds.length && !d.rest.length && !d.running.length) {
    top = '今天想先做什么？';
    const names = h.spec.opts.sources.map(sourceName);
    const paste = keyHint('station.paste','⌘V');
    copy = '按 ' + paste + ' 粘贴邮件或需求，确认后再加入今天。' + (names.length ? '也可从 ' + names.join('、') + ' 收集。' : '');
    actions = button('paste-task','粘贴第一件事','copy','primary arrow','title="从剪贴板粘贴文字 · ' + esc(paste) + '"') + (names.length ? button('sources','连接来源','layers','outline') : '')
      + (h.canDemo ? button('sandbox','试试示例','play','quiet') : '');
  } else if (!d.rest.length) {
    top = d.running.length ? '先让 Agent 继续' : '当前资料里没有待办';
    copy = d.running.length ? '需要回应、复审有分歧或交付待验收时，会在这里提示你。' : '可以查看资料，或同步新的工作。';
    actions = h.demo ? button('reset-demo','重置示例','sync','outline') : h.feeds.length ?
      button('sync','重新同步','sync','outline') : button('add','加一件事','plus','outline');
  } else if (!h.organizing && !d.rest.some(t => t.suggestion)) {
    actions = button('arrange', '挑出重点', 'spark','outline') + button('library','自己挑选','layers','quiet');
  }
  return `<div class="db-empty">${icon('sunrise',26)}<h2>${esc(top)}</h2><p>${esc(copy)}</p><div class="vc-actions">${actions}</div></div>`;
}

function heading(text, count, action='') {
  return `<div class="db-heading"><h3>${esc(text)}</h3><span>${count}</span><span class="vc-spacer"></span>${action}</div>`;
}

function response(h, entry, lead) {
  const { item, run, intent } = entry;
  const decision = intent === 'decision';
  const verb = decision ? '查看并决定' : '准备回复';
  const done = run.phase === 'accepted';
  const note = done ? '修改已验收。' : '当前进度 · ' + progress(run) + '。';
  const open = opt('response',entry,verb,decision ? 'eye' : 'reply',lead ? 'primary arrow' : 'db-minor');
  const status = opt('response-done',entry,decision ? '我已处理' : '我已回复','check','quiet');
  const ask = (item.body || '').split(/[。！？\n]/).find(line => /请|需要你|麻烦|please|could you/i.test(line));
  const attrs = `data-cursor="${esc(entry.id)}"`;
  if (!lead) return `<article class="db-next db-selectable" ${attrs}><div class="vc-row">
      <button class="db-open" data-op="response-flow" ${idOf(entry)}><time class="${entry.risk ? 'alert' : ''}">${esc(dueText(entry))}</time>
      <span class="db-line"><strong>${esc(item.title)}</strong><span>${provider(item.source)}${done ? '已验收' : esc(progress(run))} · ${decision ? '待决定' : '待回复'}</span></span></button>
      ${open}</div>${decision ? '' : copied(h,entry,responseKey(item),'response-done')}</article>`;
  return `<article class="db-first db-selectable${entry.risk ? ' db-at-risk' : ''}" ${attrs}>
    <div class="db-meta"><b>${decision ? '需要你决定' : '等你回复'}</b>${label(entry)}<span class="vc-spacer"></span>${provider(item.source)}</div>
    <h2>${esc(item.title)}</h2>
    <p class="db-why">${esc(note)}${esc(ask ? short(ask.trim(),115) : decision ? '请到原应用完成决定' : '请到原应用发出回复')}。</p>
    <div class="db-origin">${button('response-flow',done ? '看验收结果' : '查看进度','flow','quiet tight',idOf(entry))}</div>
    <div class="vc-actions">${open}${status}</div></article>`;
}

function work(h,d,titleOf) {
  const plan = h.onlyRisk ? d.risks.filter(t => !d.running.includes(t)).sort(attentionOrder) : d.queue;
  const [lead, ...others] = plan;
  const more = others.length > 4 && !h.showMore;
  const rest = !h.onlyRisk && d.rest.length;
  const expanded = h.showRest ?? !lead;
  const display = (t, main) => t.intent ? response(h,t,main) : t.items ? main ? first(h,t) : row(h,t)
    : main ? spotlight(h,t,titleOf) : signal(h,t,titleOf,true);
  return `<section class="db-plan">
    ${lead ? display(lead,true) : d.later.length && !h.onlyRisk ? '' : noFocus(h,d)}
    ${others.length ? heading(h.onlyRisk ? '还需留意' : '接下来',others.length) + others.slice(0,more ? 4 : undefined).map(t => display(t,false)).join('') : ''}
    ${more ? button('more','展开另外 ' + (others.length - 4) + ' 件','down','quiet') : ''}
    ${!h.onlyRisk && d.later.length ? `<section data-later>${heading('稍后再看',d.later.length)}${d.later.map(t => row(h,t)).join('')}</section>` : ''}
    ${rest ? `<button class="db-disclosure" data-op="rest" aria-expanded="${!!expanded}">
      ${icon(expanded?'down':'chevron',14)} 其他日期与未排期 <span>${d.rest.length}</span></button>
      ${expanded ? d.rest.slice(0,h.restLimit || 8).map(t => row(h,t)).join('') : ''}
      ${expanded && d.rest.length > (h.restLimit || 8) ? button('rest-more','查看更多','down','quiet') : ''}` : ''}
  </section>`;
}

export function question(c) {
  return c?.question || (c?.preview || []).map(line => plain(line).trim()).reverse()
    .find(line => /[?？]$/.test(line) && line.length >= 6 && !/^(?:[$>❯]|.*\bshortcuts\b)/i.test(line)) || '';
}

function pipeline(r) {
  const review = reviewing(r);
  return `<div class="db-pipe"><span class="${r.delivery ? 'good' : 'live'}">${icon(r.delivery ? 'check' : 'terminal',13)}开发</span>
    ${r.review ? `<i></i><span class="${r.verdict ? 'good' : review ? 'live' : ''}">${icon('shield',13)}复审</span>` : ''}
    <i></i><span class="${r.phase === 'verdict' ? 'live' : ''}">验收</span></div>`;
}

function signal(h,s,titleOf,compact = false) {
  const title = signalTitle(s,titleOf);
  const ws = h.state.workspaces.find(w => w.path === s.ws)?.name;
  const detail = s.state === 'waiting' ? question(s.card) : '';
  const action = s.run ? s.prompt || progress(s.run) : s.state === 'verify' ? '只读核对' :
    s.state === 'waiting' && s.prompt !== '等你回应' ? s.prompt : '查看会话';
  const risk = s.risk ? badge(s.risk,'warn') : '';
  const context = s.linked?.items || s.related;
  if (compact) return `<article class="db-next db-wait db-selectable" data-cursor="${esc(s.id)}">
    <div class="vc-row"><button class="db-open" data-op="signal" ${idOf(s)}>
      <time>${s.date ? esc(s.date.label) : '等你'}</time>
      <span class="db-line"><strong>${esc(detail || title)}</strong>
        <span>${risk}${agentName(s)} ${esc(ws || '')}${detail ? ' · '+esc(title) : ''}</span></span></button>
      ${opt('signal',s,action,'right','db-minor')}</div>
    ${context?.length ? opt('signal-material',s,'查看相关资料 · ' + context.length,'link') : ''}</article>`;
  return `<div class="db-agent db-selectable${s.waiting ? ' db-wait' : ''}" data-cursor="${esc(s.id)}">
    <button data-op="signal" ${idOf(s)} class="db-agent-open">
      <span class="vc-row db-agent-meta"><i></i>${agentName(s)}
        <span class="vc-trunc" title="${esc(s.ws || ws || '')}">${esc(ws || '')}</span><span class="vc-spacer"></span>${risk || icon('chevron',14)}</span>
      <strong>${esc(detail || title)}</strong>
      ${detail ? `<span class="db-agent-note">${esc(title)}</span>` : ''}
      ${s.date ? `<span class="db-agent-note">${esc(s.date.label)}</span>` : ''}
      ${s.run ? pipeline(s.run) : ''}
      ${s.waiting ? `<span class="db-agent-go">${esc(action)} ${icon('right',14)}</span>` : ''}
    </button>
    ${context?.length ? opt('signal-material',s,'查看相关资料 · ' + context.length,'link') : ''}</div>`;
}

function rail(h,d,titleOf) {
  const busy = d.running.filter(t => !h.onlyRisk || t.risk);
  if (!busy.length) return '';
  return `<aside class="db-rail">
    ${heading(h.onlyRisk ? '进行中的风险' : 'Agent 在做',busy.length)}
    ${busy.map(s => signal(h,s,titleOf)).join('')}
  </aside>`;
}

export function daily(h,d) {
  const titleOf = cardTitles(h.state.cards);
  const date = new Date(d.now).toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'short'}).replace('周',' · 周');
  const { buttonText, warning } = health(h,d);
  const loading = h.organizing;
  const progress = rail(h,d,titleOf);
  const empty = !h.demo && !h.feeds.length && !d.count && !d.running.length && !d.all.length;
  const eligible = d.all.filter(t => !t.busy && !t.until);
  const arranged = eligible.filter(t => t.suggestion).length;
  const used = h.insights?.get(h.spec.id)?.goal;
  const hint = h.demo && h.sample.mode === 'quick' ? '我现在只有 15 分钟' : !h.demo && arranged ? used : '';
  const ai = h.demo ? button('arrange','试试 AI 安排','spark','db-arrange') :
    loading ? button('stop-brief','整理中 · 停止','x','db-arrange') :
    eligible.length ? button('arrange',arranged ? '重新安排' : '让 AI 排顺序','spark','db-arrange') : '';
  const focus = hint || (arranged && !h.demo) ? `<div class="db-aim vc-row">${icon('spark',14)}
      <span class="vc-trunc" title="${esc(hint || '')}">${esc(hint || 'Codex 已整理')}</span>
      ${!h.demo ? `<small>${arranged} / ${eligible.length} 件</small>` : ''}
      ${!h.demo && arranged < eligible.length && !loading ? button('next-batch','整理下一批','right','quiet tight') : ''}
      <span class="vc-spacer"></span>${loading ? '' : small('local','恢复本地排序','x')}</div>` : '';
  const undo = h.undoResponse ? `<div class="db-undo vc-row" role="status">${icon('check')}<span class="vc-trunc">已标记处理完毕 · ${esc(h.undoResponse.item.title)}</span>${button('response-undo','撤销','back','quiet tight')}</div>` : '';
  return toolbar(h) + `<main class="db-scroll" data-scroll="day"><div class="db-wrap">
    <div class="db-top"><div>
      <div class="db-date">${h.demo ? badge('示例 · ' + clock(d.now),'demo') : ''}${esc(date)}</div>
      <div class="db-intro"><h2>今天</h2>${summary(h,d)}</div>
    </div><div class="db-top-actions">${ai}${h.demo || empty || !h.spec.opts.sources.length ? '' : buttonText}</div></div>
    ${warning}${focus}${undo}${h.onlyRisk ? `<div class="db-warn">只看风险 ${button('risks','显示全部','x','quiet tight')}</div>` : ''}
    ${h.briefError && !h.demo ? `<div class="db-warn">${icon('alert')}${esc(h.briefError)} ${button('arrange','重试','spark','quiet tight')}</div>` : ''}
    <div class="db-columns${progress ? '' : ' db-solo'}">${work(h,d,titleOf)}${progress}</div>
  </div></main>`;
}

export function handoff(h, detail) {
  return `<header class="vc-head">${button('back','今天','back','quiet')}
      <h1>确认安排</h1><span class="vc-spacer"></span>${h.demo ? badge('示例 · 不会执行','demo') : ''}</header>
    <section class="vc-detail db-handoff">${detail(h)}</section>`;
}
