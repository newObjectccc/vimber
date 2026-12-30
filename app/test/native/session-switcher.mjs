// macOS, tauri build --debug --features e2e --no-bundle. Private profile and
// four local stdin recorders. No installed agents, user inbox or tmux socket.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, realpathSync, renameSync, utimesSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const binary = process.env.VC_TEST_BINARY ? resolve(process.env.VC_TEST_BINARY)
  : resolve(dirname(fileURLToPath(import.meta.url)), '../../src-tauri/target/debug/vim-canvas');
const output = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(output,{recursive:true});
const home = realpathSync(mkdtempSync(output+'/vc-strip-')), socket = 'strip-'+randomUUID();
console.log(home);
const env = { PATH:process.env.PATH,HOME:home,USER:process.env.USER,LANG:'en_US.UTF-8',SHELL:'/bin/zsh',TERM:'xterm-256color',
  VIM_CANVAS_HOME:home,VIM_CANVAS_SOCKET:socket,VIM_CANVAS_E2E:home+'/test.js' };
const tmux = (...args)=>execFileSync('tmux',['-u','-L',socket,'-f','/dev/null',...args],
  {env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const write = (file,v)=>writeFileSync(home+'/'+file,typeof v==='string'?v:JSON.stringify(v));
const read = file=>existsSync(home+'/'+file) ? readFileSync(home+'/'+file,'utf8') : '';

async function drive() {
  const wait = ms=>new Promise(r=>setTimeout(r,ms));
  const until = async (f,name)=>{for (let i=0;i<130;i++) { if (await f()) return; await wait(65); } throw Error('timeout '+name);};
  const $ = s=>document.querySelector(s);
  const log = line=>window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (pass,msg)=>{ if(!pass) throw Error(msg); };
  const key = (key,options={},target=document.activeElement || document.body)=>
    target.dispatchEvent(new KeyboardEvent('keydown',{key,cancelable:true,bubbles:true,...options}));
  const search = ()=>key('k',{metaKey:true,code:'KeyK'});
  try {
    await until(()=>window.__vc?.ready,'app ready');
    const { state, rt, reader, plugins, term, invoke, statusOf, byId } = window.__vc;
    ok(plugins.host.home.includes('vc-strip-'),'expected isolated app home');
    const snap = async name=>{await wait(240);await invoke('e2e_snapshot',{path:plugins.host.home+'/'+name+'.png'});};
    const menu = async ()=> (await invoke('e2e_plugin_menu',{select:null})).items.filter(i=>i.name);
    const count = scope=>Number($(`#session-strip [data-scope="${scope}"] b`).textContent);
    const dialog = $('#session-finder'), input = $('#sf-query');
    const query = text=>{ input.value=text; input.dispatchEvent(new Event('input',{bubbles:true})); };
    const selected = ()=>$('#sf-list [aria-selected=true]')?.dataset.session;
    const geometry = async ()=>{
      const strip=$('#session-strip').getBoundingClientRect(), drag=$('#drag').getBoundingClientRect();
      const first=$('#ss-side').getBoundingClientRect(), center=$('#ss-search').getBoundingClientRect();
      const last=$('#session-strip .ss-right').getBoundingClientRect();
      ok(strip.height===28 && drag.height===28 && strip.top===0,'incorrect title height');
      ok(first.left>80 && (state.sideHidden || first.left>=250),'overlaps traffic lights or sidebar');
      ok($('#session').getBoundingClientRect().top===30,'terminal displaced');
      for (const button of document.querySelectorAll('#session-strip button')) {
        const b=button.getBoundingClientRect();
        ok(b.y>=0 && b.bottom<=28 && b.right<=innerWidth,'button clipping');
        ok(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('button')===button,'button cannot receive clicks');
      }
      for (const x of [state.sideHidden ? 79 : 125,(center.left+$('#session-strip .ss-left button:last-child').getBoundingClientRect().right)/2,
                        (center.right+last.left)/2]) {
        ok(document.elementFromPoint(x,14)?.hasAttribute('data-tauri-drag-region'),'lost drag gap '+x);
      }
      await log(`PASS hit targets and drag gaps ${innerWidth}×${innerHeight} hidden=${state.sideHidden} height=${strip.height} terminalTop=30`);
    };

    await until(()=>count('pending')===2 && count('running')===1 && statusOf(byId('one'))==='idle','two questions one worker');
    ok(count('all')===5,'only sessions and shelf');
    const left = key => $('#side [data-side-filter="'+key+'"]');
    const rows = () => [...document.querySelectorAll('#side [data-side-card]')].map(el => el.dataset.sideCard).join(',');
    key('h',{ctrlKey:true});
    key('t');
    ok(state.sideSessionsOnly && rows().includes('past'),'shelved session missing in sessions-only mode');
    key('f');
    ok($('#side-menu').open && document.activeElement.dataset.action==='all','filter shortcut');
    key('j'); key('Enter');
    ok(rows()==='ask,other' && state.cur==='one' && rt.sideKey==='ws:'+state.ws,'filter moved canvas or targeted another session');
    await snap('side-pending');
    key('f'); key('Escape');
    ok(rows()==='ask,other' && !$('#side-menu').open,'cancel changed filter');
    left('pending').click();
    ok(state.sideSessionsOnly && rows().split(',').length===5,'clearing status lost content preference');
    key('t'); key('q');
    ok(!state.sideSessionsOnly && rt.pane==='canvas','sidebar reset');
    await log('PASS sidebar t / f, status selection, safe cursor and toggle reset');
    for (const panel of ['mobile','mcp']) {
      const settings=$('#'+panel+'-panel');
      $('#'+panel+'-button').click();
      await until(()=>settings.open,panel+' settings');
      await until(async()=> (await menu()).every(i=>!i.enabled),panel+' menu disabled');
      search();
      ok(settings.open && !dialog.open && state.cur==='one',panel+' yielded focus to session search');
      settings.close();
      await until(async()=> (await menu()).every(i=>i.enabled),panel+' menu restored');
    }
    $('#side [data-projects=all]').click();
    ok(state.shownWorkspaces?.length===2,'multi-project view');
    search();
    ok(dialog.open && document.activeElement===input,'search after settings');
    const first = $('#sf-list [aria-selected=true]');
    key('ArrowDown');
    const next = $('#sf-list [aria-selected=true]');
    ok(next!==first && input.getAttribute('aria-activedescendant')===next.id,'selection did not follow the keyboard');
    ok(getComputedStyle(next).backgroundColor!==getComputedStyle(first).backgroundColor,'indistinguishable results');
    for (const row of [next, $('#side .row.on:not(.ws,.vc-entry)'), $('.project-labels button')]) {
      const style = getComputedStyle(row);
      ok(style.boxShadow==='none' && style.borderLeft===style.borderRight,'single-sided accent on '+row.className);
    }
    key('ArrowUp');
    ok(first.getAttribute('aria-selected')==='true','failed to restore search selection');
    await log('PASS keyboard selection uses a full row highlight without a side stripe');
    $('#mcp-button').click();
    await window.__vc.mcp;
    ok(!$('#mcp-panel').open && dialog.open,'MCP took over session search');
    key('Escape');
    await log('PASS mobile and MCP dialogs keep keyboard focus, Mac menu and session search recover');

    key('i');
    await until(()=>term.target==='vc-one' && term.client!==null,'attached terminal');
    await geometry();
    const client=term.client, size=term.size();
    await snap('session');
    $('#side [data-side-card="other"] .side-more').click();
    search();
    ok($('#side-menu').open && !dialog.open && term.client===client,'session search took over the sidebar menu');
    key('Escape');
    ok(!$('#side-menu').open && term.client===client && rt.mode==='session' && state.cur==='one','closing menu lost the terminal');
    await log('PASS sidebar menu cancels without switching the active terminal or triggering search');
    left('running').click();
    ok(rows()==='run' && term.client===client && state.cur==='one','filter stole active terminal');
    left('menu').click();
    $('#side-menu [data-action=pending]').click();
    ok(rows()==='ask,other' && term.client===client && rt.mode==='session' &&
      document.activeElement.classList.contains('xterm-helper-textarea'),'filter lost terminal focus');
    await log('PASS sidebar filtering leaves terminal connected and focused');
    $('#ss-side').click();
    await until(()=>term.size().cols>size.cols,'sidebar refit');
    await geometry();
    ok(term.client===client && state.sideHidden && rt.mode==='session','terminal restarted on toggle');
    await snap('collapsed');
    $('#ss-side').click();
    await until(()=>term.size().cols===size.cols,'restore width');
    ok(term.size().rows===size.rows && term.client===client,'changed terminal geometry or client');
    search();
    ok(dialog.open && input===document.activeElement,'shortcut from terminal');
    await until(async()=> (await menu()).every(i=>!i.enabled),'native menu disabled');
    ok(getComputedStyle($('.sf-empty')).display==='none','empty message over results');
    await snap('sessions');
    query('private-needle');
    ok(!$('#sf-list').children.length && $('#session-finder [data-action=read]').disabled,'empty search');
    key('Enter');
    ok(dialog.open,'opened empty result');
    $('#session-finder [data-action=reset]').click();
    key('Enter',{isComposing:true});
    key('e',{metaKey:true,code:'KeyE'});
    ok(dialog.open && rt.view.tool==='agent','compose or tool key leaked');
    key('Escape');
    await until(async()=> (await menu()).every(i=>i.enabled),'menu restored');
    ok(!dialog.open && term.client===client && document.activeElement.classList.contains('xterm-helper-textarea'),'lost terminal focus');
    await log('PASS xterm focus and client preserved, IME, menu interlock, empty search and reset');

    $('#session-strip [data-scope=pending]').click();
    ok(dialog.open && $('#sf-list').children.length===2,'pending scope');
    if (selected()!=='ask') key('ArrowDown');
    ok(selected()==='ask','select by keyboard');
    await snap('questions');
    await log('QUEUE follow-up during reconnect');
    await until(()=>count('pending')===2 && count('running')===2,'simultaneous pending and running');
    ok(selected()==='ask' && $('#sf-list [aria-selected=true] .sf-status').textContent==='待答 2 · 执行中',
      'live question count or selection lost during reconnect');
    ok(rows()==='ask,other' && $('#side [data-side-card="ask"] .question-badge')?.textContent==='待答 2' &&
      statusOf(byId('ask'))==='working' && term.client===client,'queued question changed process status or focus');
    await snap('queued');
    await log('PASS 2 queued questions in 1 running session, both filters updated and original client preserved');
    await log('RELEASE one approval');
    await until(()=>count('pending')===1 && count('running')===2,'live status change');
    ok(rows()==='other' && left('pending').querySelector('b').textContent==='1','sidebar missed status update during search');
    ok(!selected() && $('#session-finder [data-action=read]').disabled,'replacement silently selected');
    key('Enter');
    ok(dialog.open && term.client===client,'stale Enter');
    await snap('changed');
    key('ArrowDown');
    ok(selected()==='other','remaining question');
    key('Enter');
    await until(()=>rt.mode==='read' && reader.card?.id==='other' && !reader.loading,'read different project');
    ok(!term.target && reader.text.includes('灰度范围') && state.ws.endsWith('/storefront'),'lost requested read pane');
    ok(state.shownWorkspaces.length===2,'cross-project read hid another project');
    left('pending').click();
    ok(rt.mode==='read' && reader.card.id==='other' && rows().split(',').length===5,'filter interrupted the reader');
    await snap('read');
    await log('PASS live pending → running, stale Enter ignored, explicit selection opened read-only across projects');
    key('q');
    search();
    query('旧版');
    ok(selected()==='past' && $('#session-finder [data-action=locate]').disabled,'shelf actions');
    key('Enter',{metaKey:true});
    ok(dialog.open,'canvas jump unshelved card');
    key('Enter');
    ok(rt.mode==='read' && reader.archived && state.archive.length===1 && !term.target,'shelf was reopened');
    key('q');
    $('#ss-search').click();
    query('CHECKOUT   Pi  退款');
    ok(selected()==='one','multi-term search');
    key('Enter',{metaKey:true});
    ok(rt.mode==='normal' && state.cur==='one' && !term.target && state.ws.endsWith('/checkout'),'canvas locate');
    ok(state.shownWorkspaces.length===2,'locating the session lost the multi-project view');
    await log('PASS archived read without reopening, metadata query and canvas locate without attaching');

    key(':'); search();
    ok(!dialog.open && rt.cmd===':','stole command input');
    key('Escape');
    key(' '); key('w');
    await until(()=>plugins.panel==='today' && !$('#ss-search').disabled && $('.db-wait'),'brief');
    $('#session-strip [data-scope=running]').click();
    ok(dialog.open && $('#sf-list').children.length===2,'work station running scope');
    await snap('plugin');
    key('Escape');
    ok(plugins.panel==='today','lost Work Station');
    $('#ss-search').click();
    query('storefront 灰度');
    key('Enter');
    ok(rt.mode==='read' && reader.card.id==='other','read from brief');
    key('q');
    await until(()=>plugins.panel==='today','brief return');
    await log('PASS command protection, Work Station shares title bar and read-only return');
    await plugins.act('search');
    const field = $('#station [data-field=search]');
    ok(field && !$('#ss-search').disabled,'toolbar still disabled after plugin action');
    field.focus(); field.value='原有关键词'; field.setSelectionRange(1,4);
    search();
    ok(!dialog.open,'shortcut stole editing field');
    $('#ss-search').click();
    query('其他关键词');
    key('Escape');
    ok(document.activeElement===field && field.value==='原有关键词' &&
      field.selectionStart===1 && field.selectionEnd===4,'lost plugin input or selection');
    await log('PASS plugin search has immediate access and retains text, focus and selection');

    plugins.exit();
    $('#side [data-side-card="one"] .t').click();
    ok(state.cur==='one' && count('unread')===0,'unexpected unread on startup');
    key('i');
    await until(()=>term.target==='vc-one' && term.client!==null,'visible terminal');
    search();
    ok(dialog.open,'finder over the terminal');
    await log('COVER reply arrives behind the finder');
    await until(()=>count('unread')===1,'covered terminal stays unread');
    query('对账差异');
    key('Enter',{metaKey:true});
    ok(state.cur==='run' && count('unread')===1 && !term.target,'locating a card acknowledged hidden output');
    key('['); key('u');
    ok(state.cur==='one' && count('unread')===1,'covered reply is not reachable');
    key('Enter'); key('q');
    ok(count('unread')===0,'reading the covered reply');
    await log('PASS find and locate did not acknowledge a covered reply');
    await log('COMPLETE two background turns');
    await until(()=>count('unread')===2,'both completion hooks');
    await until(()=>$('.card[data-id="run"] .body')?.textContent.includes('笔订单') &&
      $('.card[data-id="other"] .body')?.textContent.includes('灰度清单'),'completed previews');
    const stamp = id => $('.card[data-id="'+id+'"] time')?.textContent;
    ok(stamp('run')==='未读 · 3 分钟前' && stamp('other')==='未读 · 刚刚','wrong reply age');
    key(']'); key('u');
    ok(state.cur==='run' && count('unread')===2 && rt.mode==='normal','unread navigation acknowledged a reply');
    key('z'); key('a');
    await until(()=>!document.getAnimations().some(a=>a.playState==='running' && a.effect?.getTiming().iterations!==Infinity),'fit both projects');
    await snap('unread');
    key(']'); key('u');
    ok(state.cur==='other' && count('unread')===2,'next unread across projects');
    key('['); key('u');
    ok(state.cur==='run' && count('unread')===2,'previous unread across projects');
    $('#session-strip [data-scope=unread]').click();
    ok(dialog.open && $('#sf-list').children.length===2,'unread filter');
    await snap('unread-filter');
    key('Escape');
    key('Enter');
    ok(reader.card?.id==='run' && count('unread')===1 && !term.target,'read-only did not acknowledge just run');
    key('q'); key(']'); key('u');
    ok(state.cur==='other' && count('unread')===1,'read card not skipped');
    key('i');
    await until(()=>term.target==='vc-other' && term.client!==null && count('unread')===0,'read after attaching');
    key(';',{metaKey:true});
    await until(()=>rt.mode==='normal' && !term.target,'close agent');
    await window.__vc.refresh();
    key(']'); key('u');
    ok(count('unread')===0 && rt.msg==='没有未读回复' && stamp('run')==='3 分钟前','replayed completion or missing age');
    await snap('after-reading');
    await window.__vc.persist();
    await log('PASS hook times, unread filter, cross-project ]u [u, Enter, i, repeat poll and empty state');
    await log('PASS session switcher');
  } catch(err) {
    await log('FAIL '+err+' '+document.body.innerText.slice(0,470));
  }
}

function recorder(home, id) {
  const fs = require('node:fs');
  process.stdin.setRawMode(true);
  process.stdin.on('data',b=>fs.appendFileSync(home+'/input',b));
  const write = s=>process.stdout.write('\x1b[2J\x1b[H'+s);
  const progress = '正在检查回归样本…  esc to interrupt\n';
  if (id==='one') write('\n  \x1b[1m退款审核侧栏\x1b[0m\n\n  已对齐退款金额与原订单的校验，补充了部分退款、重复回调两组测试。\n\n  \x1b[32m✓ 18 项检查通过\x1b[0m\n\n  › 继续检查退款明细');
  if (id==='run') write(progress);
  if (id==='other') write('发布前需要确认本次灰度范围。\nEnter to confirm\n');
  if (id==='run' || id==='other') {
    const timer=setInterval(()=>{
      if (!fs.existsSync(home+'/status/'+id)) return;
      clearInterval(timer);
      write(id==='run' ? '已核对 128 笔订单，退款金额与原订单一致。\n\n\x1b[32m✓ 复核通过\x1b[0m\n' :
        '已整理首批 5 家门店的灰度清单。\n\n\x1b[32m✓ 未发现重复门店\x1b[0m\n');
    },100);
  }
  if (id==='ask') {
    write('确认合并同一订单的回调记录吗？\nEnter to confirm\n');
    let queued=false;
    const timer=setInterval(()=>{
      if (fs.existsSync(home+'/next')) {clearInterval(timer);write(progress);}
      else if (!queued && fs.existsSync(home+'/queue')) {
        queued=true;
        write('• Reconnecting... 4/5 (1h 05m 34s • esc to interrupt)\n  └ Request timed out\n' +
          '• Queued follow-up inputs\n  ? \x1b[34m2 questions\x1b[0m\n    ⇧← to answer\n\n› Ask Codex to do anything\n');
      }
    },120);
  }
}

let child;
try {
  const [a,b] = ['checkout','storefront'].map(name=>({name,path:home+'/'+name}));
  a.color='#78dce8'; b.color='#ab9df2';
  for (const {path} of [a,b]) mkdirSync(path);
  mkdirSync(home+'/plugins');
  write('plugins/brief.json',{extends:'work-station@0.1',view:{kind:'dailyBrief'}});
  write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
  const card=(ws,id,title,agent,x,y)=>({id,ws:ws.path,title,agent,x,y,named:true,startedAt:Date.now()-60000,preview:[]});
  const cards=[
    card(a,'one','退款审核侧栏','pi',0,0),card(a,'ask','结算页重复提交保护','codex',390,0),
    card(a,'run','对账差异复核','claude',0,260),card(b,'other','灰度范围确认','droid',0,0),
  ];
  const archive=[{...card(a,'past','旧版收银台','pi',390,260),archivedAt:Date.now(),preview:['保留的收银台记录']}];
  Object.assign(cards.find(c=>c.id==='run'), {startedAt:Date.now()-600000, lastStatus:'working'});
  write('state.json',{language:'zh-CN',workspaces:[a,b],ws:a.path,cur:'one',cards,archive});
  write('test.js','('+drive.toString()+')()');
  write('recorder.cjs','('+recorder.toString()+')(process.env.HOME,process.argv[2])');
  for (const c of cards) tmux('new-session','-d','-x','110','-y','28','-s','vc-'+c.id,'-c',c.ws,'--',process.execPath,home+'/recorder.cjs',c.id);
  child=spawn(binary,[],{env,cwd:home,stdio:'ignore'});
  for(let i=0;i<540;i++) {
    await delay(80);
    const log=read('e2e.log');
    if (/^(FAIL|PASS session switcher)/m.test(log) || child.exitCode!==null) break;
    if (log.includes('QUEUE ') && !existsSync(home+'/queue')) write('queue','1');
    if (log.includes('RELEASE ') && !existsSync(home+'/next')) write('next','1');
    if (log.includes('COVER ') && !existsSync(home+'/status/one')) write('status/one', 'Stop\n'+JSON.stringify({ session_id:randomUUID() }));
    if (log.includes('COMPLETE ') && !existsSync(home+'/status/run')) {
      const earlier = new Date(Date.now()-180000);
      write('status/run.tmp', 'Stop\n'+JSON.stringify({ session_id:randomUUID() }));
      utimesSync(home+'/status/run.tmp', earlier, earlier);
      renameSync(home+'/status/run.tmp', home+'/status/run');
      write('status/other', 'Stop\n'+JSON.stringify({ session_id:randomUUID() }));
    }
  }
  const log=read('e2e.log');
  console.log(log.trim());
  assert.match(log,/^PASS session switcher/m);
  assert.equal(read('input'),'');
  assert.deepEqual(tmux('list-sessions','-F','#{session_name} #{session_attached}').split('\n').sort(),
    cards.map(c=>'vc-'+c.id+' 0').sort());
  assert.ok(!read('state.json').includes('private-needle'));
  assert.ok(!read('state.json').includes('pendingQuestions'));
  const saved = JSON.parse(read('state.json')).cards;
  for (const id of ['run','other']) {
    const c = saved.find(c=>c.id===id);
    assert.ok(c?.completedAt>0 && c.readThrough>=c.completedAt,'read state not saved for '+id);
  }
  console.log('PASS four original tmux sessions alive and detached, 0 input bytes, search text absent from layout');
} finally {
  if(child?.exitCode===null) child.kill();
  try{tmux('kill-server');}catch{}
}
