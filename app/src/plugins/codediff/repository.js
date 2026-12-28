import { esc } from '../../ansi.js';
import { icon } from '../ui.js';
import { branchLabel, locations, visibleName } from './model.js';
import { changeBranch } from './branches.js';

const WINDOW_ROWS=32, BUFFER_ROWS=8;

export function history(v) {
  const { count, log } = v.status.comparison;
  v.dialog = 'history';
  v.h.ask(`未进入 main 的提交 · ${count}`, (count>10?'<p class="cd-tip">显示最近 10 条</p>':'')+
    `<pre class="vc-code">${esc(log || '没有可显示的提交记录')}</pre>`, '', null);
  v.h.host.guide();
}

const action = (id,label,glyph='',style='',key='') =>
  `<button type="button" data-ref="${id}" class="vc-button ${style}">${glyph?icon(glyph,15):''}${label}${key?`<kbd>${key}</kbd>`:''}</button>`;

function pickerMarkup() {
  return `<div class="cd-picker">
    <div class="cd-pick-top vc-row">
      ${action('trees','工作树 <small></small>','layers','quiet','w')}
      ${action('branches','本地分支 <small></small>','branch','quiet','b')}
      <span class="vc-spacer"></span>
      <button type="button" data-ref="reload" class="vc-button quiet square" aria-label="刷新分支和工作树" title="刷新">${icon('sync')}</button>
      <button type="button" data-op="dismiss" class="vc-button quiet square" aria-label="关闭" title="关闭 · Esc">${icon('x')}</button>
    </div>
    <div class="cd-pick-find">${icon('search')}<input type="search" placeholder="搜索分支、工作树路径或提交号"
      aria-label="筛选分支和工作树" role="combobox" aria-controls="cd-choices" aria-expanded="true" aria-autocomplete="list"
      spellcheck="false" autocapitalize="off" autocomplete="off"></div>
    <div class="cd-pick-grid cd-pick-labels"></div>
    <div class="cd-choices" role="listbox" tabindex="0" id="cd-choices" aria-label="工作树与本地分支"></div>
    <div class="cd-pick-hint" role="status"></div>
    <div class="cd-pick-actions vc-actions"></div>
  </div>`;
}

function row(entry,i,trees,tilde) {
  const name = branchLabel(entry.name,entry.head);
  const head = entry.head.slice(0,8) || '尚无提交';
  const path = entry.root && visibleName(tilde(entry.root));
  const sub = trees ? `${path} · ${head}` : `${head} · ${visibleName(entry.subject)}`;
  const badge = entry.current ? '会话' : entry.locked ? '锁定' : '';
  const title = [name,path,head].filter(Boolean).join(' · ');
  return `<div class="cd-pick-grid cd-choice" role="option" id="cd-choice-${i}" data-index="${i}" aria-selected="false" title="${esc(title)}">
    <div class="vc-row">${icon(trees?'folder':'branch')}
      <div class="cd-pick-name"><div class="vc-row"><b class="vc-trunc">${esc(name)}</b>${badge?`<small>${badge}</small>`:''}</div>
      <span class="vc-trunc">${esc(sub)}</span></div>
    </div><span class="cd-pending"></span><span class="cd-ahead"></span>
  </div>`;
}

function measurement(el,entry,trees,stat,main) {
  const pending = el.querySelector('.cd-pending'), ahead = el.querySelector('.cd-ahead');
  pending.textContent = entry.missing ? '目录缺失' : !trees ? (entry.root?'已检出':'未检出') :
    !stat ? '…' : stat.unavailable ? '无法读取' : stat.busy ? 'Git 忙碌' : stat.pending ? stat.pending+' 个文件' : '干净';
  pending.classList.toggle('changed',!!(trees && stat?.pending || entry.missing));
  ahead.textContent = !main || !entry.head ? '—' : entry.name==='main' ? '基准' : !stat ? '…' :
    stat.ahead == null ? '未知' : stat.ahead ? stat.ahead+' 个提交' : '0';
  ahead.classList.toggle('unmerged',!!stat?.ahead);
}

export function browse(v, tab, {compare=false, selected=v.status?.location?.key, query=''}={}) {
  const h=v.h;
  if (!v.card || h.dialog.open || v.busy) return;
  h.toast.hidden=true;
  v.dialog='repository';
  h.ask('工作树与分支',pickerMarkup(),'',null);
  const root=h.dialog.querySelector('.cd-picker'), input=root.querySelector('input');
  const list=root.querySelector('.cd-choices'), hint=root.querySelector('.cd-pick-hint'), actions=root.querySelector('.cd-pick-actions');
  const tabs=root.querySelectorAll('[data-ref="trees"],[data-ref="branches"]');
  const picker = v.picker = {key, get searching(){return document.activeElement===input}};
  const focusList=()=>list.focus({preventScroll:true});
  const current=()=>h.dialog.open && root.isConnected && v.el.isConnected && v.picker===picker;
  const trees=()=>tab==='trees';
  let repo, choices=[], index=0, generation=0, measuring=false, frame=0;
  let first=0, reposition=false, measureTimer;
  const stats=new Map();
  input.value=query;
  function position() {
    const box=v.$('belt').getBoundingClientRect();
    const y=box.bottom+6;
    h.dialog.style.setProperty('--cd-pick-top',(innerHeight-y>345?y:14)+'px');
    h.dialog.style.setProperty('--cd-pick-right',Math.max(12,innerWidth-box.right+14)+'px');
  }
  // Changing tabs can resize the list. Moving its dialog in the observer
  // would resize the same list again during that notification.
  const resize=new ResizeObserver(()=>{reposition=true;schedule()});
  resize.observe(v.$('belt'));
  resize.observe(list);
  // The host reuses one <dialog>. WebKit can deliver the previous dialog's
  // queued close event after this picker has already taken its place.
  function closed() {
    if(current())return;
    h.dialog.removeEventListener('close',closed);
    resize.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(measureTimer);
    if(v.picker===picker)v.picker=null;
  }
  h.dialog.addEventListener('close',closed);
  position();
  // A fixed-height row and two spacers preserve the full scrollbar. Filtering
  // or paging through thousands of refs only builds the nearby options.
  const windowStart=top=>Math.max(0,Math.min(choices.length-WINDOW_ROWS,top-BUFFER_ROWS));
  function draw(start) {
    first=start;
    const end=Math.min(choices.length,first+WINDOW_ROWS);
    list.innerHTML=choices.slice(first,end).map((e,i)=>row(e,first+i,trees(),h.host.tilde)).join('') ||
      `<div class="vc-list-empty">${query?'没有匹配项':compare?'没有其他可对比的分支':'还没有本地分支'}</div>`;
    for(let i=first;i<end;i++) {
      const el=list.children[i-first], entry=choices[i];
      el.setAttribute('aria-setsize',choices.length);
      el.setAttribute('aria-posinset',i+1);
      measurement(el,entry,trees(),stats.get(entry.key),repo.main);
    }
    highlight();
  }
  function highlight() {
    const el=choices[index] && list.children[index-first];
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    el?.setAttribute('aria-selected','true');
    for(const target of [input,list]) {
      if(el)target.setAttribute('aria-activedescendant',el.id);
      else target.removeAttribute('aria-activedescendant');
    }
  }
  function positionRows(reveal=false) {
    if(!choices.length)return 0;
    const height=parseFloat(getComputedStyle(list.firstElementChild).height);
    if(!height)return 0;
    const scrollTop=list.scrollTop;
    const top=reveal ? index : Math.floor(scrollTop/height);
    const start=windowStart(top);
    const moved=start!==first;
    if(moved)draw(start);
    list.style.setProperty('--before',first*height+'px');
    list.style.setProperty('--after',Math.max(0,choices.length-first-WINDOW_ROWS)*height+'px');
    // WebKit clamps scrollTop to the spacer height while replacing the rows.
    // Preserve the user's position, including a direct jump to the last row.
    if(moved && !reveal)list.scrollTop=scrollTop;
    return height;
  }
  function schedule() {
    if (frame) return;
    // WebKit can suspend frames for an obscured window. Never hold the
    // repository stats request hostage to the next visible paint.
    const next = () => {
      cancelAnimationFrame(frame);
      clearTimeout(measureTimer);
      frame=0;
      if(!current())return;
      if(reposition){reposition=false;position()}
      void measure();
    };
    frame=requestAnimationFrame(next);
    measureTimer=setTimeout(next,120);
  }
  async function measure() {
    if (!current() || !repo || !choices.length) return;
    const height=positionRows();
    if (!height || measuring) return;
    const start=Math.max(0,Math.floor(list.scrollTop/height)-1);
    const rows=choices.slice(start,Math.ceil((list.scrollTop+list.clientHeight)/height)+1)
      .filter(e=>!stats.has(e.key)).slice(0,16);
    if (!rows.length) return;
    const version=generation;
    measuring=true;
    let result;
    try {result=await v.rpc('stats',{keys:rows.map(e=>e.key)})}
    catch { /* Unavailable counts must never be rendered as zero. */ }
    finally {measuring=false}
    if(!current())return;
    if(version===generation) {
      for(const entry of rows) {
        const match=result?.rows.find(r=>r.key===entry.key && r.head===entry.head);
        stats.set(entry.key,match && result.main===repo.main ? match : {unavailable:true});
      }
      for(const el of list.children) {
        const entry=choices[+el.dataset.index];
        if(entry && rows.includes(entry))measurement(el,entry,trees(),stats.get(entry.key),repo.main);
      }
    }
    schedule();
  }
  function select(next) {
    index=Math.max(0,Math.min(choices.length-1,next));
    const e=choices[index];
    if(e) {
      if(index<first || index>=first+list.children.length)positionRows(true);
      highlight();
      list.children[index-first].scrollIntoView({block:'nearest'});
    }
    const create=action('new',trees()?'新建工作树':'新建分支','plus');
    const cmp=action('compare','对比 main','diff',(!e?.root||compare)?'primary':'quiet',compare || !e?.root?'↵':'⇧↵');
    const open=action('open',e?.current?'查看会话目录':'查看工作树','eye',compare?'quiet':'primary',compare?'':'↵');
    let controls=repo.entries.some(b=>b.head)?create:'';
    controls+='<span class="vc-spacer"></span>';
    if(!e) {
      hint.textContent=input.value ? '没有匹配项，换一个关键词或清空筛选。':
        compare?'选择“本地分支”可以从 main 创建新分支。':'完成首次提交后即可新建分支。';
      if(input.value) controls+=action('clear','清空筛选');
    } else {
      const path=e.root && visibleName(h.host.tilde(e.root));
      const canCompare=e.name!=='main' && repo.main && e.head;
      if(e.root) {
        hint.textContent=e.missing?'目录已移走或无法访问。'+(canCompare?'可以查看已提交差异。':''):
          compare?'按 Enter 与 main 对比，仅包含已提交改动。':
          !trees()?`已在 ${path} 检出，可直接查看这个工作树。`:
          e.current?'双击或按 Enter 查看。浏览工作树不会切换分支。':`只读查看 ${path}，会话目录保持不变。`;
        if(canCompare && !compare)controls+=cmp;
        if(!e.missing)controls+=open;
        if(canCompare && compare)controls+=cmp;
      } else {
        hint.textContent=canCompare?'按 Enter 只读对比。也可新建独立工作树，或在指定目录切换分支。':
          '可以新建独立工作树，或在指定目录切换分支。';
        controls+=action('attach','独立工作树…','folder','quiet')+
          action('switch','切换分支…','branch',canCompare?'':'primary',canCompare?'⌥↵':'↵');
        if(canCompare)controls+=cmp;
      }
      if(!repo.main && e.head)hint.textContent+=' 没有本地 main 分支，无法对比。';
    }
    actions.innerHTML=controls;
  }
  function markTab() {
    for(const button of tabs)button.setAttribute('aria-pressed',String(tab===button.dataset.ref));
  }
  function filter(preferred) {
    if(!repo)return;
    const all=locations(repo.entries,trees(),input.value);
    choices=compare ? all.filter(e=>e.name!=='main'&&e.head) : all;
    query=input.value;
    root.querySelector('.cd-pick-labels').innerHTML='<span>'+(trees()?'分支 / 目录':'分支 / 最近提交')+
      '</span><span>'+(trees()?'未提交文件':'工作树')+'</span><span>未进 main</span>';
    list.scrollTop=0;
    list.style.removeProperty('--before');
    list.style.removeProperty('--after');
    index=Math.max(0,choices.findIndex(e=>e.key===preferred));
    draw(windowStart(index));
    positionRows(true);
    select(index);
    schedule();
  }
  async function load() {
    const id=++generation;
    repo=null;choices=[];stats.clear();actions.replaceChildren();
    hint.textContent='正在读取本地 Git…';
    list.replaceChildren();
    list.style.removeProperty('--before');
    list.style.removeProperty('--after');
    highlight();
    try {
      await h.host.flush();
      if(!current() || id!==generation)return;
      const data=await v.rpc('repository');
      if(!current() || id!==generation)return;
      repo=data;
      for(const button of tabs)button.querySelector('small').textContent=locations(repo.entries,button.dataset.ref==='trees').length;
      filter(selected);
    } catch(err) {
      if(!current() || id!==generation)return;
      hint.textContent=String(err);
      actions.innerHTML=action('reload','重试','sync');
    }
  }
  function show(op) {
    const e=choices[index];
    if(op==='trees'||op==='branches') {
      tab=op;compare=false;markTab();filter(e?.key);
      if(!picker.searching)focusList();
      return;
    }
    if(op==='reload'){selected=e?.key;void load();return}
    if(op==='clear'){input.value='';filter();input.focus();return}
    if(!repo)return;
    if(op==='open' && e && !e.root && (!repo.main || e.name==='main'))op='switch';
    if(op==='new'||op==='switch'||op==='attach') {
      const entry=e || repo.entries.find(x=>x.key===v.status?.location?.key && x.head) || repo.entries.find(x=>x.head);
      if(!entry)return;
      h.dialog.close();
      changeBranch(v,repo.entries,entry,op,{worktree:trees(),name:e?'':input.value.trim()},
        key=>browse(v,'branches',{selected:key}));
      return;
    }
    if(!e)return;
    const cmp=op==='compare' || !e.root;
    if(cmp && (!repo.main || e.name==='main' || !e.head)){
      hint.textContent=!repo.main?'请先准备本地 main 分支。':'请选择 main 以外且已有提交的分支。';return;
    }
    if(!cmp && e.missing){hint.textContent='工作树目录无法访问，请刷新后重新选择。';return}
    h.dialog.close();
    void v.inspect(e.current?null:e.key,cmp?'compare':'work');
  }
  function key(e) {
    const k=e.key;
    if(k==='Escape'||e.ctrlKey&&k==='['){
      e.preventDefault();
      if(e.repeat)return;
      if(picker.searching)focusList();
      else h.dialog.close();
      return;
    }
    if(!picker.searching && !e.ctrlKey && !e.metaKey && !e.altKey && ['w','b','B','/'].includes(k)){
      e.preventDefault();
      if(k==='/')input.focus();
      else show(k==='w'?'trees':'branches');
      return;
    }
    if(e.target.tagName==='BUTTON' && k==='Enter')return;
    if(k==='Enter'){
      e.preventDefault();
      if(e.repeat)return;
      if(e.altKey && choices[index] && !choices[index].root)show('switch');
      else show(e.shiftKey||compare?'compare':'open');
    }else if(e.altKey&&['ArrowRight','ArrowLeft'].includes(k)){
      e.preventDefault();show(k==='ArrowRight'?'branches':'trees');
    }else if(['ArrowUp','ArrowDown'].includes(k)||e.ctrlKey&&['j','k','n','p'].includes(k)){
      e.preventDefault();
      if(repo)select(index+(['j','n','ArrowDown'].includes(k)?1:-1));
    }
  }
  input.addEventListener('focus',()=>h.host.guide());
  input.addEventListener('blur',()=>h.host.guide());
  list.addEventListener('scroll',schedule,{passive:true});
  // The host skips IME keystrokes, but WebKit can still cancel the dialog on Escape.
  input.addEventListener('keydown',e=>{
    if(e.key==='Escape' && (e.isComposing || e.keyCode===229))e.preventDefault();
  });
  input.addEventListener('input',e=>{if(!e.isComposing)filter()});
  input.addEventListener('compositionend',()=>filter());
  root.addEventListener('click',e=>{
    const row=e.target.closest('[data-index]'), button=e.target.closest('[data-ref]');
    if(row){select(+row.dataset.index);focusList()}
    if(button)show(button.dataset.ref);
  });
  list.addEventListener('dblclick',e=>{if(e.target.closest('[data-index]'))show(compare?'compare':'open')});
  markTab();
  h.host.guide();
  void load();
}
