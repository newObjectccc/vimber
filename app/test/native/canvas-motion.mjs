// VC_TEST_BINARY=src-tauri/target/debug/vim-canvas node test/native/canvas-motion.mjs <output>
// Exercise the macOS WebView and real layout writes without starting agents.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

const binary = resolve(process.env.VC_TEST_BINARY || 'src-tauri/target/debug/vim-canvas');
assert.ok(readFileSync(binary).includes('VIM_CANVAS_E2E'), 'Use a local e2e build');
const out = resolve(process.argv[2] || tmpdir());
mkdirSync(out, { recursive:true });
const home = realpathSync(mkdtempSync(out + '/vc-motion-'));
const project = home + '/atlas';
mkdirSync(project);
console.log(home);
const env = { HOME:home, PATH:process.env.PATH, USER:process.env.USER, SHELL:'/bin/zsh', LANG:'en_US.UTF-8',
  VIM_CANVAS_HOME:home, VIM_CANVAS_E2E:home+'/drive.js', VIM_CANVAS_SOCKET:'motion-'+randomUUID() };
const path = home + '/state.json';
const seed = board(project, 6);
seed.language = 'zh-CN'; // Exercise the localized motion picker search below.
seed.appearance = { fixed:'gruvbox-dark', system:false };
seed.cards.forEach((card,i) => Object.assign(card, {
  x:(i%3)*380, y:Math.floor(i/3)*244,
  title:['接口兼容性','登录页布局','索引性能','迁移清单','字体与对比度','同步进度'][i],
  agent:['codex','claude','droid','pi','codex','claude'][i],
  preview:['main · atlas', ['正在检查导出接口','等待确认修改','24 项索引测试通过','请求中断，请检查网络','核对浅色主题','整理同步记录'][i]],
}));
writeFileSync(path, JSON.stringify(seed));
writeFileSync(home+'/.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"\n');

async function drive(restart) {
  const $ = s => document.querySelector(s);
  const ok = (pass, msg) => { if (!pass) throw Error(msg); };
  const until = async (test, msg) => {
    const deadline = Date.now() + 6000;
    while (!test()) {
      if (Date.now() > deadline) throw Error('timeout ' + msg);
      await new Promise(r => setTimeout(r, 24));
    }
  };
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const key = (key, extra = {}) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
    {key,bubbles:true,cancelable:true,shiftKey:/^[A-Z]$/.test(key),...extra}));
  const cmd = async text => {
    key(':');
    ok(document.activeElement === $('#cmdi'),'command focus '+text);
    $('#cmdi').value = text;
    key('Enter');
    await until(()=>!window.__vc.rt.cmd, text);
  };
  const fits = (a,b) => ['x','y','width','height'].every(k => Math.abs(a.getBoundingClientRect()[k] - b.getBoundingClientRect()[k]) < 1);
  const settle = el => until(() => !el.getAnimations({subtree:true}).length,el.id || el.className);
  const errors = [];
  addEventListener('error',e => errors.push(e.message));
  addEventListener('unhandledrejection',e => errors.push(String(e.reason)));
  try {
    await until(()=>window.__vc?.ready && !document.hidden,'visible app');
    const {state,invoke,plugins,statuses,rt,persist} = window.__vc;
    ok(plugins.host.home.includes('/vc-motion-'),'isolated profile');
    const shot = name => invoke('e2e_snapshot',{path:plugins.host.home+'/'+name+'.png'});
    const panel = $('#motion-picker'), ring = $('#cursor'), track = $('.motion-track');
    const close = () => until(()=>!panel.open,'apply');
    const selected = () => $('#motion-picker [aria-checked=true]').dataset.style;
    const effects = el => el.getAnimations({subtree:true}).filter(a => a.effect.target.tagName === 'B');
    const automatic = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (restart) {
      ok(state.motionStyle === 'echo','disk preference');
      key('l');
      ok(automatic ? ring.dataset.effect === 'echo' && effects(ring).length === 2 : !effects(ring).length,'live style after restart');
      await settle(ring);
      ok(fits(ring,$('.card.cur')),'restart alignment');
      await log('PASS restart restores real movement and selection');
      return;
    }

    // Exercise a local draft, never launch the agent behind the test card.
    const zoom = () => key('Z', {code:'KeyZ'});
    const shrink = () => key(';', {code:'Semicolon',metaKey:true});
    const checkZoom = async enabled => {
      const card = $('.card.cur'), originalCamera = JSON.stringify(rt.cam);
      state.cards[0].planned = true;
      zoom();
      const paper = $('.card-editor .kb-paper'), layer = $('.zoom-flight');
      ok(paper?.contains(document.activeElement) && getComputedStyle(paper).transform === 'none','editor focus and final size');
      ok(!!layer === enabled, 'zoom respects motion setting');
      if (enabled) {
        ok(layer.getAttribute('aria-hidden') === 'true' && getComputedStyle(layer).pointerEvents === 'none','inert transition');
        const move = layer.getAnimations()[0];
        move.pause();
        move.currentTime = 0;
        ok(fits(layer,card),'zoom starts exactly on the card');
        move.currentTime = move.effect.getTiming().duration * .3;
        const mid = layer.getBoundingClientRect();
        ok(mid.width > card.getBoundingClientRect().width && mid.width < paper.getBoundingClientRect().width,'moving bounds');
        shrink();
        const back = $('.zoom-flight')?.getBoundingClientRect();
        ok(back && ['x','y','width','height'].every(k=>Math.abs(back[k]-mid[k]) < 1),'reverse without jumping');
        ok(rt.mode === 'normal' && !paper.isConnected,'immediate close');
        zoom();
        ok(document.querySelectorAll('.zoom-flight').length === 1,'one layer after reopening');
        await until(()=>!$('.zoom-flight'),'zoom completion');
        const editor = $('.card-editor .kb-paper');
        editor.querySelector('[data-k="template"]').click();
        $('.kb-chooser [data-cancel]').click();
        ok(editor.contains(document.activeElement),'template chooser returns focus');
        // A poll should update the restored editor, not zoom it a second time.
        window.dispatchEvent(new Event('resize'));
        ok(!$('.zoom-flight'),'no entrance replay after dismissing a chooser');
      }
      shrink();
      ok(!!$('.zoom-flight') === enabled,'return motion');
      await until(()=>!$('.zoom-flight'),'return completion');
      ok(rt.mode === 'normal' && card === $('.card.cur') && JSON.stringify(rt.cam) === originalCamera,'unchanged board');
      delete state.cards[0].planned;
    };
    await checkZoom(automatic);
    await log('PASS card zoom, immediate input, reversal and cleanup');

    // Keep fixture states stable across background polls of the empty tmux server.
    const states = ['working','waiting','done','error','idle','starting'];
    statuses.get = id => states[Number(id.slice(1))];
    window.dispatchEvent(new Event('resize'));
    ok(document.querySelectorAll('#world .status-chip').length === 5,'status marks');
    ok(getComputedStyle($('.waiting.card')).boxShadow !== 'none','unselected halo');
    ok(getComputedStyle($('.working.card'),'::after').animationName === (automatic ? 'status-breathe' : 'none'),'focused status motion');
    await shot('states');
    $('#settings-open').click();
    ok($('#vc-settings').open,'settings');
    $('#vc-settings [data-motion]').click();
    ok(panel.open && selected() === 'glide','default');
    key('2');
    ok(selected() === 'spring' && !state.motionStyle && state.cur === 's0','preview isolation');
    key('Escape');
    ok(!panel.open && !state.motionStyle,'cancel');
    await log('PASS status halos, settings entry, keyboard preview and cancel');
    for (const [i,id] of ['glide','spring','echo'].entries()) {
      await cmd('motion');
      ok(panel.open,'motion command');
      key(String(i+1));
      ok(selected() === id,'select '+id);
      if (automatic) {
        key(' ');
        ok(effects(track).length === 2,'replay '+id);
        await settle(track);
        ok([...track.querySelectorAll('.motion-sample')].some(el=>fits(el,track.firstElementChild)),'preview alignment '+id);
      }
      if (i === 1) await shot('picker');
      key('Enter');
      await close();
      key('Enter',{repeat:true});
      ok(state.motionStyle === id && rt.mode === 'normal','saved without leaking Enter '+id);
      key('l');
      ok(state.cur === 's1','synchronous select');
      if (automatic) ok(effects(ring).length === 2 && ring.dataset.effect === (i ? id : 'glide-x'),'live '+id);
      await settle(ring);
      ok(fits(ring,$('.card.cur')), 'aligned '+id);
      key('h');
      key('l'); key('h');
      await settle(ring);
      ok(state.cur === 's0' && fits(ring,$('.card.cur')),'reversal '+id);
      await log('PASS '+id+' preview, apply, reverse and settle');
    }
    const x = state.cards[0].x;
    key('H');
    ok(state.cards[0].x < x,'move card');
    await settle(ring);
    ok(fits(ring,$('.card.cur')),'moved card matches ring');
    key('L');
    await settle(ring);
    key('l');
    await cmd('set motion=off');
    key('h');
    ok(!ring.getAnimations({subtree:true}).length && fits(ring,$('.card.cur')),'off cancels effects');
    ok(getComputedStyle($('.working.card'),'::after').animationName === 'none','no breathing when off');
    await checkZoom(false);
    await log('PASS card zoom respects motion=off');
    await cmd('motion');
    ok(panel.open && !$('#motion-picker [role=status]').hidden && $('#motion-picker [data-replay]').disabled,'motion off explained');
    key('2'); key('Escape');
    await cmd('set motion=auto');
    await log('PASS move card in lockstep, motion off during flight and static preview');

    await cmd('settings 画布动效'); key('Enter');
    ok(panel.open,'search opens picker');
    $('#motion-picker [data-style=spring]').click();
    await persist();
    await log('BLOCK SAVE');
    await until(()=>rt.config.font_size === 16,'blocked layout path');
    $('#motion-picker [data-apply]').click();
    await until(()=>!$('#motion-picker [role=alert]').hidden,'error shown');
    ok(state.motionStyle === 'echo' && selected() === 'spring','restore current style and keep draft');
    await shot('save-failed');
    await log('RESTORE SAVE');
    await until(()=>rt.config.font_size === 15,'restored layout path');
    $('#motion-picker [data-apply]').click();
    await close();
    ok(state.motionStyle === 'spring','retry');
    await cmd('motion'); key('3'); key('Enter');
    await close();
    ok(await persist() && state.cur === 's0','final save');
    ok(!errors.length,errors.join(', '));
    await log('PASS save failure, rollback and retry');
  } catch (err) { await log('FAIL '+err.message+' '+err.stack); }
}

async function run(restart) {
  writeFileSync(env.VIM_CANVAS_E2E,'('+drive+')('+restart+')');
  const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
  const file = home + '/e2e.log';
  let blocked = false;
  try {
    for (let i=0; i<480; i++) {
      await delay(80);
      const log = existsSync(file) ? readFileSync(file,'utf8') : '';
      if (log.includes('FAIL') || child.exitCode !== null) throw Error(log || 'app exited');
      if (!restart && !blocked && log.includes('BLOCK SAVE') && !log.includes('RESTORE SAVE')) {
        assert.equal(JSON.parse(readFileSync(path)).motionStyle,'echo');
        renameSync(path,home+'/before.json');
        mkdirSync(path);
        blocked = true;
        writeFileSync(home+'/appearance.conf','font_size 16\n');
      }
      if (blocked && log.includes('RESTORE SAVE')) {
        rmdirSync(path);
        renameSync(home+'/before.json',path);
        blocked = false;
        writeFileSync(home+'/appearance.conf','font_size 15\n');
      }
      if (log.includes(restart ? 'PASS restart' : 'PASS save failure')) {
        assert.equal(JSON.parse(readFileSync(path)).motionStyle,'echo');
        if (restart) console.log(log.trim());
        return;
      }
    }
    throw Error('macOS motion test timed out');
  } finally {
    if (child.exitCode === null) {
      const done = new Promise(r => child.once('exit',r));
      child.kill();
      await done;
    }
  }
}
await run(false);
writeFileSync(home+'/appearance.conf','# only defaults\n');
await run(true);
