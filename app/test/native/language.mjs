// macOS E2E build with signed Work Station and Codediff in sibling Plugins/.
// Each run uses its own app data, repository, and tmux socket. No user agents.
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

async function drive(pass) {
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const $ = selector => document.querySelector(selector);
  const wait = ms => new Promise(r => setTimeout(r,ms));
  const ok = (value,msg) => { if (!value) throw Error(msg); };
  const errors = [];
  addEventListener('error', e => errors.push(e.message));
  addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  const until = async (test,name) => {
    for (let i=0; i<110; i++) {
      if (await test()) return;
      await wait(55);
    }
    throw Error('timeout '+name);
  };
  try {
    await until(()=>window.__vc?.ready,'app ready');
    const {state,plugins:h,invoke,preferences} = window.__vc;
    ok(h.host.home.includes('vc-language-'),'unexpected profile');
    const snapshot = async name => {
      await wait(200);
      await invoke('e2e_snapshot',{path:h.host.home+'/'+name+'.png'});
    };
    const check = async language => {
      const zh = language === 'zh-CN';
      ok(document.documentElement.lang === language && state.language === language,'language '+language);
      ok(state.cards[0].draft === '草稿 {0}' && state.cards[0].title === '原文 {1}', 'user text changed');
      ok($('#settings-open').textContent === (zh?'设置':'Settings'), 'settings label');
      ok($('[data-side-filter="sessions"]').innerText.includes(zh?'只看会话':'Sessions only'),'session toggle');
      await until(async()=>{
        const menu = await invoke('e2e_plugin_menu',{select:null});
        return menu.roots.includes(zh?'插件':'Plugins') && menu.items.some(i=>i.name.includes('Codediff'));
      },'native menu '+language);
      for (const el of document.querySelectorAll('.side-filters button')) {
        ok(el.scrollWidth <= el.clientWidth+1,'clipped filter: '+el.innerText);
      }
      await until(()=>$('#disk-free').textContent.includes(zh?'可用':'free'), 'disk label');
      await log('PASS '+language+' · canvas, native menu, user content and sidebar');
    };
    const choose = async language => {
      $('#settings-open').click();
      await until(()=>preferences.dialog.open,'settings');
      const select = $('[data-language]');
      ok(select.value === state.language, 'select and state disagree');
      select.value = language;
      select.dispatchEvent(new Event('change',{bubbles:true}));
      await until(()=>state.language === language, 'change');
      await check(language);
      await snapshot('settings-'+language);
      preferences.dialog.querySelector('[data-close]').click();
      await until(()=>!preferences.dialog.open,'close settings');
    };
    const views = async language => {
      // A translated header can appear before the Git scan has produced
      // a file or the source catalog can be used. Wait for the real controls.
      for (const [selector,control] of [['[data-plugin="work-station"]','[data-op="connect"]'],
          ['[data-plugin="codediff"]','[data-cd="stage"]'],['[data-manage]','[data-op="package-install"]']]) {
        $(selector).click();
        await until(()=>h.visible && !h.acting && h.page.querySelector(control),'open '+selector);
        const body = h.page.innerText;
        const key = h.panel === 'manager' ? 'plugins' : h.spec.id;
        await log('VIEW '+key+' '+language+' '+body.slice(0,520).replaceAll('\n',' '));
        await snapshot(key+'-'+language);
        if (key === 'work-station') ok(body.includes(language === 'en'?'Authorize Linear':'授权 Linear'),'source labels');
        if (key === 'codediff') {
          ok(body.includes(language === 'en'?'Changed files':'改动文件'),'diff labels');
          ok(body.includes(language === 'en'?'Stage file':'暂存文件'),'file action');
        }
        if (key === 'plugins') {
          ok(body.includes('Linear') && body.includes('Codediff'),'plugin catalog');
          ok(body.includes(language === 'en'?'Session timeline':'会话时间线'),'panel sample');
        }
        h.exit();
        await until(()=>!h.visible, 'exit '+key);
      }
    };
    await until(()=>h.officialDrivers?.size===2,'two signed drivers '+h.error);
    await check(pass==='restart'?'zh-CN':'en');
    if (pass==='fresh') {
      await snapshot('desktop-en');
      await views('en');
      await choose('zh-CN');
      await snapshot('desktop-zh-CN');
    } else {
      await views('zh-CN');
      await choose('en');
      await views('en');
    }
    await wait(350);
    ok(errors.length===0,errors.join(' / '));
    await log('PASS '+pass);
  } catch (error) {
    await log('FAIL '+String(error)+' '+(error.stack||'')+' '+document.body.innerText.slice(0,400)+' '+errors.join(' / '));
  }
}

const binary = resolve(process.env.VC_TEST_BINARY || 'src-tauri/target/debug/vim-canvas');
assert.ok(readFileSync(binary).includes('VIM_CANVAS_E2E'),'use a local e2e build');
const out = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(out+'/vc-language-'));
console.log(home);
const write = (name, data) => writeFileSync(home+'/'+name,typeof data==='string'?data:JSON.stringify(data));
const readLog = () => existsSync(home+'/e2e.log') ? readFileSync(home+'/e2e.log','utf8') : '';
const env = {PATH:process.env.PATH,HOME:home,USER:process.env.USER,LANG:'zh_CN.UTF-8',SHELL:'/bin/zsh',TERM:'xterm-256color',
  VIM_CANVAS_HOME:home,VIM_CANVAS_SOCKET:'language-'+randomUUID(),VIM_CANVAS_E2E:home+'/test.js'};
const ws = home+'/atlas';
mkdirSync(ws);
const git = (...args) => execFileSync('git',args,{env,cwd:ws,stdio:'pipe'});
git('init','-b','main');
write('atlas/example.js','export const greeting = "Welcome";\n');
git('add','example.js');
git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-m','Fixture');
write('atlas/example.js','export const greeting = "你好 {1}";\n');
const layout = board(ws,4);
for (const [i,c] of layout.cards.entries()) {
  c.title = ['原文 {1}','Review a patch','Release checklist','Sync after reconnect'][i];
  c.x = i%2*385;
  c.y = Math.floor(i/2)*250;
  c.preview = ['✓ Build passed','✓ 34 checks passed','  Waiting for review'];
}
layout.cards[0].draft='草稿 {0}';
write('state.json', layout);
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
try {
  for (const pass of ['fresh','restart']) {
    write('test.js','('+drive.toString()+')('+JSON.stringify(pass)+')');
    const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
    const done = new Promise(resolve=>child.once('exit',resolve));
    try {
      for (let i=0; i<650; i++) {
        await delay(60);
        const result = readLog();
        if (result.includes('PASS '+pass+'\n') || result.includes('FAIL') || child.exitCode!==null) break;
      }
      assert.ok(readLog().includes('PASS '+pass+'\n'),readLog());
      const saved = JSON.parse(readFileSync(home+'/state.json','utf8'));
      assert.equal(saved.language,pass==='fresh'?'zh-CN':'en');
      assert.equal(saved.cards[0].draft,layout.cards[0].draft);
    } finally { if (child.exitCode===null) child.kill(); await done; }
  }
  console.log(readLog().trim());
} finally {
  spawnSync('tmux',['-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','kill-server'],{env,stdio:'ignore'});
}
