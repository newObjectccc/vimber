// macOS WKWebView + AppKit + private SQLite home. Only the file chooser is
// substituted. Supply the same binary with / without sibling Plugins/.
// VIMBER_RELEASES and VIMBER_UPDATES contain <id>.vimber files. The second
// test release adds " · 1.0.1" to the h1 and --release-marker:101 to its bar.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

const binary = resolve(process.env.VC_TEST_BINARY);
const out = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(out+'/vc-drivers-'));
console.log(home);
const write = (file,value) => writeFileSync(home+'/'+file,typeof value === 'string' ? value : JSON.stringify(value));
const readLog = () => existsSync(home+'/e2e.log') ? readFileSync(home+'/e2e.log','utf8') : '';
const ids = ['work-station','codediff'];
const location = dirname(binary);
const resources = location.endsWith('/Contents/MacOS') ? resolve(location,'../Resources') : location;
const bundled = ids.every(id => existsSync(resolve(resources,'Plugins',id+'.vimber')));
const releases = dir => Object.fromEntries(ids.map(id => [id,readFileSync(resolve(dir,id+'.vimber'),'utf8')]));
const files = [releases(process.env.VIMBER_RELEASES),releases(process.env.VIMBER_UPDATES)];

async function drive(pass,bundled,[first,latest]) {
  const $ = s => document.querySelector(s);
  const all = s => [...document.querySelectorAll(s)];
  const key = key => document.body.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  const chord = k => { key(' '); key(k); };
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (pass,msg) => { if (!pass) throw Error(msg); };
  const wait = ms => new Promise(r => setTimeout(r,ms));
  const errors = [];
  addEventListener('error',e => errors.push(String(e.message)));
  addEventListener('unhandledrejection',e => errors.push(String(e.reason)));
  const until = async (f,label) => {
    const start = Date.now();
    while (Date.now() - start < 12000) {
      if (await f()) return;
      if (errors.length) throw Error(errors.join(' / '));
      await wait(42);
    }
    throw Error('timeout ' + label);
  };
  const click = s => { const el = $(s); ok(el && !el.disabled,'missing '+s); el.click(); };
  const op = (name,id='') => '[data-op="'+name+'"]'+(id ? '[data-id="'+id+'"]' : '');
  const dialog = () => until(() => $('dialog[open]'),'dialog');
  const submit = async () => {
    click('dialog button[type=submit]');
    await until(() => !$('dialog[open]') || $('.vc-dialog-error')?.innerText,'submit');
    ok(!$('.vc-dialog-error')?.innerText,'dialog error '+$('.vc-dialog-error')?.innerText);
  };
  const cancel = async () => {
    click('dialog [data-op="dismiss"]');
    await until(() => !$('dialog[open]'),'dismiss');
  };
  try {
    await until(() => window.__vc?.ready,'startup');
    const { plugins:h, invoke, state } = window.__vc;
    ok(h.host.home.includes('/vc-drivers-'),'private profile required');
    const snap = async name => {await wait(180); await invoke('e2e_snapshot',{path:h.host.home+'/'+name+'.png'});};
    const original = h.host.invoke;
    let selection;
    h.host.invoke = (command,args) => command === 'choose_plugin_file'
      ? Promise.resolve({name:'local.vimber',content:selection}) : original(command,args);
    const ws = 'work-station', di = 'codediff';
    const title = id => id === ws ? 'Work Station' : 'Codediff';
    const version = id => h.official.get(id)?.pack?.version;
    const manager = async () => {
      if (h.panel !== 'manager') chord('P');
      await until(() => $(op('package-install')) && !h.acting && !h.dialog.open,'manager');
    };
    const check = async (id,active) => {
      const spec = h.registry.active.find(p => p.id === id);
      ok(!!spec === active,'registry '+id);
      ok(!!h.registry.byKey(id === ws ? 'v' : 'g') === active,'personal binding '+id);
      ok(!!h.registry.byCommand(id === ws ? 'work' : 'diff') === active,'command '+id);
      ok(all('style[data-driver="'+id+'"]').length === (active ? 1 : 0),'style lifecycle '+id);
      await until(async () => (await invoke('e2e_plugin_menu',{select:null})).items
        .some(x => x.name.startsWith(title(id))) === active,'native menu '+id);
      if (id === di) ok(h.sessionActions.some(x => x.command === di) === active,'session action');
      if (!active) await checkRevoked(id);
    };
    const checkRevoked = async id => {
      const request = id === di ? {op:'repository',card:'s0',action:{kind:'repository'}} :
        {op:'startListener',id:'uninstalled'};
      let denial = '';
      try { await invoke('plugin_host',{request:{api:1,...request}}); }
      catch (e) { denial = String(e); }
      ok(denial.includes('安装并启用'),'native service not revoked: '+id+' '+denial);
    };
    const review = async (source,id) => {
      selection = source;
      click(id ? op('package-update',id) : op('package-install'));
      await until(() => h.dialog.open || (!h.acting && !h.toast.hidden),'file preview');
      ok(h.dialog.open,'missing preview '+h.toast.innerText);
      ok(h.dialog.innerText.includes('已验证发布者签名') && h.dialog.innerText.includes('主程序相同'),'no disclosure');
    };
    const open = async (id,updated) => {
      if (h.panel === 'manager') { key('Escape'); await until(() => !h.visible,'exit manager'); }
      chord(id === ws ? 'v' : 'g');
      const bar = id === ws ? '.ls-top' : '.cd-top';
      await until(() => $(bar + ' h1'),'command '+id);
      ok($(bar + ' h1').innerText.includes('1.0.1') === updated,'stale JS '+id);
      ok((getComputedStyle($(bar)).getPropertyValue('--release-marker').trim() === '101') === updated,'stale CSS '+id);
      if (updated) await snap(id+'-updated');
      key('Escape');
      await until(() => !h.visible,'exit '+id);
      await manager();
    };
    const toggle = async (id,active) => {
      click(op('toggle',id)); await until(() => !h.acting,'toggle'); await check(id,active);
    };
    const remove = async id => {
      click(op('driver-remove',id)); await dialog(); await cancel();
      ok(!!version(id),'cancel removed '+id);
      click(op('driver-remove',id)); await dialog(); await submit();
      await check(id,false);
      ok(!version(id),'still installed '+id);
    };
    const ensure = () => {
      ok(!errors.length,errors.join(' / '));
      ok(h.registry.byCommand('focus')?.parent === 'work-station@0.1','lost declarative child');
      ok(!h.registry.issues.length,'registry errors '+JSON.stringify(h.registry.issues));
      ok(state.cards.some(c => c.id === 's0'),'lost existing session');
    };
    await manager();
    ensure();
    if (pass === 'install') {
      for (const id of [ws,di]) await check(id,bundled);
      await snap(bundled ? 'bundled' : 'bare');
      if (!bundled) {
        await review(first[ws]); await snap('consent'); await cancel();
        ok(!version(ws),'cancel installed code');
        for (const id of [ws,di]) {
          await review(first[id]); await submit(); await check(id,true);
        }
      }
      ok(h.registry.active[0].id === ws && h.registry.active[1].id === di,'sidebar order');
      await open(ws,false); await open(di,false);
      await snap('installed');
      await log('PASS '+(bundled ? 'bundled discovery' : 'core-only boot, cancelled install, separate installs')+', menu, bindings, commands and both views');
      const before = h.official.get(ws).revision;
      for (const [source,reason] of [[first[di],'一致'],[first[ws].replace('1.0.0','9.0.0'),'签名']]) {
        selection = source;
        click(op('package-update',ws));
        await until(() => !h.acting && !h.toast.hidden,'rejected selection');
        ok(!h.dialog.open && h.toast.textContent.includes(reason),'wrong rejection '+h.toast.textContent);
        ok(h.official.get(ws).revision === before && version(ws) === '1.0.0','bad update persisted');
      }
      await snap('rejected');
      let invalid = false;
      try { await invoke('driver_packages',{request:{op:'install',id:ws,content:selection,expected:before}}); }
      catch { invalid=true; }
      ok(invalid,'native store accepted corrupted signature');
      await log('PASS wrong target and tampered package rejected by UI and native store, old release retained');
      // Toggle in the shared native store, leaving the first renderer stale.
      for (const id of [ws,di]) {
        await h.rpc('toggle',{plugin:id,enabled:false});
        await checkRevoked(id);
        await h.rpc('toggle',{plugin:id,enabled:null});
      }
      await log('PASS a stale view cannot use a service disabled by another window');
      await toggle(ws,false);
      await review(latest[ws],ws); await snap('updating'); await submit();
      await check(ws,false);
      await toggle(ws,true); await open(ws,true);
      await review(latest[di],di); await submit(); await open(di,true);
      await review(first[di],di);
      ok(h.dialog.innerText.includes('回退'),'unmarked downgrade'); await cancel();
      await snap('upgraded');
      await log('PASS both 1.0.0 → 1.0.1 with changed JS and CSS, disabled choice and custom binding retained, downgrade cancelled');
    } else if (pass === 'restart') {
      for (const id of [ws,di]) {
        ok(version(id) === '1.0.1','version lost '+id);
        await check(id,true); await open(id,true);
        if (bundled) {
          click(op('driver-restore',id)); await dialog(); await submit();
          ok(version(id) === '1.0.0','restore failed'); await open(id,false);
        }
        await remove(id);
      }
      await snap('removed');
      await log('PASS upgraded code after restart, cancel uninstall, remove both, menus and styles released');
    } else {
      for (const id of [ws,di]) {
        await check(id,false);
        ok(!version(id),'reappeared after removal');
        if (bundled) { click(op('driver-restore',id)); await dialog(); }
        else await review(first[id]);
        await submit(); await check(id,true); await open(id,false);
      }
      await snap('reinstalled');
      await log('PASS removal survived restart, reinstall, derived view and existing sessions preserved');
    }
    ensure();
    await log('PASS '+pass);
  } catch (error) {
    await log('FAIL '+String(error)+' '+(error.stack || '')+' '+(document.querySelector('.vc-page')?.innerText || '').slice(0,420)+' '+errors.join(' / '));
  }
}

mkdirSync(home+'/atlas');
mkdirSync(home+'/plugins');
write('state.json',board(home+'/atlas',3));
write('plugins/key.json',{extends:'work-station@0.1',keys:{open:'<Space>v'}});
write('plugins/focus.json',{extends:'work-station@0.1',id:'focus',command:'focus',version:'1.0',view:{title:'My Focus'}});
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
const env = { PATH:process.env.PATH, HOME:home, USER:process.env.USER, LANG:'en_US.UTF-8', SHELL:'/bin/zsh',TERM:'xterm-256color',
  VIM_CANVAS_HOME:home, VIM_CANVAS_SOCKET:'drivers-'+randomUUID(),VIM_CANVAS_E2E:home+'/test.js' };
try {
  for (const pass of ['install','restart','reinstall']) {
    write('test.js','('+drive.toString()+')('+JSON.stringify(pass)+','+bundled+','+JSON.stringify(files)+')');
    const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
    const done = new Promise(resolve => child.once('exit',resolve));
    try {
      for (let i=0; i<1000; i++) {
        await delay(60);
        const text = readLog();
        if (text.includes('PASS '+pass+'\n') || text.includes('FAIL') || child.exitCode !== null) break;
      }
      const result = readLog();
      assert.ok(result.includes('PASS '+pass+'\n'),result);
    } finally { if (child.exitCode === null) child.kill(); await done; }
  }
  console.log(readLog().trim());
} finally {
  spawnSync('tmux',['-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','kill-server'],{env,stdio:'ignore'});
}
