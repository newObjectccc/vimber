// Real WKWebView and Git. Every ref, worktree and live pane belongs to this
// run's disposable project and private Vimber profile.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, realpathSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

const output=resolve(process.argv[2] || tmpdir());
mkdirSync(output,{recursive:true});
const home=realpathSync(mkdtempSync(output+'/vc-branches-'));
console.log(home);
const binary=resolve(process.env.VC_TEST_BINARY || dirname(fileURLToPath(import.meta.url))+'/../../src-tauri/target/debug/vim-canvas');
const env={ HOME:home, PATH:process.env.PATH, USER:process.env.USER, LANG:'en_US.UTF-8', SHELL:'/bin/zsh',
  VIM_CANVAS_HOME:home, VIM_CANVAS_SOCKET:'branches-'+randomUUID(), VIM_CANVAS_E2E:home+'/driver.js' };
const dir=home+'/atlas', feature=home+'/独立目录 search', live=home+'/editor';
const git=(cwd,...args)=>execFileSync('/usr/bin/git',['-c','user.name=Reviewer','-c','user.email=review@example.invalid',
  '-c','core.hooksPath=/dev/null',...args],{env,cwd,encoding:'utf8'}).trim();
const write=(file,text)=>{
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,typeof text==='string'?text:JSON.stringify(text));
};
const read=file=>readFileSync(file,'utf8');
const mux=['-u','-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null'];
git(home,'init','-qb','main',dir);
write(dir+'/src/search.ts','export function search(q: string) {\n  return items.filter(item => item.name === q);\n}\n');
write(dir+'/README.md','# Atlas\n');
git(dir,'add','.');
git(dir,'commit','-qm','Initial search');
git(dir,'worktree','add','-qb','feature/search',feature);
write(feature+'/src/search.ts','export function search(q: string) {\n  const term = q.trim().toLowerCase();\n  return items.filter(item => item.name.toLowerCase().includes(term));\n}\n');
write(feature+'/tests/search.ts','assert.equal(search("cat").length, 2);\n');
git(feature,'add','.');
git(feature,'commit','-qm','Support case-insensitive search');
git(feature,'branch','review/search');
const tip=git(feature,'rev-parse','HEAD');
write(feature+'/README.md','# Atlas\nStaged instructions\n');
git(feature,'add','README.md');
write(feature+'/src/search.ts',read(feature+'/src/search.ts')+'// uncommitted experiment\n');
write(feature+'/draft.txt','private draft\n');
const snapshot=()=>['status --porcelain','diff --cached','diff','rev-parse HEAD','branch --show-current']
  .map(args=>git(feature,...args.split(' '))).concat(read(feature+'/draft.txt'));
const before=snapshot();
write(dir+'/docs.md','main-only updates\n');
git(dir,'add','docs.md');
git(dir,'commit','-qm','Update docs');
const main=git(dir,'rev-parse','HEAD');
git(dir,'worktree','add','-qb','editor/live',live);
git(dir,'branch','feature/attach');
git(dir,'branch','test/guard');
git(dir,'branch','test/<b>&');
for(let i=0;i<42;i++)git(dir,'branch','spare/'+i);
const state=board(dir,2);
for(const [i,card] of state.cards.entries())Object.assign(card,{agent:'codex',title:['搜索体验改进','文档检查'][i],sid:randomUUID(),preview:[]});
write(home+'/state.json',{...state,alpha:0,language:'zh-CN'});
write(home+'/config','include colors.conf\n');
write(home+'/colors.conf','background #282828\nforeground #ebdbb2\ncolor1 #fb4934\ncolor2 #b8bb26\ncolor3 #fabd2f\ncolor4 #fabd2f\ncolor5 #d3869b\ncolor6 #8ec07c\n');
write(home+'/.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');

async function drive() {
  const wait=n=>new Promise(r=>setTimeout(r,n));
  const $=s=>document.querySelector(s);
  const key=(key,extra={})=>(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown',
    {key,code:/^[a-z]$/i.test(key)?'Key'+key.toUpperCase():key,bubbles:true,cancelable:true,shiftKey:/^[A-Z]$/.test(key),...extra}));
  const input=(el,text)=>{
    el.focus(); el.value=text;
    el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
  };
  const until=async (test,name)=>{
    const stop=Date.now()+12000;
    while(Date.now()<stop) { if(await test())return;await wait(48); }
    throw Error('timeout '+name);
  };
  const ok=(v,name)=>{if(!v)throw Error(name)};
  const log=line=>window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const errors=[];
  window.addEventListener('error',e=>errors.push(e.message));
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  try {
    await until(()=>window.__vc?.ready,'application');
    const {plugins:h,invoke}=window.__vc;
    ok(h.host.home.includes('/vc-branches-'),'private app home');
    const snap=async name=>{await wait(155);await invoke('e2e_snapshot',{path:h.host.home+'/'+name+'.png'})};
    const v=()=>h.driver?.inspect?.();
    const settled=()=>v()?.status && !v().loading && !v().reading && !v().busy && !h.dialog.open;
    const ready=(branch,scope='work')=>until(()=>settled() && v().scope===scope && v().status.branch===branch, branch+' '+scope);
    const accept=()=>key('Enter',{metaKey:true});
    const escape=()=>key('Escape');
    const pick=async shortcut=>{
      key(shortcut);
      await until(()=>h.dialog.open && $('.cd-choice'),'list '+shortcut);
      ok(document.activeElement===$('.cd-picker input'),'search focus');
    };
    const filter=q=>input($('.cd-picker input'),q);
    const selected=()=>$('.cd-choice[aria-selected=true] b')?.textContent;
    const button=id=>$('dialog[open] [data-ref="'+id+'"]');
    const action=id=>{ok(button(id),'button '+id);button(id).click()};
    const submit=()=>$('dialog[open] [type=submit]');
    const planned=()=>until(()=>submit() && !submit().disabled && $('.cd-plan .cd-ref'),'reviewed plan');
    const warning=reason=>until(()=>$('.cd-plan.cd-warning')?.textContent.includes(reason) && submit().disabled,reason);
    const branch=async(name,op)=>{
      await pick('B');
      filter(name);
      ok(selected()===name,'branch selection '+name);
      action(op);
    };
    const started=performance.now();
    key(' ');key('g');await ready('main');
    await log('OPEN '+Math.round(performance.now()-started)+' ms');
    ok(!v().rows.length && v().status.location.trees===3,'clean session with linked trees');
    key('b');ok(h.dialog.open && !$('.cd-picker'),'b remains the session picker');escape();
    key('3');await ready('main','staged');
    await pick('4');
    const search=$('.cd-picker input'), choices=$('.cd-choices');
    const onList=tab=>h.dialog.open && document.activeElement===choices && button(tab).getAttribute('aria-pressed')==='true';
    escape();
    ok(onList('branches'),'Esc leaves search without closing the comparison picker');
    ok($('#hints').textContent.includes('工作树') && $('#hints').textContent.includes('本地分支'),'list shortcuts are visible');
    for(const modifier of ['ctrlKey','metaKey','altKey'])ok(key('w',{[modifier]:true}) && onList('branches'),'ignore modified w');
    key('Escape',{repeat:true});
    key('w');
    ok(onList('trees') && !search.value && $('.cd-choice[title^="main"]'),'w shows all worktrees and keeps list focus');
    key('b');
    ok(onList('branches') && !search.value,'b returns to branches without opening sessions');
    key('/');
    ok(document.activeElement===search && $('#hints').textContent.includes('回到列表'),'slash returns to search');
    ok(key('w') && key('b') && key('B') && key('/'),'printable keys belong to the search field');
    filter('feature/search');
    ok(!key('Escape',{isComposing:true}) && document.activeElement===search && h.dialog.open,'IME Escape cannot dismiss the picker');
    key('[',{ctrlKey:true});
    ok(onList('branches') && search.value==='feature/search' && selected()==='feature/search','Ctrl-[ keeps the search and selection');
    key('w');
    ok(onList('trees') && selected()==='feature/search' && choices.getAttribute('aria-activedescendant')===$('.cd-choice[aria-selected=true]').id,
      'filtered worktree remains selected and accessible');
    await snap('picker-list');
    key('B');
    ok(onList('branches') && search.value==='feature/search','B remains a branch shortcut');
    escape();await ready('main','staged');
    ok(document.activeElement===$('.cd-files'),'second Escape restores file list focus');
    key('1');await ready('main');
    await log('PASS 4 → Esc → w → b, filtered list focus, search keys, IME, Ctrl-[ and return to staged files');
    const start=performance.now();
    await pick('w');
    await log('TREE LIST '+Math.round(performance.now()-start)+' ms');
    await until(()=>$('.cd-choices').textContent.includes('3 个文件') && $('.cd-choices').textContent.includes('1 个提交'),'visible stats');
    await log('TREE COUNTS '+Math.round(performance.now()-start)+' ms');
    ok(selected()==='main','session first');
    key('ArrowDown');key('ArrowUp');
    ok(selected()==='main','arrow keys');
    $('.cd-choice[title^="feature/search"]').click();
    ok(!button('switch') && button('open'),'checked-out ref navigates');
    await snap('worktrees');
    filter('独立目录 SEARCH');
    ok(selected()==='feature/search','match path and name');
    key('Enter',{isComposing:true});
    ok(h.dialog.open,'IME must not open the selection');
    key('Enter');await ready('feature/search');
    ok(v().status.readOnly && v().rows.length===3 && !$('.cd-actions [data-cd=commit]') && !$('.cd-foot [data-cd=stage]'),'read-only worktree');
    ok(v().card.id==='s0' && v().card.ws.endsWith('/atlas'),'session untouched');
    for(const k of 'scSpP')key(k);
    ok(!h.dialog.open && !v().busy,'read-only key bindings');
    key('3');await ready('feature/search','staged');
    ok(v().rows.length===1 && v().path==='README.md' && !$('.cd-foot [data-cd=stage]'),'staged inspection');
    key('1');await ready('feature/search');
    key('4');await ready('feature/search','compare');
    ok(v().status.comparison.count===1 && v().rows.length===2 && v().path==='src/search.ts','committed changes from common ancestor');
    ok($('.cd-code').textContent.includes('toLowerCase') && !$('.cd-code').textContent.includes('experiment'),'no unstaged text in compare');
    await snap('compare');
    key('L');
    ok(h.dialog.textContent.includes('Support case-insensitive search') && !h.dialog.textContent.includes('Update docs'),'branch-only log');
    escape();escape();await ready('main');
    await log('PASS worktree search, protected inspection, staged view, committed diff and history, return to main');

    await pick('4');
    filter('review/search');key('Enter');await ready('review/search','compare');
    ok(!v().status.root && v().status.readOnly && v().rows.length===2,'free branch without checkout');
    escape();await ready('main');
    await pick('B');
    const list=$('.cd-choices');
    ok(list.children.length<=32 && +list.firstElementChild.getAttribute('aria-setsize')===49,'bounded branch rows');
    list.scrollTop=list.scrollHeight;
    await until(()=>list.lastElementChild.dataset.index==='48','scroll to final branch');
    list.lastElementChild.click();
    ok($('.cd-choice[aria-selected=true]').dataset.index==='48','selection after scrolling');
    key('ArrowUp');
    ok($('.cd-choice[aria-selected=true]').dataset.index==='47','keyboard follows clicked branch');
    filter('test/<b>&');
    ok(selected()==='test/<b>&' && !$('.cd-choice b b'),'literal ref text');
    filter('feature/search');
    ok(!button('switch') && !button('attach') && button('open'),'occupied branch');
    filter('spare/14');
    ok(!!button('switch') && !!button('attach'),'available branch');
    filter('');key('ArrowRight',{altKey:true});key('ArrowLeft',{altKey:true});
    ok(button('trees').getAttribute('aria-pressed')==='true','switch lists by keyboard');
    action('branches');
    filter('feature/attach');
    await snap('branches');
    key('Enter',{altKey:true});await planned();
    ok($('.cd-plan').textContent.includes('2 个会话'),'affected sessions');
    const tree=$('.cd-change select[name=tree]');
    const choose=name=>input(tree,[...tree.options].find(o=>o.textContent.includes(name)).value);
    choose('feature/search');await warning('未提交');
    ok(!$('.cd-alternatives').hidden,'recovery actions');
    accept();ok(!h.submitting,'disabled confirmation');
    await snap('blocked');
    choose('editor/live');await warning('正在使用');
    choose('feature/search');await warning('未提交');
    $('[data-alternative=attach]').click();await planned();
    ok($('.cd-plan').textContent.includes('worktrees/'),'preview shows destination');
    key('Enter');ok(!h.submitting,'plain Enter does not confirm');
    accept();await ready('feature/attach');
    ok(v().status.readOnly && !v().rows.length,'independent tree from existing branch');
    escape();await ready('main');
    await log('PASS literal branch names, free branch comparison, dirty and live targets blocked, attach in a new directory');

    await pick('w');filter('feature/search');action('new');
    const name=$('.cd-change [name=branch]');
    ok($('.cd-change [name=worktree]').checked,'w starts in worktree mode');
    input(name,'-x');await warning('无效');
    input(name,'main');await warning('已存在');
    input(name,'feature/results');await planned();
    ok($('.cd-plan').textContent.includes('feature/search'),'selected committed starting point');
    await snap('create');
    accept();await ready('feature/results');
    ok(!v().rows.length && v().status.location.ahead===1,'clean checkout has committed change');
    await snap('clean-ahead');
    key('4');await ready('feature/results','compare');
    ok(v().rows.length===2,'compare from a clean tree');
    escape();await ready('main');
    await log('PASS invalid and duplicate names, new branch with tree from a dirty start, clean-but-ahead comparison');

    await branch('test/guard','switch');await planned();
    await log('PEER advance');
    await until(async()=>{
      const repo=await v().rpc('repository');
      return repo.entries.find(e=>e.name==='test/guard').head!==repo.main;
    },'peer updated the branch');
    accept();
    await until(()=>h.dialog.open && !h.submitting && $('.vc-dialog-error')?.textContent && submit().disabled,'stale plan rejected');
    ok($('.vc-dialog-error').textContent.includes('重新核对'),'stale recovery action');
    const oldTip=$('.cd-destination span').textContent;
    $('[data-recheck]').click();await planned();
    ok($('.cd-destination span').textContent!==oldTip,'latest branch tip in the refreshed preview');
    escape();await ready('main');
    await log('PASS stale plan refused and refreshed, cancellation preserves the session branch');

    await pick('B');action('new');
    ok(!$('.cd-change [name=worktree]').checked,'B starts in branch-only mode');
    input($('.cd-change [name=branch]'),'feature/quick');
    await planned();accept();
    await until(()=>selected()==='feature/quick' && !!button('switch'),'new branch selected');
    ok(v().status.branch==='main','creating a ref did not switch');
    await snap('branch-created');
    action('switch');await planned();await snap('switch');
    accept();await ready('feature/quick');
    ok(!v().status.readOnly && v().status.location.current && v().card.id==='s0','explicitly switched the session checkout');
    await log('PEER local');
    await until(async()=>{
      const status=await v().rpc('list');
      return status.files['README.md']?.index==='M';
    },'local edit staged');
    key('r');await ready('feature/quick');
    key('3');await ready('feature/quick','staged');
    key('/');input($('.cd-query input'),'read');key('Enter');
    await pick('w');filter('feature/search');key('Enter');await ready('feature/search');
    escape();await ready('feature/quick','staged');
    ok(v().filter==='read' && v().path==='README.md' && $('.cd-query input').value==='read','restore filter, path, scope');
    ok(document.activeElement===$('.cd-files') && $('.cd-foot [data-cd=stage]'),'restore file keyboard focus and writable session');
    await log('PASS return from another checkout restores current session, staging scope, filter, file and keyboard focus');
    ok(!errors.length,errors.join(', '));
    await log('PASS Codediff create-only and confirmed switch in real WKWebView');
  } catch(error) {
    const v=window.__vc?.plugins.driver?.inspect?.();
    await log('FAIL '+String(error)+' '+error.stack+' '+JSON.stringify({
      errors,branch:v?.status?.branch,scope:v?.scope,loading:v?.loading,busy:v?.busy,active:document.activeElement?.tagName,
      modal:$('dialog[open]')?.innerText.slice(-420),detail:$('.cd-code')?.innerText.slice(0,185),toast:$('.vc-toast')?.textContent,
    }));
  }
}

write(home+'/driver.js','('+drive.toString()+')()');
const log=()=>existsSync(home+'/e2e.log') ? read(home+'/e2e.log') : '';
execFileSync('tmux',[...mux,'new-session','-d','-s','vc-guard-nvim','-c',live,'sleep 220'],{env});
const app=spawn(binary,[],{env,cwd:home,stdio:'ignore'});
try {
  let advanced=false, edited=false;
  for(let i=0;i<1800;i++) {
    await delay(65);
    const text=log();
    if(/^(FAIL|PASS Codediff)/m.test(text)||app.exitCode!==null)break;
    if(!advanced && text.includes('PEER advance')){
      assert.equal(git(dir,'branch','--show-current'),'main');
      assert.deepEqual(snapshot(),before);
      git(dir,'update-ref','refs/heads/test/guard',tip,main);
      advanced=true;
    }
    if(!edited && text.includes('PEER local')){
      assert.equal(git(dir,'branch','--show-current'),'feature/quick');
      assert.equal(git(dir,'status','--porcelain'),'');
      write(dir+'/README.md','# Atlas\nKeep my local edit\n');
      git(dir,'add','README.md');
      edited=true;
    }
  }
  console.log(log().trim());
  assert.match(log(),/^PASS Codediff/m);
  assert.ok(advanced && edited);
  assert.deepEqual(snapshot(),before);
  assert.equal(git(dir,'branch','--show-current'),'feature/quick');
  assert.equal(git(dir,'rev-parse','HEAD'),main);
  assert.equal(git(dir,'rev-parse','main'),main);
  assert.equal(git(dir,'status','--porcelain'),'M  README.md');
  assert.equal(git(dir,'show',':README.md'),'# Atlas\nKeep my local edit');
  assert.equal(git(live,'branch','--show-current'),'editor/live');
  const linked=git(dir,'worktree','list','--porcelain').split('\n\n');
  assert.equal(linked.length,5);
  for(const [name,head] of [['feature/attach',main],['feature/results',tip]]){
    const path=linked.find(block=>block.includes('branch refs/heads/'+name)).split('\n')[0].slice('worktree '.length);
    assert.ok(path.startsWith(home+'/worktrees/'));
    assert.equal(git(path,'rev-parse','HEAD'),head);
    assert.equal(git(path,'status','--porcelain'),'');
  }
  for(const card of JSON.parse(read(home+'/state.json')).cards)assert.equal(card.cwd || card.ws,dir);
  console.log('PASS disk checks for five checkouts, refs, index, untracked and unstaged content, persisted session paths');
} finally {
  if(app.exitCode===null)app.kill();
  spawnSync('tmux',[...mux,'kill-server'],{env,stdio:'ignore'});
}
