// A local tmux receiver echoes real bracketed pastes. No model, account,
// clipboard, user layout or ordinary tmux socket is involved.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, renameSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const base = dirname(fileURLToPath(import.meta.url));
const binary = resolve(process.env.VC_TEST_BINARY || base+'/../../src-tauri/target/debug/vim-canvas');
const out = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(out+'/vc-live-'));
const project = home+'/payments', socket = 'vc-live-'+randomUUID();
const env = { HOME:home, USER:process.env.USER, LANG:'en_US.UTF-8', SHELL:'/bin/zsh',
  PATH:home+'/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  VIM_CANVAS_HOME:home, VIM_CANVAS_SOCKET:socket, VIM_CANVAS_E2E:home+'/test.js' };
const write = (file,value) => writeFileSync(home+'/'+file, typeof value === 'string' ? value : JSON.stringify(value));
const read = file => existsSync(home+'/'+file) ? readFileSync(home+'/'+file,'utf8') : '';
const tmux = (...args) => execFileSync('tmux',['-u','-L',socket,'-f','/dev/null',...args],{env,stdio:'pipe'});
console.log(home);

async function drive(pass) {
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const $ = selector => document.querySelector('#station '+selector);
  const until = async (fn,step) => {
    for (let n=0;n<120;n++) { if (fn()) return; await new Promise(r=>setTimeout(r,70)); }
    throw Error('timeout '+step);
  };
  const ok = (value,step) => { if (!value) throw Error(step); };
  try {
    await until(()=>window.__vc?.ready,'ready');
    const { plugins:h, state, invoke } = window.__vc;
    ok(h.host.home.includes('/vc-live-'),'isolated profile required');
    const snapshot = path => invoke('e2e_snapshot',{path:h.host.home+'/'+path+'.png'});
    const card = state.cards[0];
    h.command('pay');
    await until(()=>h.day && !h.syncing && h.views && h.feeds.length,'feed');
    if (pass === 'restart') {
      ok(h.day.responses.length === 1 && h.day.count === 1,'local reply not restored');
      await h.act('response-done',{id:h.day.responses[0].id});
      ok(!h.day.responses.length,'reply still open');
      return log('PASS restart');
    }
    if (pass === 'resolved') {
      ok(!h.day.responses.length && h.real.runs.length===1,'reply came back or duplicate workflow');
      return log('PASS resolved');
    }
    await until(()=>['idle','done'].includes(h.status(card)),'free session');
    await h.act('add');
    $('dialog textarea').value=pass === 'guard' ? 'PAY-29 请回复支付组是否继续放量' : 'PAY-29 请回复支付组放量安排';
    $('dialog form').requestSubmit();
    await until(()=>!h.dialog.open,'new source');
    const t = h.day.today[0];
    ok(t.items.length===2 && t.match?.id===card.id,'unexpected grouping or route');
    const prepare = () => h.act('prepare',{id:t.id});
    card.draft = 'private note';
    await prepare();
    ok(!h.proposal?.delivery && card.draft==='private note','existing draft not protected');
    await h.act('back'); delete card.draft; h.sessionsChanged();
    // Start over as if the user picked a different task, to exercise the new match.
    h.forms.clear();
    await prepare();
    if (pass==='guard') {
      ok(!h.proposal?.delivery && h.proposal?.reason?.includes('手动发送') && !h.real.runs.length,'unsafe paste offered');
      return log('PASS guard');
    }
    ok(h.proposal?.delivery && h.proposal.delivery.target.sid===card.sid,
      'unverified session '+[h.status(card),h.proposal?.reason,h.proposal?.error,h.toast.textContent,$('.db-proposal')?.innerText]);
    await snapshot('confirmed-target');
    if (pass==='preview') {
      h.keydown({key:'Enter',metaKey:true,target:document.body,preventDefault(){}});
      await until(()=>h.dialog.open,'keyboard preview');
      ok(!h.real.runs.length && $('dialog .vc-prompt').textContent===h.proposal.prompt,'shortcut sent early');
      h.dialog.close();
      return log('PASS preview');
    }
    const prompt = h.proposal.prompt;
    await h.act('dispatch');
    ok(h.run?.phase==='doing' && !card.deliveryPending && h.run.attached && h.run.card===card.id,
      'send receipt missing '+[h.run?.phase,h.toast.textContent,$('.vc-run-note')?.innerText]);
    ok(await h.rpc('prompt',{id:h.run.id,review:false})===prompt,'different prompt');
    ok(!h.run.review && $('.db-resume'),'missing response');
    await h.act('deliver');
    $('dialog [name=summary]').value='本地测试完成';
    $('dialog [name=verification]').value='收到并核对完整输入';
    $('dialog form').requestSubmit();
    await until(()=>!h.dialog.open && h.run.phase==='verdict','delivery');
    await h.act('accept');
    ok($('dialog').innerText.includes('留在'),'missing reminder disclosure');
    $('dialog form').requestSubmit();
    await until(()=>!h.dialog.open && h.run.phase==='accepted','acceptance');
    await h.act('back');
    ok(h.day.responses.length===1 && h.day.count===1,'acceptance lost the outstanding reply');
    await snapshot('still-owed');
    await log('PASS sent');
  } catch (e) {
    await log('FAIL '+e+' '+document.querySelector('#station').innerText.slice(-430));
  }
}

let child;
try {
  for (const dir of ['payments','bin','plugins','feeds','status']) mkdirSync(home+'/'+dir);
  execFileSync('cc',['-O1',base+'/agent.c','-o',home+'/bin/droid']);
  write('.zshenv','export PATH="'+env.PATH+'"\n');
  write('plugins/pay.json',{extends:'work-station@0.1',id:'pay',version:'1.0',command:'pay',
    view:{title:'支付工作台'},opts:{sources:['file.pay'],agent:'droid',workflow:'implement-only',workspaceByProject:{PAY:'payments'}}});
  write('feeds/pay.json',{api:1,account:'example',items:[{id:'PAY-29',project:'PAY',title:'检查重复退款',body:'验证重复请求只退款一次。',priority:1}]});
  write('state.json',{language:'zh-CN',ws:project,cur:'c1',workspaces:[{path:project,name:'payments',color:'#78dce8'}],
    cards:[{id:'c1',ws:project,title:'PAY-29 退款',agent:'droid',named:true,x:0,y:0,preview:[],
      sid:'00000000-0000-4000-8000-000000000001',startedAt:Date.now()-2000}]});
  tmux('new-session','-d','-s','vc-c1','-c',project,'-x','380','-y','40',
    '-e','VC_SESSION=c1','-e','VC_AGENT=droid','-e','VC_CARD_ID=c1','-e','VC_STATUS_DIR='+home+'/status','--',home+'/bin/droid');
  const passes = ['guard','preview','sent','restart','resolved'];
  for (const pass of passes) {
    write('test.js','('+drive.toString()+')('+JSON.stringify(pass)+')');
    const before = read('e2e.log').length;
    child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
    for (let n=0;n<280 && child.exitCode===null;n++) {
      await delay(90);
      if (/^(PASS|FAIL)/m.test(read('e2e.log').slice(before))) break;
    }
    const log = read('e2e.log').slice(before);
    console.log(log.trim());
    assert.ok(log.includes('PASS '+pass),'native check failed');
    child.kill(); await new Promise(r=>child.once('exit',r)); child=null;
    if (pass==='preview' || pass==='guard') {
      assert.equal(read('c1.pasted'),'');
      // Each preview uses its own local capture. Clear the temporary journal
      // only, leaving the original pane and layout unchanged.
      for (const file of ['station.sqlite3','station.sqlite3-shm','station.sqlite3-wal']) {
        if (existsSync(home+'/'+file)) renameSync(home+'/'+file,home+'/'+pass+'-'+file);
      }
    }
    else {
      assert.equal(read('c1.sent'),read('c1.pasted'));
      assert.equal(read('c1.sent').split('验证重复请求只退款一次。').length,2);
      assert.ok(!read('state.json').includes('请回复支付组'));
    }
  }
  console.log('PASS one delivery, exact echo, no duplicate after restart, no source body in layout');
} finally {
  child?.kill();
  try { tmux('kill-server'); } catch {}
}
