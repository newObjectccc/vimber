import { esc } from '../ansi.js';
import { cardTitles } from '../canvas.js';
import { agentName } from '../canvas-dom.js';
import { block, button, icon, provider, disable } from './ui.js';
import { choices, sameVersion, statusLabel } from './inbox.js';
import { personalRequest, answered } from './follow-up.js';
import { deadline } from './deadlines.js';
import { validProposal } from './handoff.js';

const line = (glyph,label,body) => `<div class="db-step">
  <span>${icon(glyph,18)} ${label}</span><div>${body}</div></div>`;

function handoffSummary(h,items,card,workspace,quick) {
  const f = h.form;
  const person = card || f;
  const title = card ? cardTitles(h.state.cards)(card) : '';
  const label = card ? `继续「${esc(title)}」` : '新建会话';
  const path = card?.cwd || workspace.path;
  const where = `<strong>${agentName(person)} · ${esc(workspace.name)}</strong>
    <p>${label}${card ? ' · '+esc(statusLabel[h.status(card)] || '待核对') : ''}</p>
    ${h.demo ? '' : `<small class="vc-path">${esc(h.host.tilde(path))}</small>`}`;
  const sources = items.map(i => `<div class="vc-row">${provider(i.source)}<span>${esc(i.title)}</span></div>`).join('');
  const originals = items.map(i => `<div class="db-input"><strong>${esc(i.title)}</strong>
    <div class="vc-copyable">${esc(i.body || '没有补充说明')}</div></div>`).join('');
  const content = h.demo ? originals : h.proposal?.prompt ? `<pre class="vc-code vc-prompt">${esc(h.proposal.prompt)}</pre>` : '';
  const notes = f.notes ? `<p class="vc-copyable">${esc(f.notes)}</p>` : '';
  const review = !f.review ? '由你直接验收。' :
    h.demo ? '另开一个会话检查，再由你验收。' :
    f.auto ? '交付后自动开新会话检查，最后由你验收。' :
    quick ? '选自动执行，交付后会另开会话检查，最后由你验收。' :
    '你先确认交付，再把检查任务发给新会话。';
  const brief = `<div class="db-attachments">${sources}</div>${notes}
    <div class="vc-row vc-wrap db-plan-tools">
      ${content ? block(h.demo ? '看完整原文' : '看完整内容',content) : ''}
      ${!f.notes && f.suggestion ? button('adopt','看 AI 建议','spark','quiet tight') : ''}
      ${button('notes',f.notes ? '编辑说明' : '补充一句','plus','quiet tight')}
    </div>`;
  const pending = items.filter(i => !answered(h.state,i) && personalRequest(i));
  const remind = pending.map(i => {
    const date = deadline(i,h.demo ? h.sample.now : Date.now());
    const verb = personalRequest(i) === 'reply' ? '回复' : '决定';
    return `<p class="db-keep">${icon('clock',15)} ${date ? esc(date.label)+' · ' : ''}${esc(i.title)} · 等你${verb}</p>`;
  }).join('');
  return `<div class="db-steps">
    ${line('terminal','交给谁',where)}
    ${line('doc','发什么',brief)}
    ${line('shield','做完后',`<p>${review}</p>${remind}`)}
    </div>`;
}

function effect(h, quick) {
  if (h.demo) return '仅演示，不会改动项目。';
  if (h.proposal?.delivery) return '会发送到原会话，可能消耗模型额度。';
  if (quick) return '自动执行使用独立目录，下一步确认授权。';
  if (h.form.auto) return '下一步确认目录和费用。';
  return '先存草稿，稍后由你发送。';
}

export function proposalView(h,row,other,allowed) {
  const f = h.form, proposal = h.proposal;
  if (!f.workspace && !h.demo && !h.state.workspaces.length) {
    return `<div class="vc-detail-body db-pick-project" data-scroll="detail">
      ${icon('folder',30)}<h2>在哪个项目里做？</h2>
      <p class="db-mode">${esc(row.item.title)}</p>
      <div class="vc-actions">${button('choose-project','选项目文件夹','folder','primary arrow')}
        ${button('new-workspace','输入路径','edit','quiet')}</div>
      <p class="vc-sub">选择已有文件夹。这里不会启动 Agent，也不会改动文件。</p>
      </div>`;
  }
  if (f.target === 'new' && !f.agent) {
    return `<div class="vc-detail-body db-pick-project" data-scroll="detail">
      ${icon('terminal',30)}<h2>还没有可用的 Agent</h2>
      <p class="db-mode">这件事还在今天。安装一个支持的命令行工具（如 Codex）后，重新打开应用就能继续。</p>
      <div class="vc-actions">${button('back','回到今天','back','primary arrow')}
        ${button('adjust','查看会话和 Agent','terminal','quiet')}</div></div>`;
  }
  const card = f.target === 'existing' && choices(h.state,h.data,f.workspace).find(c => c.id === f.card);
  const workspace = h.state.workspaces.find(w => w.path === f.workspace);
  const fresh = f.target === 'new';
  const items = [row.item,...f.related.map(link => other.find(o => sameVersion(o.item,link))?.item)];
  const quick = !h.demo && fresh && !f.auto && f.agent === 'codex' && !!proposal?.quick;
  const blocked = !workspace || !allowed || (!fresh && !card) || items.some(i => !i);
  const ready = !blocked && (h.demo || (proposal?.prompt && validProposal(h,proposal)));
  const message = blocked ? '项目、会话或原文有变化，请重新选择。' :
    proposal?.error || (proposal && !ready ? '安排有变化，请先刷新。' : '');
  const label = h.demo ? '模拟派发' : f.auto ? '检查并授权' : proposal?.delivery ? '确认并发送' : '保存草稿';
  const footer = quick ? button('dispatch','只存草稿','doc','quiet',disable(!ready)) +
    button('quick-auto','让 Codex 自动做','right','primary arrow',disable(!ready)) :
    button('dispatch',!ready && !message ? '正在准备…' : label,'right','primary arrow',disable(!ready));
  return `<div class="vc-editor db-proposal">
    <div class="vc-detail-body" data-scroll="detail">
      <h2>${esc(row.item.title)}</h2>
      ${row.prior ? button('compare-accepted','对照上次验收','doc','quiet tight') : ''}
      ${message ? `<p class="vc-note warning">${esc(message)}${blocked ? '' : button('retry-preview','刷新','sync','outline')}</p>`
        : handoffSummary(h,items,card,workspace,quick)}
      ${!blocked && card && !h.demo && ready && !proposal.delivery ? `<p class="db-fallback">${esc(proposal.reason || '暂时无法确认原会话能直接接收消息。')} 不会改发给别的会话。</p>` : ''}
    </div>
    <footer class="vc-footer">${button('adjust','调整安排','edit','outline')}
      <span class="db-effect">${ready ? esc(effect(h,quick)) : ''}</span>${footer}</footer>
  </div>`;
}
