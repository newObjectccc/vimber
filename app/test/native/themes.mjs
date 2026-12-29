// macOS WKWebView + tmux + Neovim. Separate HOME, socket and plugin fixtures.
// VC_THEME_RUNTIME optionally points at a local lazy/ directory containing
// the four upstream themes. No downloads, user init files or real agents.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';
import catalog from '../../src/themes/palettes.json' with { type: 'json' };

const binary = resolve(process.env.VC_TEST_BINARY || 'src-tauri/target/release/vim-canvas');
const out = resolve(process.argv[2] || tmpdir());
mkdirSync(out, { recursive:true });
const home = realpathSync(mkdtempSync(out + '/vc-themes-'));
console.log(home);
const project = home + '/checkout';
const runtime = process.env.VC_THEME_RUNTIME;
const env = { HOME:home, PATH:process.env.PATH, USER:process.env.USER, SHELL:'/bin/zsh', LANG:'en_US.UTF-8',
  VIM_CANVAS_HOME:home, VIM_CANVAS_E2E:home+'/drive.js', VIM_CANVAS_SOCKET:'theme-'+randomUUID() };
const write = (name,text) => writeFileSync(home+'/'+name,text);
const read = name => existsSync(home+'/'+name) ? readFileSync(home+'/'+name,'utf8') : '';
for (const dir of [project, home+'/themes', home+'/.config/nvim/colors']) mkdirSync(dir, { recursive:true });
mkdirSync(home+'/plugins');
write('plugins/brief.json',JSON.stringify({extends:'work-station@0.1',id:'brief',command:'brief',
  version:'1.0',view:{title:'每日简报'},keys:{open:'<Space>y'}}));
const seed = board(project, 4);
seed.workspaces[0].name = 'checkout';
seed.cards.forEach((card,i) => Object.assign(card, { agent:['codex','claude','pi','codex'][i],
  title:['核对退款入口','复审退款修复','整理对账记录','检查重复回调'][i], x:(i%2)*384, y:Math.floor(i/2)*246,
  preview:['\x1b[34mcheckout\x1b[0m · PAY-248', '\x1b[32m✓\x1b[0m  已跑完 12 项测试'] }));
write('state.json', JSON.stringify({...seed,language:'zh-CN'}));
write('config','include my-kitty.conf\n');
write('my-kitty.conf','background #171622\nforeground #f1eff9\ncolor6 #c3a0ed\nfont_size 14\nbackground_opacity 0.91\nbackground_blur 0\n');
write('themes/Ocean.conf','background #182838\nforeground #fafafe\ncolor6 #88bbbb\nfont_size 52\nbackground_opacity 0\n');
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
const paths = runtime ? ['tokyonight.nvim','catppuccin','gruvbox.nvim','everforest'].map(p => resolve(runtime,p)) : [];
const lazy = runtime && existsSync(resolve(runtime,'lazy.nvim')) ? resolve(runtime,'lazy.nvim') : null;
console.log('theme loading:', lazy ? 'lazy.nvim (offline)' : runtime ? 'runtimepath' : 'isolated fixture');
write('local-plugins.json', JSON.stringify({paths,lazy}));
write('.config/nvim/init.lua',`
vim.o.termguicolors = true
vim.o.background = 'dark'
vim.cmd('colorscheme habamax')
local plugins = vim.json.decode(vim.fn.readfile(vim.env.HOME..'/local-plugins.json')[1])
if type(plugins.lazy) == 'string' then
  vim.opt.rtp:prepend(plugins.lazy)
  local specs = {}
  for _, path in ipairs(plugins.paths) do table.insert(specs,{ dir = path, lazy = true }) end
  require('lazy').setup(specs,{
    install={ missing=false }, checker={ enabled=false }, change_detection={ enabled=false },
    pkg={ enabled=false }, rocks={ enabled=false }, local_spec=false, defaults={ lazy=true }
  })
else
  for _, path in ipairs(plugins.paths) do vim.opt.rtp:prepend(path) end
end
vim.api.nvim_create_autocmd('VimEnter',{once=true,callback=function()
  local hl=vim.api.nvim_get_hl(0,{name='Normal',link=false})
  local result={name=vim.g.colors_name, mode=vim.o.background, bg=string.format('#%06x',hl.bg or 0), file=vim.fn.expand('%:t')}
  local log = vim.env.HOME..'/editors.log'
  local probe = vim.fn.filereadable(log) == 1
  vim.fn.writefile({vim.json.encode(result)},log,'a')
  if probe then vim.schedule(function() vim.cmd('qa!') end) end
end})
`);
if (!runtime) write('.config/nvim/colors/tokyonight-moon.lua',
  "vim.g.colors_name='tokyonight-moon'; vim.api.nvim_set_hl(0,'Normal',{fg='#c8d3f5',bg='#222436'})\n");

async function drive(phase, checks) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const $ = s => document.querySelector(s);
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (value,msg) => { if (!value) throw Error(msg); };
  const until = async (condition,msg) => {
    for (let i=0; i<150; i++) { if (await condition()) return; await wait(60); }
    throw Error('timed out: '+msg);
  };
  const key = (key, target=document.activeElement, opts={}) =>
    target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...opts}));
  const chord = k => { key(' ',document.body); key(k,document.body); };
  const cmd = async text => {
    key(':',document.body);
    const input = $('#cmdi');
    ok(document.activeElement===input,'command focus: '+text);
    input.value=text;
    key('Enter',input);
    await until(()=>!window.__vc.rt.cmd,'command '+text);
  };
  const query = text => {
    const q = $('#th-query');
    q.value = text;
    q.dispatchEvent(new Event('input',{bubbles:true}));
  };
  try {
    await until(()=>window.__vc?.ready,'startup');
    const {rt,plugins,state,term,invoke,persist} = window.__vc;
    const home = plugins.host.home;
    ok(home.includes('/vc-themes-'),'private test HOME');
    const snap = async name => { await wait(280); await invoke('e2e_snapshot',{path:home+'/'+name+'.png'}); };
    const open = () => $('#theme-picker').open;
    const selected = () => $('#th-list [aria-selected=true]')?.dataset.id;
    const value = name => getComputedStyle($('#win')).getPropertyValue(name).trim();
    const unchanged = () => ok(value('--window-opacity')==='0.91' && value('--read-size')==='14px','appearance leaked');
    const set = async name => {
      await cmd('colo '+name);
      await until(()=>state.appearance?.fixed===name && !state.appearance.system && !open(),'save '+name);
      await persist();
      await wait(40);
    };
    if (phase===2) {
      ok(state.appearance.fixed==='tokyonight-moon' && state.appearance.nvim && !state.appearance.system,'restart persistence');
      ok(value('--fg')==='#c8d3f5','restart palette');
      unchanged();
      await log('PASS restart restored settings');
      return;
    }
    ok(value('--fg')==='#f1eff9','existing config');
    await cmd('set color6=#aabbcd');
    chord('C');
    ok(open() && selected()==='config' && !$('#th-auto').checked,'Space C from canvas');
    ok($('.th-slots').getBoundingClientRect().height===0,'system selectors visible when disabled');
    key('j');
    ok(selected()==='classic','next row');
    key('k');
    ok(selected()==='config','previous row');
    key('/');
    ok(document.activeElement.id==='th-query','focus search');
    query('no matches');
    ok($('[data-apply]').disabled,'invalid filter enabled');
    query('ocean');
    ok(selected()==='file:Ocean' && value('--fg')==='#fafafe','local scheme');
    unchanged();
    query('moon');
    key('Enter', $('#th-query'), {isComposing:true});
    ok(open() && selected()==='tokyonight-moon','IME closed the picker');
    await persist();
    ok(!state.appearance,'preview reached state');
    await log('PREVIEW only');
    key('Escape');
    ok(!open() && value('--fg')==='#f1eff9' && value('--blue')==='#aabbcd','cancel restores overrides');
    await cmd('colorscheme');
    ok(open(),'colorscheme picker');
    key('/');
    query('mocha');
    const blocked = async () => (await invoke('list_themes')).some(t=>t.name==='Blocked');
    await log('BLOCK SAVE');
    await until(blocked,'write failure fixture');
    key('Enter');
    await until(()=>!$('.th-error').hidden,'write failure');
    await snap('save-failed');
    ok(open() && !state.appearance && document.activeElement.id==='th-list','retry lost state or focus');
    await log('RESTORE SAVE');
    await until(async()=>!(await blocked()),'write recovery fixture');
    key('Enter');
    await until(()=>!open(),'Enter retry');
    await log('PASS real failed save, rollback and keyboard retry');
    ok(value('--fg')==='#cdd6f4' && !rt.overrides.color6,'applied palette');
    await snap('mocha-canvas');
    await cmd('colo unknown');
    ok(value('--fg')==='#cdd6f4' && rt.msg.includes('找不到'),'unknown name');
    await log('PASS config, local scheme, search, IME, preview, cancel, keyboard and command');
    await set('gruvbox-light');
    await snap('gruvbox-canvas');
    chord('w');
    await until(()=>plugins.panel==='linear' && $('.ls-welcome'),'Linear Work Station');
    ok(value('--scheme')==='light' && $('.ls-welcome [data-op=connect]'),'light Linear invitation');
    await snap('light-linear');
    chord('C');
    ok(open(),'theme entry from Linear');
    query('everforest-dark');
    ok(value('--scheme')==='dark','dark preview in Linear');
    key('Escape');
    await until(()=>!open() && plugins.panel==='linear' && value('--scheme')==='light','return to Linear');
    plugins.exit();
    chord('y');
    await until(()=>plugins.panel==='today' && $('.db-wrap'),'v1 daily brief');
    await plugins.act('sandbox');
    await until(()=>plugins.demo && $('.db-first'),'local example');
    chord('C');
    ok(open(),'plugin theme entry');
    query('latte');
    ok(value('--scheme')==='light','light preview');
    ok(getComputedStyle($('#station')).backgroundColor==='rgba(0, 0, 0, 0)','plugin background');
    ok($('#theme-picker').getBoundingClientRect().right<$('.db-first').getBoundingClientRect().left,'picker covers main action');
    query('');
    await snap('latte-picker');
    key('Enter');
    await until(()=>!open(),'apply on plugin');
    await until(()=>plugins.toast.hidden,'light toast');
    await snap('latte-today');
    await set('everforest-dark');
    await until(()=>plugins.toast.hidden,'dark toast');
    await snap('everforest-today');
    ok(plugins.demo && plugins.panel==='today' && rt.mode==='plugin','changed view');
    await log('PASS Work Station retains its view, transparency and data');
    plugins.exit();
    $('#theme-button').click();
    $('#th-auto').click();
    ok(!$('.th-slots').hidden,'system tabs');
    key('l');query('gruvbox-dark');
    key('h');query('tokyonight-day');
    query('');
    await snap('system');
    key('Enter');
    await until(()=>!open(),'apply system');
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    ok(state.appearance.system && state.appearance.dark==='gruvbox-dark' && state.appearance.light==='tokyonight-day','system slots');
    ok(value('--fg')===(dark ? '#ebdbb2' : '#3760bf'),'system mode');
    await set('tokyonight-moon');
    chord('C');
    ok(!$('#th-auto').checked,'fixed after command');
    $('#th-auto').click();
    key('h');
    ok(selected()==='tokyonight-day','light choice retained after fixed theme');
    key('l');
    ok(selected()==='gruvbox-dark','dark choice retained after fixed theme');
    key('Escape');
    chord('C');
    $('#th-nvim').click();
    await snap('theme-list');
    $('[data-apply]').click();
    await until(()=>!open(),'apply editor sync');
    await persist();
    ok(state.appearance.nvim,'sync saved');
    await log('PASS system slots and explicit sync opt-in');
    key('e',document.body);
    await until(()=>term.client!==null && rt.view?.tool==='nvim','editor attached');
    await wait(470);
    const target=term.target, client=term.client;
    ok(term.values.foreground==='#c8d3f5','xterm theme');
    await snap('tokyonight-neovim');
    const sent = key('<',document.activeElement,{metaKey:true,shiftKey:true,code:'Comma'});
    ok(!sent && open(),'theme shortcut in attached editor');
    query('everforest-light');
    ok(term.values.foreground==='#5c6a72' && term.term.options.theme.blue==='#3a94c5','live terminal palette');
    key('Escape');
    ok(term.target===target && term.client===client && term.values.foreground==='#c8d3f5','editor survived preview');
    await until(()=>document.activeElement.closest('#term'),'terminal focus');
    key(';',document.body,{metaKey:true,code:'Semicolon'});
    ok(rt.mode==='normal','back from editor');
    await log('PASS live xterm colors, same attached pane, restored keyboard focus');
    for (const [i,theme] of checks.entries()) {
      await invoke('spawn_tool',{id:'palette'+i,tool:'nvim',cwd:state.ws,theme});
      await wait(180);
    }
    const theme = 'tokyonight-moon';
    const note = await invoke('create_consensus',{ws:state.ws,title:'确认样式'});
    await invoke('edit_consensus',{note:{id:note.id,ws:state.ws}, theme});
    await invoke('begin_draft',{cwd:state.ws,text:'草稿',theme});
    await invoke('edit_config',{theme, file:'config'});
    await wait(500);
    unchanged();
    await persist();
    await log('PASS desktop themes');
  } catch (e) {
    await log('FAIL '+e.message+' '+(e.stack||'')+' '+($('#cmdp')?.textContent||''));
  }
}

const checks = runtime ? catalog.filter(t=>t.id!=='tokyonight-moon') : [];
const extraIds = [...checks.map(t=>t.id), null, 'file:Ocean', ...(runtime?[]:['gruvbox-light'])];
async function run(phase) {
  write('drive.js','('+drive+')('+phase+','+JSON.stringify(phase===1 ? extraIds : [])+')');
  const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
  try {
    const done = phase===1 ? 'PASS desktop themes' : 'PASS restart';
    let blocked = false;
    for (let i=0;i<650;i++) {
      await delay(80);
      const log = read('e2e.log');
      if (log.includes('FAIL') || child.exitCode!==null) throw Error(log||'application exited');
      // A directory at the isolated profile's state path forces rename to
      // fail, even when the tests run with elevated file permissions.
      if (phase===1 && !blocked && log.includes('BLOCK SAVE') && !log.includes('RESTORE SAVE')) {
        assert.ok(!JSON.parse(read('state.json')).appearance,'preview reached disk');
        renameSync(home+'/state.json',home+'/before.json');
        mkdirSync(home+'/state.json');
        write('themes/Blocked.conf','background #123\nforeground #ffe\n');
        blocked = true;
      }
      if (blocked && log.includes('RESTORE SAVE')) {
        rmdirSync(home+'/state.json');
        renameSync(home+'/before.json',home+'/state.json');
        unlinkSync(home+'/themes/Blocked.conf');
        blocked = false;
      }
      if (log.includes(done)) return;
    }
    throw Error('timeout: '+read('e2e.log'));
  } finally {
    if (child.exitCode===null) child.kill();
    await delay(220);
  }
}
try {
  await run(1);
  const results = () => read('editors.log').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
  for(let n=0;n<80 && results().length<extraIds.length+4;n++) await delay(100);
  const editors = results();
  console.log(read('e2e.log'),editors);
  assert.equal(editors.length, extraIds.length+4);
  assert.equal(editors[0].name,'tokyonight-moon');
  assert.equal(editors[0].bg,'#222436');
  const files = editors.filter(x=>x.file);
  assert.equal(files.length,3);
  assert.ok(files.every(x=>x.name==='tokyonight-moon' && x.bg==='#222436'));
  assert.ok(files.some(x=>x.file==='config'));
  assert.ok(files.some(x=>/^md-.+\.md$/.test(x.file)));
  assert.ok(files.some(x=>/^[a-f0-9-]+\.md$/.test(x.file)));
  console.log('PASS theme in config, Markdown and draft editors');
  for (const t of checks) {
    assert.ok(editors.some(x=>x.name===t.nvim && x.mode===t.mode && x.bg===t.background),t.id);
  }
  assert.equal(editors.filter(x=>x.name==='habamax').length,runtime?2:3);
  await run(2);
  console.log('PASS saved after real restart, Neovim theme resolution and fallback');
} finally {
  spawnSync('tmux',['-u','-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','kill-server'],{env,stdio:'ignore'});
}
