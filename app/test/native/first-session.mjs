// A real webview, a clean login shell and a local stand-in for Pi. Run in an
// isolated Linux desktop or with a copy of the Mac app's Helpers and Frameworks.
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, realpathSync, existsSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const binary = resolve(process.env.VC_TEST_BINARY);
assert.ok(readFileSync(binary).includes('VIM_CANVAS_E2E'), 'requires an e2e binary');
const contents = dirname(dirname(binary));
const linux = process.platform === 'linux';
const external = !linux && process.env.VC_TEST_TMUX;
const tmux = linux ? '/usr/bin/tmux' : external ? realpathSync(external) : join(contents,'Helpers/tmux');
assert.ok((linux || binary.endsWith('/Contents/MacOS/Vimber')) && existsSync(tmux),'missing test tmux');
const out = resolve(process.argv[2]);
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(join(out,'vc-first-')));
console.log(home);
const env = {HOME:home, USER:process.env.USER, SHELL:'/bin/zsh', LANG:'en_US.UTF-8',
  PATH:'/usr/bin:/bin:/usr/sbin:/sbin', TERM:'xterm-256color', VIM_CANVAS_HOME:home,
  VIM_CANVAS_SOCKET:'first-'+randomUUID(), VIM_CANVAS_E2E:join(home,'test.js')};
if (linux) {
  assert.equal(process.env.VC_ISOLATED_DISPLAY, '1', 'use a disposable Linux display and D-Bus session');
  Object.assign(env,{SHELL:'/bin/bash', LANG:'C.UTF-8'});
  for (const k of ['DISPLAY','XAUTHORITY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS','GDK_BACKEND',
    'LIBGL_ALWAYS_SOFTWARE','WEBKIT_DISABLE_DMABUF_RENDERER']) {
    if (process.env[k]) env[k] = process.env[k];
  }
}
const write = (name,data,mode) => writeFileSync(join(home,name),data,{mode});
const log = () => existsSync(join(home,'e2e.log')) ? readFileSync(join(home,'e2e.log'),'utf8') : '';
const run = (...args) => execFileSync(tmux,['-L',env.VIM_CANVAS_SOCKET,...args],{env,encoding:'utf8'}).trim();
mkdirSync(join(home,'tools'));
if (external) symlinkSync(tmux,join(home,'tools/tmux'));
mkdirSync(join(home,'My Project'));
write(linux ? '.bash_profile' : '.zlogin','export PATH="$HOME/tools:/usr/bin:/bin:/usr/sbin:/sbin"\n');
// The system-wide Devin.app is discoverable even with a clean HOME and PATH.
write('agents.json', JSON.stringify([{id:'devin', command:[join(home,'missing/devin')], resume:[]}]));

async function drive(pass, linux) {
  const $ = s => document.querySelector(s);
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
  const ok = (value,message) => { if (!value) throw Error(message); };
  const until = async (f,name) => {
    for (let i=0; i<200; i++) { if (f()) return; await wait(50); }
    throw Error('timeout '+name+' · '+$('#cmdp').innerText+' · '+(window.__vc?.rt.msg || ''));
  };
  const key = (key,args={}) => (document.activeElement || document.body).dispatchEvent(
    new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...args}));
  const tab = name => {
    const target = $('[data-start="'+name+'"]');
    for (let i=0; i<9 && document.activeElement !== target; i++) key('Tab');
    ok(target && document.activeElement === target,'cannot reach '+name+' from keyboard');
  };
  try {
    await until(() => window.__vc?.ready,'boot');
    const {invoke, plugins, state, rt, term, persist} = window.__vc;
    const home = plugins.host.home;
    ok(home.includes('/vc-first-'),'test profile required');
    const snap = async id => { await wait(180); await invoke('e2e_snapshot',{path:home+'/'+id+'.png'}); };
    if (pass === 'first') {
      const setup = () => $('.welcome')?.innerText || '';
      ok(setup().includes('No agent CLI found') && !setup().includes('tmux missing'),'unexpected tools '+setup());
      const primary = getComputedStyle($('[data-start="folder"]'));
      ok(primary.backgroundColor !== 'rgba(0, 0, 0, 0)' && primary.color !== primary.backgroundColor,'missing primary action');
      await snap('welcome');
      if (linux) {
        ok(!setup().includes('Mac') && $('#ss-search kbd').textContent === 'Ctrl+Alt+K', 'Linux setup or shortcuts');
        const text = 'Vimber · 中文\nclipboard';
        await invoke('clipboard_write',{text});
        ok(await invoke('clipboard_read')===text,'clipboard roundtrip');
        await log('PASS GTK clipboard');
        await log('OPEN PICKER');
        ok(await invoke('choose_project')===null,'cancelled picker returned a path');
        await log('PASS GTK folder picker');
      }
      tab('language'); key('Enter');
      await until(()=>setup().includes('打开第一个项目'),'language');
      tab('copy');
      await snap('setup');
      key(' '); key('P');
      await until(()=>plugins.panel === 'manager' && $('[data-op="package-install"]'),'Space P');
      key('Escape');
      await until(()=>!plugins.visible,'return to canvas');
      tab('path'); key('Enter');
      await until(()=>rt.cmd === ':','path entry');
      const input = $('#cmdi');
      ok(input.value==='add ~/','missing path prefix');
      input.value='add ~/My Project';
      input.dispatchEvent(new Event('input',{bubbles:true}));
      key('Enter');
      await until(()=>state.ws === home+'/My Project','add folder');
      await snap('missing');
      await log('NEED CLI');
      await wait(500);
      tab('scan'); key('Enter');
      await until(()=>$('[data-start="session"]'),'rescan');
      ok(!$('.welcome .missing') && !$('[data-start="copy"]'),'still missing');
      await snap('ready');
      key('o');
      await until(()=>rt.mode==='picker' && $('[data-cli="pi"]'),'agent picker');
      key('Enter');
    } else {
      ok(state.cards.length===1 && state.language==='zh-CN','lost saved session');
      key('i');
    }
    await until(()=>rt.mode==='session' && term.client && state.cards.length===1,'attached');
    ok(state.cards[0].agent==='pi','unexpected agent');
    const visible = text => {
      const screen = term.term.buffer.active;
      for (let i = 0; i < screen.length; i++)
        if (screen.getLine(i)?.translateToString(true).includes(text)) return true;
      return false;
    };
    await until(()=>visible('Welcome to your project'),'terminal output');
    await persist();
    await snap(pass);
    if (linux && pass === 'first') {
      await invoke('clipboard_write',{text:'vimber-paste-probe'});
      await log('PASTE AND BACK');
      await until(()=>rt.mode==='normal','Ctrl+Alt+;');
      await log('OPEN FINDER');
      await until(()=>document.activeElement === $('#sf-query'),'Ctrl+Alt+K');
      await snap('finder');
      await log('PASS native shortcuts');
    }
    await log('PASS '+pass);
  } catch (e) { await log('FAIL '+String(e)+' '+e.stack); }
}

try {
  let pid;
  for (const pass of ['first','resume']) {
    write('test.js','('+drive.toString()+')('+JSON.stringify(pass)+','+linux+')');
    const child = spawn(binary,[],{cwd:home,env,stdio:linux?'inherit':'ignore'});
    const done = new Promise(resolve=>child.once('exit',resolve));
    try {
      let picker = false;
      let pasted = false, finder = false;
      const press = chord => execFileSync('xdotool',['key','--clearmodifiers',chord],{env, timeout:3000});
      // Cold-start WebKitGTK and software rendering on emulated Linux can
      // exceed the Mac timeout before the second process even attaches.
      for (let i=0;i<(linux ? 2000 : 600);i++) {
        await wait(60);
        const status = log();
        if (linux && pass === 'first' && !pasted && status.includes('PASTE AND BACK')) {
          press('ctrl+shift+v');
          let output = '';
          for (let n=0; n<60 && !output.includes('vimber-paste-probe'); n++) {
            await wait(60);
            output = run('capture-pane','-p','-S','-');
          }
          assert.equal(output.split('vimber-paste-probe').length,2,'expected one paste: '+output);
          press('ctrl+alt+semicolon');
          pasted = true;
        }
        if (linux && pass === 'first' && !finder && status.includes('OPEN FINDER')) {
          press('ctrl+alt+k');
          finder = true;
        }
        if (linux && !picker && status.includes('OPEN PICKER')) {
          const id = spawnSync('xdotool',['search','--onlyvisible','--name','Choose project folder'],{env,encoding:'utf8'}).stdout?.trim();
          if (id) {
            execFileSync('xdotool',['windowfocus','--sync',id,'key','Escape'],{env, timeout:3000});
            picker = true;
          }
        }
        if (status.includes('NEED CLI') && !existsSync(join(home,'tools/pi')))
          write('tools/pi','#!/bin/sh\nprintf "Welcome to your project\\n"\nexec /bin/cat\n',0o755);
        if (status.includes('PASS '+pass) || status.includes('FAIL') || child.exitCode!==null) break;
      }
      assert.ok(log().includes('PASS '+pass),log());
      const current = run('list-panes','-a','-F','#{pane_pid} #{pane_current_path}');
      assert.ok(current.endsWith(' '+home+'/My Project') && !current.includes('\n'),current);
      if (pid) assert.equal(current,pid,'did not reattach to the same process');
      pid=current;
      let output = '';
      for (let i=0; i<100 && !output.includes('Welcome to your project'); i++) {
        await wait(50);
        output = run('capture-pane','-p','-S','-');
      }
      assert.match(output,/Welcome to your project/);
    } finally {
      if (child.exitCode===null) child.kill();
      await done;
    }
  }
  console.log(log().trim(),'\nPASS reattached to the same tmux pane',pid);
} finally {
  spawnSync(tmux,['-L',env.VIM_CANVAS_SOCKET,'kill-server'],{env,stdio:'ignore'});
}
