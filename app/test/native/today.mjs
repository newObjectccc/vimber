// macOS only. A private app home, tmux server and local feed exercise the
// native daily view. No network, real inbox, agent CLI or clipboard access.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { dayKey } from '../../src/plugins/deadlines.js';

const binary = process.env.VC_TEST_BINARY ? resolve(process.env.VC_TEST_BINARY)
  : resolve(dirname(fileURLToPath(import.meta.url)),'../../src-tauri/target/debug/vim-canvas');
const output = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(output,{recursive:true});
const home = realpathSync(mkdtempSync(output+'/vc-today-')), socket = 'day-'+randomUUID();
console.log(home);
const project = home + '/payments';
const env = { PATH:process.env.PATH,HOME:home,USER:process.env.USER,LANG:'en_US.UTF-8',SHELL:'/bin/zsh',TERM:'xterm-256color',
  VIM_CANVAS_HOME:home,VIM_CANVAS_SOCKET:socket,VIM_CANVAS_E2E:home+'/test.js' };
const tmux = (...args)=>execFileSync('tmux',['-u','-L',socket,'-f','/dev/null',...args],
  {env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const write = (n,v)=>writeFileSync(home+'/'+n,typeof v === 'string'?v:JSON.stringify(v));
const read = n=>existsSync(home+'/'+n) ? readFileSync(home+'/'+n,'utf8') : '';
const feed = {api:1,account:'demo',items:[
  {id:'PAY-29',title:'检查商户回调的重复通知',body:'确认重试请求只入账一次，交付时附上回归结果。',priority:1,project:'PAY',due:dayKey(Date.now())},
  {id:'PAY-37',title:'核对导出的时间范围',body:'每月最后一天的交易也要计入报表。',project:'PAY'},
  {id:'PAY-39',title:'退款记录补充搜索入口',body:'先确认交互稿。',project:'PAY',due:dayKey(Date.now()+2*86400000)},
]};

async function drive() {
  const wait = ms=>new Promise(r=>setTimeout(r,ms));
  const until = async (f,name)=>{ for(let n=0;n<180;n++){ if(f())return; await wait(80); } throw Error('timeout '+name); };
  const $ = s=>document.querySelector(s);
  const key = key=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  const log = line=>window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (pass,msg)=>{if (!pass) throw Error(msg);};
  try {
    await until(()=>window.__vc?.ready,'init');
    const {plugins:h,rt,term,reader,invoke,state} = window.__vc;
    ok(h.host.home.includes('/vc-today-'),'private profile required');
    const snap = async name=>{await wait(280);await invoke('e2e_snapshot',{path:h.host.home+'/'+name+'.png'});};
    key(' ');key('w');
    await until(()=>h.panel==='today' && $('.db-wait'),'session-only brief');
    ok(!h.demo && h.day.count===1 && !h.feeds.length && $('.db-wait').innerText.includes('确认本次灰度范围吗'),'no account waiting prompt');
    await snap('waiting-only');
    $('.db-wait button').click();
    await until(()=>rt.mode==='read' && reader.source==='pane' && !reader.loading,'read pane');
    ok(!term.target && reader.text.includes('确认本次灰度范围吗'),'reader attached or lost pane');
    await snap('question');
    key('q');
    await until(()=>h.panel==='today' && $('.db-wait'),'return to brief');
    await log('RELEASE private session');
    await until(()=>!$('.db-wait') && h.day.running.length===1,'live session update');
    ok(h.day.count===0,'working agent counted as a decision');
    await log('PASS session without accounts, read-only pane and q return, prompt to working');
    // A lost send receipt is not an invitation to continue the card.
    const original = state.cards[0];
    original.deliveryPending = true;
    original.draft = 'fixture draft must stay private';
    h.sessionsChanged();
    ok(h.day.checks.length===1 && !h.day.waiting.length && !h.day.running.length &&
      h.day.risks.length===1 && !$('.db-first').innerText.includes('fixture draft'),'pending receipt classification');
    ok(h.cursor===original.id && $('.db-first').dataset.cursor===original.id,'uncertain receipt must be first');
    await snap('pending');
    await h.act('signal',{id:original.id});
    await until(()=>rt.mode==='read' && !reader.loading,'read uncertain input');
    key('q');
    ok(!term.target && original.deliveryPending && original.draft==='fixture draft must stay private','inspection modified the draft');
    delete original.deliveryPending; delete original.draft;
    h.sessionsChanged();
    await log('PASS uncertain send is a separate risk, read only with the draft intact');
    h.command('personal');
    await until(()=>h.spec.id==='personal' && !h.syncing && h.day.all.length===3,'file load');
    ok(h.day.rest.length===2 && h.day.today.length===1,'due and unscheduled');
    await h.act('add');
    $('dialog textarea').value='关于 PAY-29 的反馈\n保持账单一致，确认重复通知只入账一次。';
    $('dialog form').requestSubmit();
    await until(()=>!$('dialog[open]'),'quick capture');
    ok(h.day.today.length===1 && h.day.today[0].items.length===2 && h.day.today[0].pinned,'local grouping failed');
    await snap('file-brief');
    await h.act('prepare',{id:h.day.today[0].id});
    ok(h.form.related.length===1 && h.form.workspace===state.ws && !h.form.auto,'workspace or attached evidence missing');
    await h.act('back'); await h.act('later',{id:h.day.today[0].id});
    ok(h.day.later.length===1 && h.day.risks.length===1,'lost deferred risk');
    await h.host.flush();
    await log('BREAK source');
    await wait(580);
    await h.act('sync');
    await until(()=>!h.syncing, 'invalid feed');
    ok($('.db-warn')?.innerText.includes('未同步') && h.day.later.length===1 && h.day.all.length===3,'failure cleared cache or did not warn');
    await snap('sync-failed');
    await log('RESTORE source');
    await wait(580);
    await h.act('sync');
    await until(()=>!h.syncing, 'feed recovery');
    ok(!$('.db-warn') && !h.day.later.length && h.day.today[0].item.title.includes('补充验收'),'old reminder hid new revision');
    await h.act('prepare',{id:h.day.today[0].id});
    ok(h.form.item.version===h.day.today[0].item.version && h.form.related.length===1,'stale handoff form');
    await h.act('back');
    await h.act('evidence',{id:h.day.today[0].id});
    await snap('recovered');
    ok(state.cards.length===1 && !h.real.runs.length && !term.target,'preview launched a task');
    await log('PASS file + manual exact match, no double count, cache warning, semantic update invalidates snooze');
    const group = h.day.today[0];
    await h.act('handled',{id:group.id});
    ok($('dialog[open]')?.innerText.includes('2 条资料') && !h.real.hidden.length,'local confirmation');
    $('dialog form').requestSubmit();
    await until(()=>!h.dialog.open && h.real.hidden.length===2,'archive both');
    ok(!h.day.today.length && h.day.rest.length===2,'group remained in brief');
    await h.act('library');
    await h.act('tab',{tab:'history'});
    ok(h.tab==='history','missing local history');
    await h.act('restore');
    await until(()=>h.real.hidden.length===1,'restore one');
    await h.act('restore');
    await until(()=>h.real.hidden.length===0,'restore both');
    await h.act('back');
    ok(h.day.today[0]?.items.length===2,'restore did not restore grouping');
    await log('PASS confirmed local group archive, restored each source and recovered one decision');
    await log('PASS today');
  } catch(e) { await log('FAIL '+e+' '+document.body.innerText.slice(-650)); }
}

function fixture(home) {
  const fs = require('node:fs');
  process.stdout.write('Enter to confirm\n确认本次灰度范围吗？\n');
  process.stdin.on('data',data=>fs.appendFileSync(home+'/input',data));
  setInterval(()=>{if(fs.existsSync(home+'/go'))process.stdout.write('\x1b[2J\x1b[H正在核对灰度配置…\n');},400);
}

let child;
try {
  for (const p of [project,home+'/plugins',home+'/feeds']) mkdirSync(p);
  write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
  write('state.json',{language:'zh-CN',ws:project,cur:'one',workspaces:[{path:project,name:'payments',color:'#78dce8'}],
    cards:[{id:'one',ws:project,title:'灰度策略',agent:'fixture',x:0,y:0,named:true,preview:[]}]});
  write('fixture.cjs','('+fixture.toString()+')('+JSON.stringify(home)+')');
  write('agents.json',[{id:'fixture',key:'f',command:[process.execPath,home+'/fixture.cjs']}]);
  write('plugins/brief.json',{extends:'work-station@0.1',view:{kind:'dailyBrief'}});
  write('plugins/personal.json',{extends:'work-station@0.1',id:'personal',version:'1.0',command:'personal',
    view:{title:'我的简报'},opts:{sources:['file.incoming'],agent:'fixture',workspaceByProject:{PAY:'payments'}}});
  write('feeds/incoming.json',feed);
  write('test.js','('+drive.toString()+')()');
  tmux('new-session','-d','-x','100','-y','26','-s','vc-one','-c',project,'--',process.execPath,home+'/fixture.cjs');
  child=spawn(binary,[],{env,cwd:home,stdio:'ignore'});
  const steps = new Set();
  for (let i=0;i<600;i++) {
    await delay(70);
    const log = read('e2e.log');
    if (/^(FAIL|PASS today)/m.test(log) || child.exitCode!==null) break;
    for (const step of ['RELEASE','BREAK','RESTORE']) if (log.includes(step+' ') && !steps.has(step)) {
      steps.add(step);
      if (step==='RELEASE') write('go','1');
      if (step==='BREAK') write('feeds/incoming.json','{');
      if (step==='RESTORE') {
        feed.items[0].title+=' · 补充验收';
        write('feeds/incoming.json',feed);
      }
    }
  }
  const result=read('e2e.log');console.log(result.trim());
  assert.match(result,/^PASS today/m);
  assert.equal(read('input'),'');
  assert.equal(tmux('list-sessions','-F','#{session_name} #{session_attached}'),'vc-one 0');
  assert.ok(!read('state.json').includes('保持账单一致'));
  console.log('PASS tmux unchanged, zero input bytes, source bodies absent from layout');
} finally {
  if (child?.exitCode===null) child.kill();
  try{tmux('kill-server');}catch{}
}
