import { esc } from '../../ansi.js';
import { icon } from '../ui.js';
import { stagedList } from './render.js';
import { visibleName } from './model.js';

const label = {commit:'提交',pull:'拉取',push:'推送'};
const scopeNote = (v, s) => `<p class="cd-destination">${icon('branch')}<strong>${esc(s.branch)}</strong>
  <span>${esc(v.h.host.tilde(s.root))}</span></p>`;
const tip = text => `<p class="cd-tip">${esc(text)}</p>`;

// A successful write and a subsequent failed refresh are different outcomes.
// Never offer to repeat the write just because a status query failed.
async function perform(v, task) {
  if (v.busy) return;
  v.busy = 'Git 处理中';
  v.h.host.guide();
  try {
    const response = await task();
    if (v.el.isConnected) {
      v.h.notice(response.message);
      await v.reload();
    }
  } finally {
    v.busy = '';
    if (v.el.isConnected) v.h.host.guide();
  }
}

function confirm(v, title, detail, action, fn) {
  v.dialog = action;
  v.h.ask(title,detail,action+'  ⌘↵',async values => perform(v,() => fn(values)));
  v.h.host.guide();
}

function commit(v) {
  const s = v.status, files = v.sets.staged;
  if (!files.length) return v.h.notice('暂存区为空 · 先按 s 暂存文件，或按 S 暂存改块');
  const count = files.filter(f=>!f.related && !s.private).length;
  const note = count ? `其中 ${count} 个文件没有本会话的编辑记录。请核对全部文件。` :
    s.private ? '只提交这个工作树内已暂存的内容。' : '同一文件也可能有其他会话的改动。请核对已暂存内容。';
  const key = JSON.stringify([s.root,s.branch]);
  const drafts = v.h.commitDrafts ||= new Map();
  const body = scopeNote(v,s)+tip(note)+stagedList(files,s.private)+
    `<label class="cd-message">提交说明<textarea rows="4" name="message" autocapitalize="off" autocomplete="off"
      maxlength="16384" placeholder="简要说明这次修改的原因" spellcheck="false"></textarea></label>`+
    tip('⌘Enter 提交到本地 · Enter 换行 · Esc 返回，保留说明');
  confirm(v,`提交暂存区的 ${files.length} 个文件`,body,'提交', async values => {
    const message = String(values.get('message') || '');
    if (!message.trim()) throw new Error('请填写提交说明');
    const receipt = await v.rpc('commit',{ token:s.token, message });
    drafts.delete(key);
    return receipt;
  });
  const field = v.h.dialog.querySelector('textarea');
  field.value = drafts.get(key) || '';
  field.setSelectionRange(field.value.length,field.value.length);
  field.addEventListener('input', () => field.value ? drafts.set(key,field.value) : drafts.delete(key));
}

async function remote(v, direction) {
  const s = v.status, args = { token:s.token, direction };
  v.busy = '核对目标分支';
  v.h.host.guide();
  let plan;
  try { plan = await v.rpc('preview',args); }
  finally { v.busy=''; if (v.el.isConnected) v.h.host.guide(); }
  if (!v.el.isConnected) return;
  const push = direction === 'push';
  const note = push ? (plan.publish ? '首次推送会发布当前分支，并将它关联到此远端分支。' :
    '推送当前分支的提交，不包含未提交改动。不会强制推送。') :
    '只允许快进到远端分支，不变基、不自动暂存本地改动。';
  const title = (push ? '推送到 ' : '从远端拉取 ')+plan.dest;
  const flow = [esc(s.branch)+' · '+s.head.slice(0,8), esc(plan.dest)];
  if (!push) flow.reverse();
  const detail = scopeNote(v,s)+`<div class="cd-ref"><b>${flow[0]}</b>${icon('right')}<b>${flow[1]}</b></div>`+
    (plan.host ? tip(plan.host) : '')+tip(note)+
    (plan.commits ? `<p class="cd-tip">按本地记录领先 ${s.ahead} 个提交</p><pre class="vc-code">${esc(plan.commits)}</pre>` : '')+
    tip('⌘Enter 确认'+label[direction]+' · Esc 取消');
  confirm(v,title,detail,label[direction], () => v.rpc('sync',{ ...args, confirm:plan.confirm }));
}

function stage(v, hunk) {
  if (!v.file || !v.patch) return v.h.notice('先选中一个文件，等待差异加载完成');
  if (v.scope === 'session') return v.h.notice('会话范围可能包含已提交的内容。按 1 核对工作区或按 3 查看暂存区');
  v.followScroll();
  if (v.data.tooLong || (!v.undo && v.activePatch.kind === 'protected') || v.file.submodule) return v.h.notice('请在终端核对并操作这个文件',true);
  if (hunk && !v.activePatch.hunks) return v.h.notice('此项只能整份操作 · s');
  const args = { token:v.status.token, scope:v.activeScope, path:v.path, stamp:v.activePatch.stamp,
    undo:v.undo, hunk:hunk ? v.activeHunk : null };
  const run = () => v.rpc('stage',args);
  if (!hunk && v.file.index && v.file.work) {
    const verb = v.undo ? '取消暂存' : '暂存整个文件';
    const message = v.undo ? '将该文件的全部暂存改动移回工作区，磁盘内容保留。' :
      '这个文件已部分暂存。继续会用工作区版本替换其暂存内容。';
    return confirm(v,verb,tip(visibleName(v.path))+tip(message)+tip('⌘Enter 确认 · Esc 取消'),verb,run);
  }
  return perform(v,run);
}

export async function act(v, name) {
  if (v.status.readOnly) return v.h.notice('当前仅供审阅。按 Esc 回到会话后再操作 Git。');
  if (v.status.busy) return v.h.notice('仓库有冲突或 Git 操作尚未结束，请在终端处理后按 r 刷新',true);
  try {
    if (name === 'commit') return commit(v);
    if (name === 'stage' || name === 'hunk') return await stage(v,name === 'hunk');
    await remote(v,name);
  } catch (error) {
    if (v.el.isConnected) v.h.notice(error,true);
  }
}

export function choose(v) {
  const h = v.h;
  const cards = [...h.host.state.cards,...h.host.state.archive].filter(c=>!c.kind && c.agent);
  if (!cards.length) return h.notice('请先在画布按 o 新建一个 Agent 会话');
  v.dialog = 'choose';
  h.ask('选择会话', `<input type="search" placeholder="按会话、项目或 Agent 筛选" aria-label="筛选会话">
    <div class="cd-options" role="listbox" aria-label="会话"></div>`+tip('↑ ↓ 或 Ctrl j / k 选择 · Enter 打开 · Esc 返回'),'',null);
  const input = h.dialog.querySelector('input'), list = h.dialog.querySelector('.cd-options');
  let choices, index = Math.max(0,cards.indexOf(v.card));
  const select = n => {
    index = Math.max(0,Math.min(choices.length-1,n));
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    const active = list.children[index];
    active?.setAttribute('aria-selected','true');
    active?.scrollIntoView({block:'nearest'});
  };
  const refresh = () => {
    const q = input.value.trim().toLowerCase();
    choices = cards.filter(c=>[c.agent,h.host.title(c),c.cwd,c.ws].some(t=>t?.toLowerCase().includes(q)));
    list.innerHTML = choices.map((c,i)=>`<button type="button" tabindex="-1" data-item="${i}" role="option">
      <b>${esc(h.host.title(c))}</b><small>${esc(c.agent)} · ${esc(h.host.tilde(c.cwd||c.ws))}${h.host.state.archive.includes(c)?' · 已收起':''}</small></button>`).join('') || tip('没有匹配的会话');
    select(index);
  };
  const pick = i => {
    if (!choices[i]) return;
    h.dialog.close();
    v.start(choices[i]);
  };
  v.pick = () => pick(index);
  v.step = n => select(index+n);
  list.onclick = e => { const el=e.target.closest('[data-item]'); if(el) pick(+el.dataset.item); };
  input.addEventListener('input',()=>{ index=0; refresh(); });
  refresh(); h.host.guide();
}

export function dialogKey(v,e) {
  const { h } = v, k = e.key;
  if (v.dialog === 'repository') return v.picker?.key(e);
  if (k === 'Escape' || (e.ctrlKey && k === '[')) {
    e.preventDefault();
    if (!h.submitting) h.dialog.close();
  } else if (v.dialog === 'choose') {
    if (k === 'Enter') { e.preventDefault(); if (!e.repeat) v.pick(); }
    if (['ArrowUp','ArrowDown'].includes(k) || (e.ctrlKey && /^(j|k|n|p)$/.test(k))) {
      e.preventDefault(); v.step(['j','n','ArrowDown'].includes(k) ? 1 : -1);
    }
  } else if (e.ctrlKey && ['u','d'].includes(k)) {
    e.preventDefault();
    const el = h.dialog.querySelector('.cd-staged') || h.dialog.querySelector('.vc-dialog-body');
    el.scrollBy(0,el.clientHeight * (k === 'd' ? .7 : -.7));
  } else if (k === 'Enter') {
    if (!e.metaKey && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' ||
      e.target.matches('button[type=button]'))) return;
    e.preventDefault();
    if (!e.repeat && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !h.submitting &&
      h.dialog.querySelector('button[type=submit]:enabled')) h.dialog.querySelector('form').requestSubmit();
  }
}
