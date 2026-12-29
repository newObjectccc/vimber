// macOS WKWebView, AppKit menu, isolated SQLite home, no network or Agent.
// Substitute file selection and the fixed remote endpoint's response.
// Native bounded reads are exercised in plugin_store's Rust tests.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

const base = dirname(fileURLToPath(import.meta.url));
const binary = resolve(process.env.VC_TEST_BINARY || base + '/../../src-tauri/target/debug/vim-canvas');
const out = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(out+'/vc-packages-'));
console.log(home);
const write = (file,value) => writeFileSync(home+'/'+file,typeof value === 'string' ? value : JSON.stringify(value));
const readLog = () => existsSync(home+'/e2e.log') ? readFileSync(home+'/e2e.log','utf8') : '';

// Independent package created after the native binary was built. No gallery,
// special-case route, imports from the app or custom host code.
const separate = {
  manifest:{ api:2,id:'review-notes',version:'1.0.0', description:'保留复盘笔记，查看已授权的 Agent 列表。',
    view:{ slot:'sidebar.top',kind:'panel',title:'我的复盘',icon:'bookmark' }, command:'retrospect',
    keys:{ open:'<Space>u' }, permissions:['storage','agents.read','files.pick'] },
  code:`function render(ctx) {
    if (typeof globalThis.fetch !== 'undefined' || typeof window !== 'undefined' ||
        typeof __TAURI_INTERNALS__ !== 'undefined' || typeof require !== 'undefined' ||
        ctx.sessions || ctx.projects || ctx.canvas) throw 'unexpected access';
    if (ctx.event.type === 'action') ctx.storage.note = ctx.event.values.note;
    if (ctx.event.type === 'file') ctx.storage.note = ctx.event.name + ' ' + ctx.event.content;
    return [{type:'heading',text:'独立插件已运行'},
      {type:'text',text:ctx.storage?.note || '暂无笔记'},
      {type:'field',name:'note',label:'复盘笔记'},
      {type:'button',label:'保存',action:'save',key:'s'},
      {type:'file'},{type:'terminal', id:'s0'}, {type:'network',index:0}];
  }`,
};
write('review-notes.vimber',separate);
const candidate = readFileSync(home+'/review-notes.vimber','utf8');

async function drive(pass, file) {
  const $ = s => document.querySelector(s);
  const all = s => [...document.querySelectorAll(s)];
  const key = (key, target = document.body) => target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  const chord = k => { key(' '); key(k); };
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (pass,msg) => { if (!pass) throw Error(msg); };
  const wait = ms => new Promise(r => setTimeout(r,ms));
  const errors = [];
  addEventListener('error',e => errors.push(String(e.message)));
  addEventListener('unhandledrejection',e => errors.push(String(e.reason)));
  const until = async (f,label) => {
    const start = Date.now();
    while (Date.now() - start < 10500) {
      if (await f()) return;
      if (errors.length) throw Error(errors.join(' / '));
      await wait(45);
    }
    throw Error('timeout ' + label + ' hidden=' + document.hidden);
  };
  const click = s => { const el = $(s); ok(el && !el.disabled,'missing '+s); el.click(); };
  const op = (name,id='') => '[data-op="'+name+'"]'+(id ? '[data-id="'+id+'"]' : '');
  const dialog = () => until(() => $('dialog[open]'),'dialog');
  const submit = async () => {
    click('dialog button[type=submit]');
    await until(() => !$('dialog[open]') || $('.vc-dialog-error')?.innerText,'submit');
    ok(!$('.vc-dialog-error')?.innerText,'dialog error '+$('.vc-dialog-error')?.innerText);
  };
  const grant = name => click('dialog input[value="'+name+'"]');
  const ready = () => until(() => $('.vp-root[aria-busy=false]'),'panel startup');
  const menu = (select=null) => window.__vc.invoke('e2e_plugin_menu',{select});
  const menuIndex = async title => (await menu()).items.findIndex(x => x.name.startsWith(title));
  try {
    await until(() => window.__vc?.ready,'startup');
    const { plugins:h, rt, invoke, state, reader } = window.__vc;
    ok(h.host.home.includes('/vc-packages-'),'private profile required');
    const snap = async name => {await wait(180); await invoke('e2e_snapshot',{path:h.host.home+'/'+name+'.png'});};
    const original = h.host.invoke;
    let selection = file;
    h.host.invoke = (command, args) => command === 'choose_plugin_file'
      ? Promise.resolve(args.bundle ? { name:'review-notes.vimber',content:selection } : {name:'todo.txt',content:'复盘摘要'})
      : original(command,args);
    const timeline = 'session-timeline';
    const spec = () => h.registry.plugins.find(p => p.id === timeline);
    const manager = async () => {
      if (h.panel !== 'manager') chord('P');
      await until(() => $(op('package-install')) && !h.acting && !h.dialog.open,'manager');
    };
    if (pass === 'first') {
      await manager();
      await snap('manager');
      click(op('package-sample', timeline)); await dialog();
      ok(!all('dialog input:checked').length && $('dialog input[value="sessions.open"]').disabled,'implicit access');
      await snap('review');
      click('dialog [data-op="dismiss"]');
      await until(() => !h.dialog.open && !h.acting,'cancel install');
      ok(!spec(),'cancelled installation persisted');
      click(op('package-sample',timeline)); await dialog(); await submit();
      ok(spec()?.package.grants.length === 0 && h.panel === 'manager','auto-launched or auto-granted');
      await until(async () => (await menuIndex('会话时间线'))>=0,'native plugin entry');
      await menu(await menuIndex('会话时间线'));
      await ready();
      ok($('.vp-root').innerText.includes('选择要展示') && !$('.vp-root').innerText.includes('atlas'),'access without grants');
      await snap('denied');
      await log('PASS cancelled install, opt-in grants, native menu, denied view');
      click(op('permissions')); await dialog();
      for (const name of ['sessions.read','sessions.open','storage','projects.read']) grant(name);
      await submit();
      await until(() => $('.vp-metric') && all('.vp-target').length === 4,'grant and reopen');
      ok(!$('.vp-root').innerText.includes('私有项目会话'),'scope crossed project');
      await snap('timeline');
      await log('Timeline ready, hidden=' + document.hidden);
      const before = state.cards[0].title;
      state.cards[0].title = '状态变更已送达';
      h.sessionsChanged();
      await until(() => $('.vp-root')?.innerText.includes('状态变更已送达'),'subscribed title change');
      state.cards[0].title = before; h.sessionsChanged();
      await until(() => !$('.vp-root').innerText.includes('状态变更已送达'),'event refresh');
      await log('PASS subscribed change and restore');
      all('.vp-panel [data-index]')[0].click();
      await until(() => $('.vp-root').innerText.includes('取消收藏'),'starred');
      key('s');
      await until(() => all('.vp-target').length === 1,'shortcut filter');
      click('.vp-target');
      await until(() => rt.mode === 'read' && reader.card?.id === 's0','host reader');
      key('q'); await ready();
      ok($('.vp-root').innerText.includes('取消收藏'),'reader round trip');
      key('Escape'); chord('v'); await ready();
      ok(h.spec.id === timeline && $('.vp-root').innerText.includes('取消收藏'),'shortcut or restart storage');
      await log('PASS live events, current project scope, local shortcut, persistent star and reader return');
      await manager();
      const collision = JSON.parse(file);
      collision.manifest.keys.open = '<Space>z';
      selection = JSON.stringify(collision);
      click(op('package-install'));
      await until(() => h.toast.innerText.includes('keymaps.conf 第 1 行') && !h.acting,'personal shortcut collision');
      ok(!h.dialog.open && !h.registry.byKey('z'),'conflicting entry was installed');
      selection = file;
      await log('PASS personal keymaps.conf collision stopped before installation');
      click(op('package-install')); await dialog();
      grant('storage'); grant('files.pick'); await submit();
      chord('u'); await ready();
      ok($('.vp-root').innerText.includes('独立插件已运行') && !$('.vp-root').innerText.includes('进入交互'),'foreign package or unauthorized control');
      const input = $('[data-panel-field]');
      const spacing = $('.vp-root [data-index]').getBoundingClientRect().top - input.getBoundingClientRect().bottom;
      ok(spacing >= 0 && spacing < 48,'stacked form vertical gap ' + spacing);
      input.focus(); input.value = '<img src=x onerror=alert(1)> 本地笔记';
      key('Enter',input);
      await until(() => $('.vp-text')?.textContent === input.value,'form and escape');
      ok(!$('.vp-root img'),'guest injected markup');
      all('.vp-root button').find(b => b.innerText.includes('选取文本')).click();
      await until(() => $('.vp-text')?.textContent === 'todo.txt 复盘摘要','file selection');
      await snap('foreign');
      await log('PASS external .vimber, no host bridge, field submission, escaped text, mediated file selection');
      await manager();
      click(op('package-toggle',timeline));
      await until(() => !spec().enabled && !h.acting,'disabled');
      await until(async () => (await menuIndex('会话时间线')) === -1,'hidden native entry');
      ok(!h.registry.byKey('v') && !h.registry.byCommand('timeline') && !$('[data-plugin="session-timeline"]'),'disabled routes');
      await log('PASS first');
    } else {
      ok(!spec().enabled && !h.registry.byKey('v'),'disable not persisted');
      chord('u'); await ready();
      ok($('.vp-text')?.textContent === 'todo.txt 复盘摘要','external data after app restart');
      await manager();
      click(op('package-toggle', timeline));
      await until(() => spec().enabled && !h.acting,'re-enable');
      chord('i'); await ready();
      ok(h.spec.id === timeline,'dormant personal shortcut was lost');
      key('Escape');
      key(':'); const command = $('#cmdi'); command.value='timeline'; key('Enter',command);
      await ready();
      ok($('.vp-root').innerText.includes('取消收藏'),'lost state after restart');
      const stale = spec().package.revision;
      click(op('permissions')); await dialog();
      grant('sessions.read');
      ok(!$('dialog input[value="sessions.open"]').checked,'dependent permission');
      await submit(); await ready();
      ok(!$('.vp-target') && $('.vp-root').innerText.includes('选择要展示'),'access after revoke');
      let refused = false;
      try { await invoke('plugin_package',{request:{op:'save',id:timeline,revision:stale,data:{}}}); }
      catch { refused = true; }
      ok(refused,'stale write after revoke');
      await log('PASS app restart, disabled state, independent storage, command and revocation');
      await manager();
      const changed = JSON.parse(file);
      const current = h.registry.byKey('u').package.revision;
      changed.code = 'function render(';
      selection = JSON.stringify(changed);
      click(op('package-update','review-notes')); await dialog();
      click('dialog button[type=submit]');
      await until(() => h.dialog.querySelector('.vc-dialog-error')?.innerText.includes('编译失败'),'invalid update');
      ok(current === h.registry.byKey('u').package.revision,'invalid update replaced current');
      click('dialog [data-op="dismiss"]');
      await until(() => !h.dialog.open && !h.acting,'cancel update');
      changed.manifest.version = '2.0.0';
      const endpoint = 'https://example.invalid/releases.json';
      changed.manifest.permissions = ['storage','sessions.read','network.read','terminal.open'];
      changed.manifest.endpoints = [endpoint];
      changed.code = 'function render(ctx) { return [{type:"text",text:ctx.event.content || ctx.storage?.note || "v2 独立升级"},' +
        '{type:"network",index:0},{type:"terminal",id:ctx.sessions?.[0]?.id}]; }';
      selection = JSON.stringify(changed);
      click(op('package-update','review-notes')); await dialog();
      ok(!h.dialog.querySelector('input:checked'),'update silently inherited access');
      ok(h.dialog.innerText.includes('2.0.0'),'wrong update '+h.dialog.innerText);
      await snap('update'); await submit(); chord('u'); await ready();
      ok($('.vp-text').textContent === 'v2 独立升级','stale script or storage leak');
      ok(!$('.vp-target') && !$('.vp-root').innerText.includes('example.invalid'),'ungranted controls visible');
      click(op('permissions')); await dialog();
      for (const name of changed.manifest.permissions) grant(name);
      await submit(); await ready();
      ok($('.vp-text').textContent === 'todo.txt 复盘摘要','storage after update');
      const originalFetch = window.fetch;
      let sent = 0;
      window.fetch = async (target,opts) => {
        if (target !== endpoint) return originalFetch(target,opts);
        sent++;
        ok(opts.method === 'GET' && opts.credentials === 'omit' && opts.redirect === 'error' && !opts.body,'unexpected request');
        return new Response('示例数据');
      };
      const network = () => all('.vp-root button').find(b => b.innerText.includes('example.invalid')).click();
      network(); await dialog();
      ok(!sent && h.dialog.innerText.includes(endpoint),'network did not wait for explicit confirmation');
      await snap('network');
      click('dialog [data-op="dismiss"]'); await until(() => !h.dialog.open,'cancel network');
      network(); await dialog();
      ok(!sent,'request sent after cancel');
      await submit(); await ready();
      ok(sent === 1 && $('.vp-text').textContent === '示例数据','network result');
      window.fetch = originalFetch;
      click('.vp-target'); await dialog();
      ok(h.dialog.innerText.includes(state.cards[0].title),'wrong session in confirmation');
      await snap('terminal');
      click('dialog [data-op="dismiss"]'); await until(() => !h.dialog.open,'cancel terminal');
      ok(rt.mode === 'plugin' && h.spec.id === 'review-notes','cancel entered session');
      click('.vp-target'); await dialog();
      const previous = state.cards[0].planned;
      state.cards[0].planned = true;
      click('dialog button[type=submit]');
      await until(() => h.dialog.querySelector('.vc-dialog-error')?.innerText.includes('当前会话不可交互'),'stale target');
      state.cards[0].planned = previous;
      click('dialog [data-op="dismiss"]'); await until(() => !h.dialog.open,'close terminal error');
      await log('PASS confirmed one fixture GET, cancelled network and terminal, rechecked target on submit');
      await manager();
      changed.manifest.version='2.1.0';
      changed.code='function render() { while (true) {} }';
      selection=JSON.stringify(changed);
      click(op('package-update','review-notes')); await dialog(); await submit();
      chord('u'); await ready();
      ok($(op('retry')) && $('.vp-root').innerText.includes('超时'),'loop did not stop');
      await snap('timeout');
      key('Escape'); chord('w');
      await until(() => h.panel === 'linear' && $('.ls-welcome'),'other plugin after fault');
      await log('PASS replace code, explicit re-consent, preserved data, timeout isolated and built-in still usable');
      await manager();
      for (const id of [timeline,'review-notes']) {
        click(op('package-remove',id)); await dialog();
        if (id === timeline) {
          click('dialog [data-op="dismiss"]'); ok(spec(),'cancel remove');
          await until(() => !h.dialog.open && !h.acting,'cancel remove');
          click(op('package-remove',id)); await dialog();
        }
        await submit();
        ok(!h.registry.plugins.find(p => p.id === id),'entry still present');
      }
      ok((await invoke('plugin_package',{request:{op:'catalog'}})).length === 0,'catalog retained uninstalled package');
      ok(!errors.length,'errors '+errors.join(' / '));
      await log('PASS restart');
    }
  } catch (error) {
    await log('FAIL '+String(error)+' '+(error.stack || '')+' '+(document.querySelector('.vc-page')?.innerText || '').slice(0,320)+' '+errors.join(' / '));
  }
}

mkdirSync(home+'/atlas');
mkdirSync(home+'/orbit');
const seed = board(home+'/atlas',4);
const titles = ['修正侧栏的筛选状态','核对导出权限','验证插件安装与重启','更新接口说明'];
seed.cards.forEach((c,i) => Object.assign(c,{title:titles[i], agent:['codex','claude','pi','droid'][i],startedAt:Date.now()-i*3600000}));
seed.workspaces.push({name:'orbit',path:home+'/orbit',color:'#a9dc76'});
seed.cards.push({ ...seed.cards[0], id:'private', ws:home+'/orbit', title:'私有项目会话' });
write('state.json',{...seed,language:'zh-CN'});
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
const env = { PATH:process.env.PATH, HOME:home, USER:process.env.USER, LANG:'en_US.UTF-8', SHELL:'/bin/zsh',TERM:'xterm-256color',
  VIM_CANVAS_HOME:home, VIM_CANVAS_SOCKET:'packages-'+randomUUID(),VIM_CANVAS_E2E:home+'/test.js' };
try {
  for (const pass of ['first','restart']) {
    write('keymaps.conf',pass === 'first' ? 'map menu.theme <Leader>z\n' : 'map menu.theme <Leader>v\nmap plugin.session-timeline <Leader>i\n');
    write('test.js','('+drive.toString()+')('+JSON.stringify(pass)+','+JSON.stringify(candidate)+')');
    const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
    const done = new Promise(resolve => child.once('exit',resolve));
    try {
      for (let i=0; i<1600; i++) {
        await delay(60);
        const text = readLog();
        if (text.includes('PASS '+pass) || text.includes('FAIL') || child.exitCode !== null) break;
      }
      const result = readLog();
      assert.ok(result.includes('PASS '+pass),result);
    } finally { if (child.exitCode===null) child.kill(); await done; }
  }
  console.log(readLog().trim());
} finally {
  spawnSync('tmux',['-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','kill-server'],{env,stdio:'ignore'});
}
