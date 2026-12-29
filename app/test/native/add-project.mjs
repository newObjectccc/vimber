// From app/ run node test/native/add-project.mjs path/to/e2e/vim-canvas [evidence-dir]
// A private HOME contains both the folders and the canvas. No agents are started.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

async function drive(home, shots, restart, testPermissions) {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const log = line => invoke('e2e_log', { line });
  const check = (value, msg) => { if (!value) throw Error(msg); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (test, msg) => {
    for (let i = 0; i < 180; i++) {
      if (test()) return;
      await wait(40);
    }
    throw Error('timeout ' + msg);
  };
  const $ = selector => document.querySelector(selector);
  const key = key => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
    key, bubbles: true, cancelable: true,
  }));
  const shot = async name => {
    if (!shots) return;
    await wait(180);
    await invoke('e2e_snapshot', { path: shots + '/' + name + '.png' });
  };
  try {
    await until(() => window.__vc?.ready, 'startup');
    const { state, rt, plugins, persist } = window.__vc;
    check(plugins.host.home === home && (await invoke('init')).userHome === home, 'wrong test profile');
    const input = $('#cmdi');
    const type = text => {
      if (!rt.cmd) key(':');
      check(document.activeElement === input, 'command focus');
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const list = async text => {
      type(text);
      await until(() => rt.dirs, 'completion for ' + text);
    };
    const added = async path => {
      await until(() => !rt.cmd && state.ws === home + '/' + path, 'add ' + path);
      check(!state.cards.length && !state.cur, 'unexpected session');
    };
    if (restart) {
      await added('Projects/小树 Demo');
      check(state.workspaces.length === 4, 'saved projects');
      await shot('restart');
      await log('PASS restart restored selection and all four projects');
      return;
    }

    type('add');
    key('Enter');
    await until(() => rt.dirs && input.value === 'add ', 'open folder browser');
    check(!$('.dir-create') && !state.workspaces.length, 'empty input');
    type('add ~/Projects/stale');
    key('Enter');
    key('Escape'); // Cancel before the listing promise settles.
    await until(() => !rt.cmd, 'cancel pending completion');
    await list('add ~/Projects/cancel');
    check($('.dir-create.sel'), 'missing create row');
    key('Tab');
    await Promise.resolve();
    check(input.value === 'add ~/Projects/cancel', 'Tab changed the create action');
    key('Escape');
    check(!rt.cmd && !state.workspaces.length, 'cancel should not add');
    await list('add ~/Projects/exist');
    check($('.dir.sel') && $('.dir-create:not(.sel)'), 'similar name should keep completion');
    await shot('similar');
    key('Tab');
    await until(() => rt.dirs && input.value === 'add ~/Projects/existing/', 'Tab into folder');
    check(!$('.dir-create'), 'existing empty folder offered creation');
    key('Enter');
    await added('Projects/existing');
    await list('add ~/Projects/existing');
    check(!$('.dir-create'), 'exact name offered creation');
    key('Enter');
    await added('Projects/existing');
    check(state.workspaces.length === 1, 'duplicate project');
    await log('PASS Tab, Escape, existing empty folder, exact match and deduplication');

    await list('add ~/Projects/exist');
    key('ArrowUp');
    await until(() => $('.dir-create.sel'), 'choose literal name despite prefix');
    key('Enter');
    await added('Projects/exist');
    await list('add ~/Projects/file');
    check($('.dir-error') && !$('.dir-create'), 'file collision');
    key('Enter');
    await until(() => $('.dir-error'), 'collision feedback');
    check(document.activeElement === input && input.value.endsWith('/file'), 'lost invalid path');
    await shot('file');
    if (testPermissions) {
      await list('add ~/locked/denied');
      key('Enter');
      await until(() => $('.dir-error') && !input.readOnly, 'permission failure');
      check(document.activeElement === input && input.value.endsWith('/denied'), 'retry focus');
      await shot('denied');
    }
    await list('add bare-name/子目录/');
    $('.dir-create').click();
    await added('bare-name/子目录');
    await log('PASS literal prefix, file collision, retry, click, relative path and nested directories');
    if (testPermissions) await log('PASS read-only parent kept input editable');

    await list('add ~/Projects/小树 Demo');
    check($('.dir-create.sel') && $('#pop').innerText.includes('小树 Demo'), 'default create');
    await shot('create');
    key('Enter');
    await added('Projects/小树 Demo');
    await shot('created');
    await list('~/Projects/小树 Demo/');
    check(!$('.dir-create') && !rt.dirs.items.length, 'shorthand on an empty directory');
    key('Enter');
    await added('Projects/小树 Demo');
    type('add ' + home + '/Projects/小树 Demo');
    key('Enter'); // Do not wait for the native listing here.
    await added('Projects/小树 Demo');
    check(state.workspaces.length === 4, 'absolute path duplicated project');
    await persist();
    await log('PASS shorthand, spaces, Unicode, immediate Enter, absolute path and persistence');
  } catch (e) {
    await log('FAIL ' + e + ' · ' + $('#pop')?.innerText + ' · ' + e.stack);
  }
}

const binary = resolve(process.argv[2] || 'src-tauri/target/debug/vim-canvas');
assert.ok(readFileSync(binary).includes('VIM_CANVAS_E2E'), 'Use a local e2e build');
const shots = process.argv[3] && resolve(process.argv[3]);
if (shots) mkdirSync(shots, { recursive: true });
const home = realpathSync(mkdtempSync(join(tmpdir(), 'vc-add-project-')));
const env = { PATH: process.env.PATH, HOME: home, USER: process.env.USER, SHELL: '/bin/zsh', LANG: 'en_US.UTF-8',
  VIM_CANVAS_HOME: home, VIM_CANVAS_SOCKET: 'add-' + randomUUID(), VIM_CANVAS_E2E: join(home, 'test.js') };
const read = file => readFileSync(join(home, file), 'utf8');
const write = (file, text) => writeFileSync(join(home, file), text);
async function run(restart) {
  write('test.js', '(' + drive + ')(...' + JSON.stringify([home, shots, restart, process.getuid() !== 0]) + ')');
  const log = join(home, 'e2e.log');
  rmSync(log, { force: true });
  const child = spawn(binary, { cwd: home, env, stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    const done = restart ? 'PASS restart' : 'PASS shorthand';
    for (let i = 0; i < 500 && child.exitCode == null; i++) {
      await delay(90);
      const text = existsSync(log) ? read('e2e.log') : '';
      if (text.includes('FAIL')) throw Error(text);
      if (text.includes(done)) { console.log(text.trim()); return; }
    }
    throw Error('test did not finish');
  } finally {
    if (child.exitCode == null && child.signalCode == null) {
      child.kill();
      await new Promise(resolve => child.once('exit', resolve));
    }
  }
}

try {
  mkdirSync(join(home, 'Projects/existing'), { recursive: true });
  mkdirSync(join(home, 'locked'), { mode: 0o500 });
  write('Projects/file', 'unchanged');
  write('config', 'background_opacity 1\nbackground_blur 0\n');
  write('state.json', JSON.stringify({ language: 'zh-CN', workspaces: [], cards: [] }));
  await run(false);
  assert.deepEqual(readdirSync(join(home, 'Projects')).sort(), ['exist', 'existing', 'file', '小树 Demo']);
  for (const dir of ['Projects/小树 Demo', 'Projects/exist', 'bare-name/子目录', 'locked'])
    assert.deepEqual(readdirSync(join(home, dir)), []);
  assert.equal(read('Projects/file'), 'unchanged');
  assert.equal(JSON.parse(read('state.json')).workspaces.length, 4);
  await run(true);
} finally {
  if (existsSync(join(home, 'locked'))) chmodSync(join(home, 'locked'), 0o700);
  rmSync(home, { recursive: true, force: true });
}
