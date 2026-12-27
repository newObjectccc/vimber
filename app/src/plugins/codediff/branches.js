import { esc } from '../../ansi.js';
import { icon } from '../ui.js';
import { branchLabel, visibleName } from './model.js';

export function changeBranch(v,entries,entry,operation,initial,showBranch) {
  const h=v.h, dialog=h.dialog;
  const create=operation==='new', switching=operation==='switch';
  const name=e=>branchLabel(e.name,e.head);
  const title=create? (initial.worktree?'新建工作树':'新建分支') : switching?'切换本地分支':'为已有分支创建工作树';
  const source=entries.filter(e=>e.head);
  const trees=entries.filter(e=>e.root && !e.missing);
  const options=(rows,selected,label)=>rows.map(e=>`<option value="${esc(e.key)}" ${e===selected?'selected':''}>${esc(label(e))}</option>`).join('');
  const destination=trees.find(e=>e.current) || trees[0];
  const fields=create?`<label>新分支名<input name="branch" placeholder="如 feature/search" value="${esc(initial.name)}"
      maxlength="240" spellcheck="false" autocomplete="off" autocapitalize="off"></label>
    <label>起点 · 仅已提交版本<select name="start">${options(source,entry,e=>name(e)+' · '+e.head.slice(0,8))}</select></label>
    <label class="vc-check"><input type="checkbox" name="worktree" ${initial.worktree?'checked':''}>同时创建独立工作树</label>`:
    `<div class="cd-destination">${icon('branch')}<b>${esc(name(entry))}</b><span>${entry.head.slice(0,8)}</span></div>`+
      (switching?`<label>要切换的目录<select name="tree">${options(trees,destination,e=>visibleName(h.host.tilde(e.root))+' · '+name(e)+(e.current?' · 会话目录':''))}</select></label>`:'');
  const body=`<section class="cd-change">${fields}
    <div class="cd-plan" role="status"></div>
    <div class="cd-alternatives vc-actions" hidden>
      ${switching?'<button type="button" class="vc-button" data-alternative="view">查看该工作树</button><button type="button" class="vc-button" data-alternative="attach">另建独立工作树</button>':''}
    </div>
    <div class="vc-row cd-confirm-hint"><span>⌘Enter 确认 · Esc 取消</span><span class="vc-spacer"></span>
      <button type="button" data-recheck class="vc-button quiet">${icon('sync',14)}重新核对</button>
    </div>
  </section>`;
  let revision=0, delay, preview;
  h.ask(title,body,'确认  ⌘↵',async()=>{
    if(!preview || JSON.stringify(preview.change)!==JSON.stringify(change()))throw new Error('请等待核对完成。');
    const request=preview;
    preview=null;
    v.busy='Git 处理中';
    for(const field of box.querySelectorAll('input,select,button'))field.disabled=true;
    h.host.guide();
    try {
      const receipt=await v.rpc('branchApply',request);
      if(!v.el.isConnected)return;
      const result=receipt.entry;
      if(!result)await v.backToSession();
      else if(!result.root) {
        // Let the host finish closing this confirmation before reopening
        // the list. The new branch is selected but has not been checked out.
        dialog.addEventListener('close',()=>{
          if(v.el.isConnected&&!dialog.open)showBranch(result.key);
        },{once:true});
      }else await v.inspect(result.current?null:result.key,'work');
      h.notice(receipt.message,!result);
    } catch(error) {
      // A failed or stale request always needs another reviewed preview.
      for(const field of box.querySelectorAll('input,select,button'))field.disabled=false;
      requestAnimationFrame(()=>{if(!preview)submit.disabled=true});
      throw error;
    } finally {v.busy=''}
  });
  const box=dialog.querySelector('.cd-change'), form=dialog.querySelector('form'), fieldsByName=form.elements;
  const plan=box.querySelector('.cd-plan'), submit=form.querySelector('[type=submit]');
  const alternatives=box.querySelector('.cd-alternatives');
  const current=()=>dialog.open && v.el.isConnected && box.isConnected;
  function change(){
    if(create)return {op:'create',start:fieldsByName.start.value,name:fieldsByName.branch.value,worktree:fieldsByName.worktree.checked};
    if(switching)return {op:'switch',branch:entry.key,tree:fieldsByName.tree.value};
    return {op:'attach',branch:entry.key};
  }
  function update(debounce=false) {
    if(h.submitting || !current())return;
    const id=++revision, draft=change();
    preview=null;
    clearTimeout(delay);
    submit.disabled=true;
    alternatives.hidden=true;
    form.querySelector('.vc-dialog-error').replaceChildren();
    const label=v.dialog=switching?'切换分支':create&&!draft.worktree?'创建分支':'创建工作树';
    submit.textContent=label+'  ⌘↵';
    h.host.guide();
    plan.classList.remove('cd-warning');
    if(create && !draft.name) {
      plan.textContent=draft.worktree?'新目录从起点提交创建，原目录的未提交文件会留在原处。':'只创建本地分支，当前目录不切换。';
      return;
    }
    plan.textContent='正在核对本地分支和目录…';
    delay=setTimeout(async()=>{
      if(id!==revision||!current())return;
      try {
        await h.host.flush();
        if(id!==revision||!current())return;
        const data=await v.rpc('branchPlan',{change:draft});
        if(id!==revision||!current())return;
        // A ref can advance while this dialog is open. After a recheck,
        // both the selected label and the confirmation must show its new tip.
        if(create)fieldsByName.start.selectedOptions[0].textContent=branchLabel(data.start,data.head)+' · '+data.head.slice(0,8);
        else box.querySelector('.cd-destination span').textContent=data.head.slice(0,8);
        const from=switching?data.from:data.start;
        const origin=branchLabel(from,switching?data.fromHead:data.head);
        const path=data.path?`<p class="vc-row">${icon('folder')}<span>${esc(visibleName(h.host.tilde(data.path)))}</span></p>`:'';
        const effect=switching?
          `切换将更新这个目录的文件。${data.sessions?`使用它的 ${data.sessions} 个会话都会看到变化。`:'当前没有关联会话。'}`:
          data.path?'新工作树只包含已提交内容，原会话和未提交文件保持不变。':'仅创建本地分支，原目录不会切换。';
        plan.innerHTML=`<div class="cd-ref">${operation==='attach'?'':`<b>${esc(origin)}</b>${icon('right')}`}<b>${esc(visibleName(data.name))}</b>
          <small>${esc(data.head.slice(0,8))}</small></div>${path}<p>${esc(effect)}</p>`;
        preview={change:draft,confirm:data.confirm};
        submit.disabled=false;
      } catch(error) {
        if(id!==revision||!current())return;
        plan.classList.add('cd-warning');
        plan.textContent=String(error);
        alternatives.hidden=!switching;
      }
    },debounce?170:0);
  }
  box.addEventListener('input',e=>{if(e.target.name==='branch')update(true)});
  box.addEventListener('change',e=>{if(e.target.name!=='branch')update()});
  box.querySelector('[data-recheck]').onclick=()=>update();
  alternatives.onclick=e=>{
    const action=e.target.closest('[data-alternative]')?.dataset.alternative;
    if(!action||h.submitting)return;
    const tree=trees.find(t=>t.key===fieldsByName.tree.value);
    dialog.close();
    if(action==='view'&&tree)void v.inspect(tree.current?null:tree.key,'work');
    else changeBranch(v,entries,entry,'attach',{},showBranch);
  };
  if(switching)fieldsByName.tree.focus();
  if(create)fieldsByName.branch.select();
  update();
}
