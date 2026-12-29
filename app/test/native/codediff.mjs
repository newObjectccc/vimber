// Run the packaged WKWebView against a private HOME, synthesized edit
// records, two cards sharing a checkout and an offline bare remote.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, realpathSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

const root = resolve(process.argv[2] || tmpdir());
mkdirSync(root,{recursive:true});
const home = realpathSync(mkdtempSync(root+'/vc-codediff-'));
const binary = resolve(process.env.VC_TEST_BINARY || dirname(fileURLToPath(import.meta.url))+'/../../src-tauri/target/debug/vim-canvas');
const env = { HOME:home, PATH:process.env.PATH, USER:process.env.USER, LANG:'en_US.UTF-8', SHELL:'/bin/zsh',
  VIM_CANVAS_HOME:home, VIM_CANVAS_SOCKET:'review-'+randomUUID(), VIM_CANVAS_E2E:home+'/driver.js' };
const dir = home+'/atlas', remote=home+'/origin.git', peer=home+'/peer';
const git = (cwd,...args)=>execFileSync('/usr/bin/git',['-c','user.name=Reviewer','-c','user.email=review@example.invalid',
  '-c','core.hooksPath=/dev/null',...args],{env,cwd,encoding:'utf8'}).trim();
const write = (name,content)=>{
  const file = resolve(home,name);
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,typeof content === 'string' ? content : JSON.stringify(content));
};
console.log(home);
git(home,'init','--bare','-q','-b','feat/retry',remote);
git(home,'init','-q','-b','feat/retry',dir);
git(dir,'config','user.name','Reviewer');
git(dir,'config','user.email','review@example.invalid');
git(dir,'remote','add','origin',remote);
const client = `import { openSocket } from './socket';
import { wait } from '../utils/time';

const maxRetries = 1;
const timeout = 800;

export function connect(id: string) {
  return openSocket(id, timeout);
}

export function close(client: Client) {
  if (client.active) {
    client.flush();
  }
  client.close();
}

export async function recover(client: Client) {
  if (client.closed) return;
  return client.retry();
}

export default connect;
`;
const edit = client.replace('maxRetries = 1','maxRetries = 3')
  .replace('timeout = 800;', 'timeout = 1200;\nconst backoff = 200;')
  .replace('  return client.retry();','  const delay = client.attempt * backoff;\n  await wait(delay);\n  return client.retry(maxRetries);');
write('atlas/src/api/client.ts',client);
write('atlas/src/api/socket.ts','export const port = 3000;\n');
write('atlas/src/logs/logger.ts','const level = "debug";\n');
write('atlas/README.md','# Atlas\n');
git(dir,'add','.');
git(dir,'commit','-qm','Initial baseline');
git(dir,'push','-qu','origin','feat/retry');
const base=git(dir,'rev-parse','HEAD');
git(home,'clone','--quiet',remote,peer);
write('atlas/src/api/client.ts',edit);
write('atlas/src/api/socket.ts','export const port = 8080;\n');
write('atlas/src/logs/logger.ts','const level = "warn";\n');
write('atlas/src/utils/time.ts','export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));\n');
write('atlas/README.md','# Atlas\n\nRun locally with npm run dev\n');
git(dir,'add','README.md');

const state=board(dir,2);
const titles=['连接超时后重试','日志级别调整'];
for (const [i,c] of state.cards.entries()) {
  const sid=randomUUID();
  Object.assign(c,{agent:'codex',title:titles[i],sid,preview:[]});
  const touched=i ? ['src/logs/logger.ts'] : ['src/api/client.ts','src/utils/time.ts'];
  const rows=[{type:'session_meta',payload:{id:sid,cwd:dir,source:'cli'}},
    {type:'event_msg',payload:{type:'patch_apply_end',success:true,changes:Object.fromEntries(touched.map(p=>[dir+'/'+p,{type:'update'}]))}},
    {type:'event_msg',payload:{type:'patch_apply_end',success:false,changes:{'src/api/socket.ts':{type:'update'}}}}];
  write('.codex/sessions/2026/12/27/rollout-2026-12-27-'+sid+'.jsonl', rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  write('status/'+c.id+'.run',{key:c.id+'-'+randomUUID(),sid,agent:'codex',cwd:dir,started_at:100,code_base:base});
}
write('state.json',{...state,alpha:0,language:'zh-CN'});
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
write('config','include colors.conf\n');
write('colors.conf','# default\n');
write('.config/nvim/init.lua','vim.o.swapfile = false\n');

async function drive() {
  const wait = n=>new Promise(r=>setTimeout(r,n));
  const $ = s=>document.querySelector(s);
  const key = (key,extra={})=>(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown',
    {key,code:/^[a-z]$/i.test(key)?'Key'+key.toUpperCase():key,bubbles:true,cancelable:true,shiftKey:/^[A-Z]$/.test(key),...extra}));
  const keys = s=>[...s].forEach(k=>key(k));
  const input = text=>{
    const el=document.activeElement;
    el.value=text; el.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const until=async (test,name)=>{
    const stop=Date.now()+14000;
    while(Date.now()<stop) { if(await test()) return; await wait(45); }
    const v=window.__vc?.plugins.driver?.inspect?.();
    throw Error('timeout '+name+' '+JSON.stringify({
      card:v?.card?.id,scope:v?.scope,loading:v?.loading,busy:v?.busy,reading:v?.reading,
      rows:v?.rows.length,session:v?.sets?.session?.length,active:document.activeElement?.tagName,hidden:document.hidden,
      detail:$('.cd-code')?.textContent.slice(0,120),
    }));
  };
  const ok=(v,name)=>{ if(!v) throw Error(name); };
  const log=line=>window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const errors=[];
  window.addEventListener('error',e=>errors.push(e.message));
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  try {
    await until(()=>window.__vc?.ready,'application');
    const {plugins:h,rt,invoke}=window.__vc;
    ok(h.host.home.includes('/vc-codediff-'),'private app home');
    const snap=async name=>{await wait(145);await invoke('e2e_snapshot',{path:h.host.home+'/'+name+'.png'});};
    const v=()=>h.driver?.inspect?.();
    const css=(selector,pseudo)=>getComputedStyle($(selector),pseudo);
    const alpha=selector=>{
      const fill=css(selector).backgroundColor;
      return fill.startsWith('rgba(') ? parseFloat(fill.split(',').pop()) : 1;
    };
    const clearReview=()=>['.cd','.cd-detail','.cd-code'].every(selector=>{
      const style=css(selector);
      return style.backgroundColor==='rgba(0, 0, 0, 0)' && style.backgroundImage==='none' && style.opacity==='1';
    });
    const settled=()=>v()?.status && !v().loading && !v().reading && !v().busy && !h.dialog.open;
    const ready=async name=>until(()=>settled() && v().patch, name);
    const accept=()=>key('Enter',{metaKey:true});
    ok($('#hints').textContent.includes('代码改动'),'canvas hint');
    const initial=performance.now();
    keys(' g');
    await ready('Space g');
    await log('OPEN '+Math.round(performance.now()-initial)+' ms');
    ok(v().scope==='work' && v().path==='src/api/client.ts','workspace default');
    ok(v().rows.length===5 && v().rows.filter(r=>r.related).length===2 && v().sets.staged.length===1,'scope boundaries');
    ok(v().data.hunks.length===2 && $('.cd-code').textContent.includes('backoff'),'real diff');
    ok(!$('.cd-code').textContent.includes('patch_apply_end'),'no log body');
    ok(clearReview(),'Codediff must not stack opaque surfaces over the host page');
    ok(!$('.cd-divider') && css('.cd-rail').borderRightWidth==='0px' &&
      css('.cd-file[aria-selected=true]','::before').content==='none','file selection or column divider');
    ok(css('.cd-file[aria-selected=true]').backgroundColor!==css('.cd-file[aria-selected=false]').backgroundColor,
      'selected file needs a whole-row highlight');
    const shown=v().patch;
    const command=async text=>{
      key(':'); ok(document.activeElement===$('#cmdi'),'command input '+text);
      input(text); key('Enter');
      await until(()=>!rt.cmd,'run '+text);
    };
    await command('set transparent=0.01');
    ok(Math.abs(alpha('#win')-.01)<.005 && clearReview() && alpha('.cd-rail')<.01,
      'nearly clear window, no fixed tint on the rail');
    await command('set opacity&');
    ok(v().patch===shown && document.activeElement===$('.cd-files'),'appearance change lost keyboard review');
    key('k');
    ok(shown===v().patch && !v().reading,'holding at the boundary does not fetch again');
    await snap('workspace');
    // A second writer now edits this file without changing the status flags.
    // Observe the change using a separate read, leaving the view stale.
    const observed = () => v().rpc('patch',{scope:'work',token:v().status.token,path:v().path});
    await log('AGENT edit');
    await until(async ()=>(await observed()).stamp!==v().patch.stamp,'concurrent write');
    key('S');
    await until(()=>settled() && h.toast.textContent.includes('刷新'),'stale hunk rejected');
    await snap('stale');
    key('r');await ready('reload after edit');
    ok(h.toast.hidden,'refresh dismisses stale warning');
    ok(v().sets.staged.length===1 && v().sets.staged[0].path==='README.md','no unintended staging');
    await log('AGENT restore');
    await until(async ()=>(await observed()).stamp!==v().patch.stamp,'writer restored');
    key('r');await ready('final reload');
    await log('PASS stale review rejected without changing index, r recovers');
    key('Enter'); ok(document.activeElement===$('.cd-code'),'code focus');keys(']c');
    ok(v().inCode && v().hunk===1 && $('#mode').textContent==='CODE','hunk key');
    key(':'); key('Escape');
    ok(document.activeElement===$('.cd-code') && v().hunk===1,'command cancellation lost reading position');
    ok(css('.cd-current').boxShadow==='none' && css('.cd-current').backgroundColor!==css('.cd-line:not(.cd-current)').backgroundColor,
      'keyboard reading needs a row highlight without a side stripe');
    ok(css('.cd-cell i').borderRightWidth==='0px' && ![...document.querySelectorAll('.cd-cell+.cd-cell')]
      .some(cell=>getComputedStyle(cell).borderLeftWidth!=='0px'),'line numbers and split view should not draw rules');
    const before=v().split;
    key('v'); key('f');
    ok(v().split!==before && v().full,'layout keys');
    await snap('review');
    key('f'); key('v'); keys('[c'); key('Escape');
    ok(!v().inCode && v().hunk===0,'back to file list');
    keys('jkjkjjjgg');
    await ready('navigation');
    ok(v().path==='src/api/client.ts' && $('.cd-code').textContent.includes('backoff'),'latest-only');
    key('/');input('missing');ok(document.activeElement===$('.cd-query input') && !v().rows.length,'filter keeps focus');
    input('logger');key('Enter');
    await ready('filter'); ok(v().path==='src/logs/logger.ts' && !v().file.related,'other session');
    key('Escape');key('Escape');key('2');
    await ready('only related');ok(v().rows.length===2 && v().rows.every(f=>f.related),'filter by evidence');
    key('1');key('b');
    ok($('.cd-options'),'switcher'); key('ArrowDown');key('Enter');
    await ready('other card'); ok(v().card.id==='s1' && v().sets.session.length===1 &&
      v().sets.session[0].path==='src/logs/logger.ts','not another SID');
    key('b');key('ArrowUp');key('Enter');await ready('first card');
    keys('gg');await ready('top');
    key('?');ok(rt.help && $('#pop').textContent.includes('Codediff'),'help');key('Escape');
    await log('PASS keyboard review, two SIDs, file filter, switch, panes, help, latest-only');
    key('c');
    ok(h.dialog.open && h.dialog.textContent.includes('没有本会话') && h.dialog.textContent.includes('README.md'),'unrelated staged warning');
    ok(alpha('#station dialog[open]')>=.95,'confirmation keeps its own surface');
    accept();
    await until(()=>!h.submitting && $('.vc-dialog-error')?.textContent.includes('请填写'),'empty message');
    ok(h.dialog.open && $('#hints').textContent.includes('提交'),'retry after invalid commit message');
    key('Escape');key('c');
    input('draft');key('Enter');
    ok(h.dialog.open && !h.submitting,'plain Enter is not submit');
    await snap('index-warning');
    key('Escape');key('3');await ready('staged');
    key('s');await until(()=>settled() && !v().sets.staged.length,'unstage existing file');
    key('1');keys('gg');await ready('select patch');
    keys(']c');key('S');await until(()=>settled() && v().sets.staged.length===1,'stage selected hunk');
    ok(document.querySelectorAll('.cd-layer').length===2 && !v().undo,'both halves are visible');
    keys(']c');ok(v().onIndex && v().activeHunk===0 && v().undo,'staged layer selected');
    await snap('partial');
    key('s');ok(h.dialog.open && h.dialog.textContent.includes('磁盘内容保留'),'partial file confirmation');
    key('Escape');ok(!h.dialog.open && v().undo,'cancel whole-file undo');
    key('S');await until(()=>settled() && !v().sets.staged.length,'undo in staged layer');
    ok(!v().patch.cached && v().data.hunks.length===2,'undo preserves working file');
    keys(']c');key('S');await until(()=>settled() && v().sets.staged.length===1,'stage again');
    key('3');await ready('review index');
    ok($('.cd-code').textContent.includes('client.retry(maxRetries)') && !$('.cd-code').textContent.includes('maxRetries = 3'),'only selected hunk');
    key('c');ok(document.activeElement.value==='draft','commit draft restored');
    input('Use retry backoff');
    await snap('commit');
    key('Enter',{metaKey:true,isComposing:true});ok(!h.submitting,'IME');
    accept();await until(()=>settled() && !v().sets.staged.length,'commit');
    await log('PASS warnings, draft recovery, isolated hunk, real commit');
    key('1');await ready('post-commit work');
    key('p');await until(()=>!v().busy && h.toast.textContent.includes('未提交'),'dirty pull refused');
    key('P');await until(()=>h.dialog.open,'push preview');
    ok(h.dialog.textContent.includes('origin/feat/retry') && h.dialog.textContent.includes('Use retry backoff'),'push target and commits');
    await snap('push');
    key('Escape');ok(!h.dialog.open,'cancel push');key('P');await until(()=>h.dialog.open,'reconfirm');
    accept();await until(()=>settled() && v().status.ahead===0,'push');
    await log('PUSHED offline');
    // Save the remaining changes in the disposable fixture so a clean
    // fast-forward can also be checked without a test-only Git shortcut.
    for (let i=0;i<5;i++) {
      await ready('prepare '+i);
      const f=v().rows.findIndex(f=>f.work);
      if (f===-1) break;
      keys('gg');for(let j=0;j<f;j++)key('j');
      await ready('whole file '+i); key('s');
      await until(()=>settled() && v().sets.staged.length===i+1,'whole file '+i);
    }
    key('c');input('Finish offline case');accept();
    await until(()=>settled() && !v().sets.work.length,'clean');
    key('P');await until(()=>h.dialog.open,'publish');accept();
    await until(()=>settled() && v().status.ahead===0,'published');
    const head=v().status.head;
    await log('PEER advance');
    await until(()=>getComputedStyle($('#station')).colorScheme==='light','light config');
    ok(clearReview() && css('.cd-code').fontSize==='15px' && css('.cd-code').color==='rgb(23, 40, 60)',
      'live font, foreground and light theme');
    ok(css('.cd-top').paddingLeft==='22px' && css('.cd-tools').paddingLeft==='22px' &&
      css('.cd-button').transitionDuration==='0s','live spacing and reduced motion');
    await log('PASS shared review surfaces, stripe-free focus, light theme, spacing and reduced motion');
    await until(()=>v().status.head===head,'before pull');
    key('p');await until(()=>h.dialog.open,'pull preview');accept();
    await until(()=>settled() && v().status.head!==head,'fast forward');
    key('2');await ready('committed files');
    ok(v().rows.length===2,'committed history is bounded to session files');
    await snap('after-pull');
    await log('PASS clean pull and committed scope');
    key('q');ok(rt.mode==='normal','q restores canvas');
    key('Enter');ok(rt.mode==='read' && $('#hints').textContent.includes('⇧⌘G'),'read mode');
    key('G',{shiftKey:true,metaKey:true});await until(settled,'direct shortcut');
    await log('PASS reader chord');
    ok(v().scope==='work' && !v().rows.length,'clean view');
    key('q');key(':');input('diff');key('Enter');await until(settled,'command');
    await log('PASS command');
    key('q');key('h',{ctrlKey:true});keys('jm');
    ok(rt.sideKey==='s1','second session selected');
    ok($('#side-menu').open && $('#side-menu').textContent.includes('查看代码改动'),'sidebar menu');
    key('g');await until(settled,'menu review');
    ok(v().card.id==='s1','sidebar selection');
    ok(document.activeElement===$('.cd-files'),'sidebar menu handed focus to files');
    key('2');await ready('related after commit');
    ok(v().rows.length===1 && v().path==='src/logs/logger.ts','correct history for second card');
    await log('PASS selected sidebar session');
    key('b');input('missing-session');key('Enter');
    ok(h.dialog.open && h.dialog.textContent.includes('没有匹配的会话'),'empty session query');
    key('Escape');ok(!h.dialog.open,'dismiss session picker');
    await log('PASS sidebar m g, selected card history and empty session search');
    key('q');key('e');
    const term=window.__vc.term;
    await until(()=>term.client && rt.view?.tool==='nvim','Neovim terminal');
    const target=term.target;
    ok($('#hints').textContent.includes('⇧⌘G'),'terminal shortcut hint');
    key('G',{shiftKey:true,metaKey:true});
    await until(settled,'terminal shortcut');
    ok(v().card.id==='s1' && !term.client,'terminal review selection');
    await log('PASS detached live Neovim '+target);
    ok(errors.length===0,errors.join('; '));
    await log('PASS Codediff WKWebView commit/push/pull, clean view, reader chord and command');
  } catch(err) {
    await log('FAIL '+err+' '+(err.stack||'')+' '+JSON.stringify(errors)+' '+$('.vc-page')?.textContent.slice(0,300)+' '+$('.vc-toast')?.textContent+' '+$('.vc-dialog-error')?.textContent);
  }
}

write('driver.js','('+drive.toString()+')()');
const app=spawn(binary,[],{env,cwd:home,stdio:'ignore'});
const log=()=>existsSync(home+'/e2e.log') ? readFileSync(home+'/e2e.log','utf8') : '';
try {
  let advanced=false, checked=false, changed=false, restored=false;
  for(let i=0;i<2700;i++) {
    await delay(60);
    const text=log();
    if (/^(FAIL|PASS Codediff)/m.test(text) || app.exitCode!==null) break;
    if (!changed && text.includes('AGENT edit')) {
      changed=true;
      write('atlas/src/api/client.ts',edit.replace('maxRetries = 3','maxRetries = 42'));
    }
    if (!restored && text.includes('AGENT restore')) {
      restored=true;
      assert.equal(git(dir,'diff','--cached','--name-only'),'README.md');
      write('atlas/src/api/client.ts',edit);
    }
    if (!checked && text.includes('PUSHED offline')) {
      checked=true;
      const body=git(remote,'show','HEAD:src/api/client.ts');
      assert.ok(body.includes('maxRetries = 1') && body.includes('client.retry(maxRetries)'));
      assert.equal(git(remote,'show','HEAD:README.md'),'# Atlas');
    }
    if (!advanced && text.includes('PEER advance')) {
      advanced=true;
      git(peer,'pull','--quiet','--ff-only');
      write('peer/server.txt','remote\n');
      git(peer,'add','server.txt');
      git(peer,'commit','-qm','Peer update');
      git(peer,'push','-q');
      write('colors.conf','background #f6f5f0\nforeground #17283c\ncolor1 #c83652\ncolor2 #24754d\ncolor3 #8d5800\ncolor4 #126794\ncolor5 #8658ad\ncolor6 #126794\nfont_size 15\nwindow_padding_width 22\nmotion off\n');
    }
  }
  console.log(log().trim());
  assert.match(log(),/^PASS Codediff/m);
  assert.ok(advanced && checked && restored);
  const target=log().match(/PASS detached live Neovim (\S+)/)?.[1];
  assert.ok(target);
  execFileSync('tmux',['-u','-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','has-session','-t',target],{env});
  assert.equal(git(dir,'status','--porcelain'),'');
  assert.equal(git(dir,'log','-1','--format=%s'),'Peer update');
  assert.equal(git(dir,'rev-parse','HEAD'),git(remote,'rev-parse','HEAD'));
  assert.equal(git(dir,'log','--format=%s'), 'Peer update\nFinish offline case\nUse retry backoff\nInitial baseline');
} finally {
  if(app.exitCode===null) app.kill();
  spawnSync('tmux',['-u','-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','kill-server'],{env,stdio:'ignore'});
}
