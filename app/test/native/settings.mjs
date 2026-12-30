// Real WKWebView, tmux and Neovim. Uses synthetic cards and a private profile.
// VC_TEST_BINARY=src-tauri/target/release/vim-canvas node test/native/settings.mjs <output>
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const binary = resolve(process.env.VC_TEST_BINARY || 'src-tauri/target/debug/vim-canvas');
const out = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(out + '/vc-settings-'));
const socket = 'settings-' + randomUUID();
const env = { PATH:process.env.PATH, HOME:home, SHELL:'/bin/zsh', USER:process.env.USER, LANG:'en_US.UTF-8', TERM:'xterm-256color',
  VIM_CANVAS_HOME:home, VIM_CANVAS_SOCKET:socket, VIM_CANVAS_E2E:home + '/test.js' };
const read = file => existsSync(home + '/' + file) ? readFileSync(home + '/' + file,'utf8') : '';
const write = (file,body) => writeFileSync(home + '/' + file,body);
const legacy = '# retained verbatim\ninclude colors.conf\nbackground_opacity 0.82\n';
const ws = {path:home + '/atlas', name:'订单服务', color:'#78dce8'};
const cards = ['下单接口','退款验收','数据库迁移','上线检查'].map((title,i) => ({
  id:'k' + i, ws:ws.path, title, named:true, agent:['codex','claude','droid','pi'][i], planned:true,
  x:Math.floor(i / 2) * 400, y:i % 2 * 265, draft:'测试草稿 ' + (i + 1),
}));
console.log(home);
mkdirSync(ws.path);
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
write('config',legacy);
write('colors.conf','color4 #abc123\n');
write('state.json',JSON.stringify({language:'zh-CN',workspaces:[ws],ws:ws.path,cur:'k0',cards}));

async function drive(phase) {
  const $ = selector => document.querySelector(selector);
  const wait = ms => new Promise(done => setTimeout(done,ms));
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (condition,label) => { if (!condition) throw Error(label); };
  const until = async (condition,label) => {
    for (let i = 0; i < 200; i++) { if (await condition()) return; await wait(60); }
    throw Error('timeout ' + label);
  };
  const errors = [];
  addEventListener('error', e => errors.push(e.message));
  addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  try {
    await until(() => window.__vc?.ready,'initializing');
    const api = window.__vc, {rt,term,invoke,plugins,bindings} = api;
    // WKWebView freezes requestAnimationFrame with a sleeping display. Keep
    // the isolated test's renderer on a clock, as in consensus.e2e.js.
    if (document.hidden) {
      window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()),16);
      window.cancelAnimationFrame = id => clearTimeout(id);
      await log('Hidden WebView: using timers for screenshot frames');
    }
    ok(plugins.host.home.includes('/vc-settings-'),'isolated profile');
    // xterm reports a frame even when nothing of it is visible, so look at the pixels.
    const painted = () => {
      const renderer = term.term._core._renderService._renderer.value, gl = renderer._gl;
      if (!gl) return !!document.querySelector('#term .xterm-rows')?.textContent.trim();
      renderer.renderRows(0,term.term.rows - 1);
      const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,data);
      return data.filter((value,i) => i % 4 === 3 && value > 200).length > 500;
    };
    const snap = async name => {
      if (name === 'appearance' || name === 'keymaps') {
        const start = performance.now();
        const text = name === 'appearance' ? 'background_opacity' : 'mapleader';
        await until(() => term.text().includes(text) && painted(),name + ' painted');
        await log('PASS rendered ' + name + ' visible after buffer + ' + Math.round(performance.now()-start) + ' ms · ' + document.visibilityState);
      }
      await wait(230);
      await invoke('e2e_snapshot',{path:plugins.host.home + '/' + name + '.png'});
    };
    const key = (key,options={}) => {
      const code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key :
        ({' ':'Space',',':'Comma',';':'Semicolon','/':'Slash'})[key] || key;
      return (document.activeElement || document.body).dispatchEvent(
        new KeyboardEvent('keydown',{key,code,bubbles:true,cancelable:true,...options}));
    };
    const cmd = str => {
      key(':');
      ok(rt.cmd === ':','command input for ' + str);
      const input = $('#cmdi');
      input.value = str;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      key('Enter');
      return until(() => !rt.cmd,'completed command ' + str);
    };
    const meta = k => key(k,{metaKey:true});
    const opened = (name,contains) => until(() => term.target === 'vc-config-' + name + (name === 'nvim' ? '' : '-nvim') && term.client !== null &&
      term.text().includes(contains),'Neovim ' + name + ' ' + contains);
    const normal = () => until(() => rt.mode === 'normal','canvas');
    const send = async line => { term.send('\x1b:' + line + '\r'); await wait(200); };
    const alpha = () => Number($('#win').style.getPropertyValue('--window-opacity'));
    const width = () => $('#sidebar').offsetWidth;
    const actual = Math.min(320, innerWidth - 600);
    const aligned = n => width() === n && $('#canvas').offsetLeft === n && $('#session-strip').offsetLeft === n;
    const dialog = $('#vc-settings'), query = dialog.querySelector('input');
    const search = value => { query.value = value; query.dispatchEvent(new Event('input',{bubbles:true})); };
    const selected = () => $('#setting-list [aria-selected="true"]');
    const labels = () => $('#hints').innerText;
    const onGpu = () => !!term.term?._core._renderService._renderer.value?._gl;
    const standardRows = () => $('#term .xterm-rows');
    const menu = async () => (await invoke('e2e_plugin_menu',{select:null})).items.map(i => i.name).join(' ');
    ok(!bindings.errors.length,bindings.errors.join(' '));
    ok(rt.config.color4 === '#abc123','included legacy theme');
    if (phase === 1) {
      ok(alpha() === .82,'old config still in effect');
      for (let i=1; i<=99; i++) {
        const value = (i/100).toFixed(2);
        await cmd('set opacity=' + value);
        ok(alpha() === i/100,'window opacity ' + value);
      }
      await log('PASS all 99 opacity values from 0.01 through 0.99 on the desktop window');
      await cmd('set transparent=0.99'); ok(alpha() === .99,'transparent alias');
      await cmd('set opacity=0.65'); ok(alpha() === .65,'temporary override');
      await cmd('set opacity?'); ok(rt.msg.includes('0.65'),'query');
      await cmd('set opacity=1.2'); ok(alpha() === .65 && rt.msg.includes('0 到 1'),'bad trial rejected');
      await cmd('set opacity&'); ok(alpha() === .82,'restore config');
      ok(aligned(250),'default sidebar width');
      await cmd('set sidebar_width=320'); ok(aligned(actual),'trial width and adjoining surfaces');
      await cmd('set sidebar_width?'); ok(rt.msg.includes('sidebar_width=320'),'query width');
      await cmd('set sidebar_width=481'); ok(aligned(actual) && rt.msg.includes('480'),'reject invalid width');
      await cmd('set sidebar_width&'); ok(aligned(250),'clear temporary width');
      await cmd('set'); ok($('#pop').querySelectorAll('tr').length === 37 && $('#pop').innerText.includes('sidebar_width') && $('#pop').innerText.includes('gpu_acceleration') && $('#pop').innerText.includes('language') && $('#pop').innerText.includes('默认值') && $('#pop').innerText.includes('colorscheme') &&
        $('#pop').innerText.includes('canvas.motion'),'29 appearance entries + 5 theme preferences + language and motion style');
      key('Escape');
      await log('PASS legacy include, temporary opacity, bounds, query, restore and :set defaults');
      key(' '); key(',');
      await opened('appearance','background_opacity');
      ok($('#tabs').innerText.includes('keymaps.conf') && $('#tabs').innerText.includes('appearance.conf'),'file tabs');
      await snap('appearance');
      await send('%s/^# background_opacity 0\\.5/background_opacity 0.65/');
      await send('%s/^# background_blur auto/background_blur 8/');
      await send('%s/^# sidebar_width 250/sidebar_width 320/');
      meta('2');
      await opened('keys','mapleader');
      await snap('keymaps');
      ok(rt.config.background_opacity === .82 && aligned(250),'unsaved appearance not applied');
      meta('1');
      await opened('appearance','background_opacity');
      await send('w');
      await until(() => alpha() === .65 && rt.config.background_blur === 8 && aligned(actual),'appearance reload');
      meta('3'); await opened('nvim','retained verbatim');
      await send('q'); await normal();
      await log('PASS Space , and all three real editors, unsaved buffer survives switching, :w applies opacity and blur');
      key(' '); key(',');
      await opened('appearance','gpu_acceleration');
      ok(onGpu() && !standardRows(),'GPU rendering by default');
      const open = {term:term.term,client:term.client};
      await send('%s/^# gpu_acceleration on/gpu_acceleration off/'); await send('w');
      await until(() => !onGpu() && standardRows()?.textContent.includes('gpu_acceleration off'),'saved off switches the open terminal');
      await snap('gpu-off');
      await send('%s/^gpu_acceleration off/gpu_acceleration on/'); await send('w');
      await until(() => onGpu() && !standardRows() && term.text().includes('gpu_acceleration on'),'saved on switches it back');
      await snap('gpu-on');
      ok(term.term === open.term && term.client === open.client,'same terminal and session');
      await send('%s/^gpu_acceleration on/# gpu_acceleration on/'); await send('wq'); await normal();
      await until(() => !('gpu_acceleration' in rt.config),'default restored');
      await cmd('set gpu=off');
      key(' '); key(','); await opened('appearance','gpu_acceleration');
      ok(!onGpu() && standardRows(),'temporary off');
      await send('q'); await normal();
      await cmd('set gpu=auto'); ok(rt.msg.includes('on') && rt.overrides.gpu_acceleration === 'off','reject invalid renderer');
      await cmd('set gpu&'); await cmd('set gpu?'); ok(rt.msg === 'gpu_acceleration=on','back to the default');
      await log('PASS GPU rendering by default, live switching in one session, temporary off and reset');
      meta(',');
      ok(dialog.open && document.activeElement === query,'search settings');
      search('菜单栏宽度');
      ok(selected()?.innerText.includes('侧栏宽度') && selected().innerText.includes('320') &&
        selected().innerText.includes('250') && dialog.innerText.includes('sidebar_width 320'),'sidebar width search');
      await snap('sidebar-width');
      search('显卡');
      ok(selected()?.innerText.includes('显卡加速') && selected().innerText.includes('on') &&
        dialog.innerText.includes('gpu_acceleration on'),'GPU search');
      await snap('gpu-setting');
      search('透明度');
      ok(selected().innerText.includes('0.65') && selected().innerText.includes('0.5') &&
        dialog.innerText.includes('background_opacity 0.65'),'active and default are separate');
      await snap('opacity');
      search('跟随系统'); ok(selected().innerText.includes('关闭'),'theme defaults');
      key('Enter'); ok($('#theme-picker').open,'route to theme picker');
      key('Escape'); meta(',');
      search(''); key('Tab');
      await snap('binding-list');
      search('j');
      ok(selected().innerText.includes('canvas.down'),'exact binding before body matches');
      search('J'); ok(selected().innerText.includes('canvas.moveDown'),'case sensitive keys');
      search('canvas.draft');
      ok(selected().innerText.includes('cc') && dialog.innerText.includes('map canvas.draft cc'),'keyboard search by action');
      key('Escape');
      ok(!dialog.open,'close search');
      await cmd('keys canvas.draft');
      ok(dialog.open && selected().innerText.includes('cc'),':keys search');
      key('Enter'); await opened('keys','canvas.draft');
      ok(!rt.msg.includes('保留当前编辑位置'),'already open editor jumps to the matching action');
      await send("echo 'MATCH-' . line('.')");
      const line = bindings.positions.get('canvas.draft');
      ok(term.text().includes('MATCH-' + line),'correct target line in live editor');
      term.send('A in-progress'); await wait(240);
      meta(','); search('canvas.arrange'); key('Enter');
      await opened('keys','in-progress');
      await until(() => rt.msg.includes('保留当前编辑位置') && term.text().includes('INSERT'),'insert mode and unsaved text protected');
      await send('undo');
      await log('PASS live Neovim jumps to the selected line only in Normal mode');
      await send('%s/^# mapleader <Space>/mapleader ,/');
      await send('%s/^# map canvas\\.down *j /map canvas.down <Down> /');
      await send('%s/^# map canvas\\.draft *cc /map canvas.draft <Leader>j /');
      await send("call append(line('$'), ['map app.find <D-f>','map side.menu ;','map theme.down v','map menu.theme <Leader>B','map canvas.zoom <Leader>z','map app.back <D-b>'])");
      await send("call append(line('$'), 'map help.search f')");
      await send('w');
      await until(() => api.keymap.leader === ',','keymap reload');
      await send('q'); await normal();
      ok([...document.querySelectorAll('#directions .rel:not([hidden])')].some(el => el.textContent === '↓'),'mapped card directions');
      ok($('#ss-search kbd').innerText.toLowerCase() === '⌘f','header hint');
      ok(labels().includes('↓') && labels().includes(',j'),'tips reflect new bindings');
      key('?');
      ok($('.help-bar kbd').textContent === 'f' && labels().includes('f'),'mapped help search hint');
      key('/'); ok(!rt.help.searching,'old search key released');
      key('f');
      const helpQuery = $('#help-query');
      ok(document.activeElement === helpQuery && key('f'),'search owns printable keys');
      helpQuery.value = ',j';
      helpQuery.dispatchEvent(new Event('input',{bubbles:true}));
      ok($('#help-results [data-hit] mark')?.textContent === ',j' && $('#help-results').innerText.includes('草稿'),'search live keymap');
      await snap('help-keymap');
      key('Escape'); key('q');
      ok(!rt.help && rt.mode === 'normal','close mapped help');
      await log('PASS help searches current bindings and reflects its own remapped shortcut');
      key(','); key('B'); ok($('#theme-picker').open,'mapped theme entry');
      const choice = () => $('#th-list [aria-selected=true]')?.dataset.id;
      const original = choice();
      key('j'); ok(choice() === original,'stock theme binding released');
      key('v'); ok(choice() !== original && $('#theme-picker footer').innerText.includes('v'),'theme preview by binding and label');
      key('/'); ok(document.activeElement.id === 'th-query' && key('v'),'theme search receives plain text');
      key('Escape'); ok(!$('#theme-picker').open,'closed preview');
      await log('PASS searchable theme defaults, remapped live preview and independent text input');
      ok($('.card-expand').textContent.includes(',z'),'mapped zoom button');
      key('Z',{shiftKey:true}); ok(rt.mode === 'normal','old zoom binding released');
      key(','); key('z'); await until(() => $('#kb-layer.card-editor #kb-editor'),'new zoom opens the card editor');
      ok(!key('z',{repeat:true}) && $('#kb-layer [data-k=back]').innerText.includes('⌘b'),'held key suppressed and close label remapped');
      meta('b'); await normal();
      await log('PASS remapped card expansion, held opener blocked and custom return shortcut');
      key('j'); ok(api.state.cur === 'k0','old movement removed');
      key('ArrowDown'); ok(api.state.cur === 'k1','new movement');
      key('k'); ok(api.state.cur === 'k0','up');
      key(','); await until(() => rt.guide?.title === ',','new leader guide');
      ok($('#pop').innerText.includes('编辑草稿'),'remapped prefix suggestion');
      await snap('leader');
      key('j'); await until(() => $('#kb-editor'),'new draft mapping');
      key('Escape'); key('Escape'); await normal();
      meta('f'); ok($('#session-finder').open,'new search key');
      key('Escape'); meta('k'); ok(!$('#session-finder').open,'old search key released');
      key('h',{ctrlKey:true}); key(';'); ok($('#side-menu').open,'sidebar remap');
      key('Escape'); key('Escape');
      await until(async () => (await menu()).includes(',P'),'AppKit menu hint');
      await log('PASS live keymap, leader, movement, draft, search, sidebar and native menu bindings');
      await cmd('settings canvas.down');
      await snap('changed');
      key('Enter'); await opened('keys','canvas.down');
      await send("call append(line('$'), 'map canvas.up <Down>')");
      await send('w');
      await until(() => bindings.errors.length,'conflict reported');
      ok(api.keymap.leader === ',' && api.keymap.label('canvas.up') === 'k','last working map retained');
      meta(',');
      ok(dialog.innerText.includes('重复') && dialog.innerText.includes('行'),'actionable error');
      await snap('conflict');
      key('Escape');
      await send('$delete'); await send('wq'); await normal();
      await until(() => !bindings.errors.length,'conflict cleared');
      await log('PASS invalid binding rejected atomically, line and conflict shown, corrected with :wq');
    } else {
      ok(alpha() === .65 && rt.config.background_blur === 8 && aligned(actual),'appearance persisted');
      ok(api.keymap.label('canvas.down') === '↓' && api.keymap.leader === ',','bindings persisted');
      key(','); key(','); await opened('appearance','background_opacity');
      await send("g/^background_/s/^/# /");
      // Simulate a generated template from before these settings existed.
      await send('g/^sidebar_width /d'); await send('g/^# gpu_acceleration /d'); await send('wq'); await normal();
      await until(() => alpha() === .82 && !('background_blur' in rt.config) && aligned(250),'restored legacy appearance');
      meta(','); search('sidebar_width'); key('Enter');
      await opened('appearance','# sidebar_width 250');
      await until(() => rt.view.row > 1 && aligned(250),'located inactive example in previous template');
      await send('q'); await normal();
      meta(','); search('gpu_acceleration'); key('Enter');
      await opened('appearance','# gpu_acceleration on');
      await send("echo 'GPU-' . line('.')");
      ok(term.text().includes('GPU-' + rt.view.row),'cursor on the GPU example');
      await send('q'); await normal();
      await log('PASS sidebar width preview, invalid input, reset, hot reload, search, restart and older template');
      await cmd('keymaps'); await opened('keys','mapleader');
      await send("call append(line('$'), ['map app.settings none','map menu.config none'])");
      await send('wq'); await normal();
      await until(() => api.keymap.byId.get('menu.config').keys.length === 0,'disable entry bindings');
      meta(','); key(','); key(',');
      ok(!dialog.open && rt.mode === 'normal','old config keys released');
      $('#settings-open').click(); ok(dialog.open,'button available without keyboard shortcut');
      search('menu.config'); key('Enter'); await opened('keys','map menu.config none');
      await send("g/^map/s/^/# /");
      // Model an old keymap which didn't know a recently installed agent.
      await send('g/^# map agent\\.codex /d'); await send('w');
      await until(() => !bindings.positions.has('agent.codex') && api.keymap.leader === ' ','older keymap');
      term.send('A pending-change'); await wait(240);
      meta(','); search('agent.codex'); key('Enter');
      await opened('keys','pending-change');
      await until(() => rt.msg.includes('保留已有内容'),'missing shortcut in live file');
      await until(() => term.text().includes('INSERT') && !bindings.positions.has('agent.codex'),'preserved live edit');
      await send('q!'); await normal();
      await log('PASS disabled both entry bindings and recovered with the settings button');
      await until(() => api.keymap.leader === ' ' && api.keymap.label('canvas.down') === 'j','restored defaults');
      await cmd('keys agent.codex'); key('Enter'); await opened('keys','map agent.codex');
      await until(() => bindings.positions.has('agent.codex'),'added shortcut');
      await send("echo 'ADDED-' . line('.')");
      ok(term.text().includes('ADDED-' + bindings.positions.get('agent.codex')),'cursor on new agent');
      await send('q'); await normal();
      await log('PASS discovered agent kept open buffer intact then appended a comment and jumped to its line');
      key('?'); ok(rt.help,'default help'); key('Escape');
      key(' '); key('，',{code:'Comma'}); await opened('appearance','background_opacity');
      await send('q'); await normal();
      await log('PASS full-width comma also opens appearance outside text fields');
      await log('PASS restart, remapped config entry and restored factory/legacy settings');
    }
    ok(errors.length === 0,errors.join(' / '));
    await log('DONE ' + phase);
  } catch (err) {
    await log('FAIL ' + err + ' ' + JSON.stringify([err.stack,errors,window.__vc?.rt?.msg,window.__vc?.term.text().slice(-500),document.body.innerText.slice(-500)]));
  }
}

for (const phase of [1,2]) {
  write('test.js', '(' + drive.toString() + ')(' + phase + ')');
  const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
  try {
    for (let i=0; i<960; i++) {
      await delay(90);
      if (/^FAIL/m.test(read('e2e.log')) || read('e2e.log').includes('DONE ' + phase) || child.exitCode !== null) break;
    }
    const log = read('e2e.log');
    console.log(log.trim());
    assert.ok(log.includes('DONE ' + phase),'unfinished phase ' + phase);
    if (phase === 2) {
      assert.equal((read('keymaps.conf').match(/^# map agent\.codex /gm) || []).length,1);
      assert.ok(!read('keymaps.conf').includes('pending-change'));
      assert.equal((read('appearance.conf').match(/^# sidebar_width 250 /gm) || []).length,1);
      assert.equal((read('appearance.conf').match(/^# gpu_acceleration on /gm) || []).length,1);
    }
    assert.equal(read('config'),legacy);
    assert.equal(read('colors.conf'),'color4 #abc123\n');
  } finally {
    if (child.exitCode === null) child.kill();
    try { execFileSync('tmux',['-L',socket,'kill-server'],{env,stdio:'ignore'}); } catch {}
    await delay(300);
  }
}
