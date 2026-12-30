// Run from app/ against a Tauri build with the e2e feature, tmux, nvim and yazi.
// No real credentials, projects, sessions or agent CLI are used.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const binary = resolve(process.argv[2] || 'src-tauri/target/release/vim-canvas');
const evidence = process.argv[3] && resolve(process.argv[3]);
if (evidence) mkdirSync(evidence, { recursive: true });
const home = mkdtempSync(join(tmpdir(), 'vc-read-')), socket = 'vcread-' + randomUUID();
const proj = join(home, 'orchard'), fake = join(home, 'fixture.cjs');
const env = { PATH: process.env.PATH, HOME: home, USER: process.env.USER, SHELL: '/bin/zsh', TERM: 'xterm-256color',
  LANG: 'en_US.UTF-8', VIM_CANVAS_HOME: home, VIM_CANVAS_SOCKET: socket, VIM_CANVAS_E2E: join(home, 'drive.js') };
const tmux = (...args) => execFileSync('tmux', ['-u', '-L', socket, '-f', '/dev/null', ...args],
  { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (name, data) => writeFileSync(join(home, name), typeof data === 'string' ? data : JSON.stringify(data));
const read = name => existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8') : '';

// Runs in WKWebView via the existing VIM_CANVAS_E2E test hook.
async function drive(evidence) {
  const sleep = n => new Promise(ok => setTimeout(ok, n));
  const until = async (pred, desc) => {
    for (let i = 0; i < 240; i++) { if (pred()) return; await sleep(25); }
    throw Error('timeout ' + desc);
  };
  await until(() => window.__vc?.ready, 'startup');
  const { invoke, state, reader, term, rt } = window.__vc;
  const log = line => invoke('e2e_log', { line });
  const el = id => document.getElementById(id);
  const mode = () => el('mode').textContent;
  const unread = () => Number(el('session-strip').querySelector('[data-scope=unread] b').textContent);
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const snap = async name => {
    if (!evidence) return;
    await sleep(80);
    await invoke('e2e_snapshot', { path: evidence + '/' + name + '.png' });
  };
  const keys = (...names) => {
    for (const name of names) {
      const key = name.replace(/^(C-|M-)/, '');
      const code = key === '/' ? 'Slash' : key === ';' ? 'Semicolon' : 'Key' + key.toUpperCase();
      const e = new KeyboardEvent('keydown', { key, code, cancelable: true, bubbles: true, ctrlKey: name.startsWith('C-'), metaKey: name.startsWith('M-') });
      (document.activeElement || document.body).dispatchEvent(e);
    }
  };
  function hints(expected, ...parts) {
    check(mode() === expected, 'mode ' + mode() + ' expected ' + expected);
    const row = el('hints'), bar = el('cmdline');
    check(parts.every(s => row.textContent.includes(s)), 'guide ' + expected + ' ' + row.textContent);
    check(bar.scrollWidth <= bar.clientWidth + 1 && row.offsetHeight > 0, 'guide overflow ' + expected);
  }
  function type(s, field = 'cmdi') {
    const input = el(field);
    check(input === document.activeElement, 'lost search focus');
    input.value = s;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const top = () => el('readScroll').scrollTop;
  try {
    hints('NORMAL', '只读', '交互', '帮助');
    check(unread() === 2, 'missing saved or archived unread reply');
    // The native test window may be occluded. WebKit then pauses CSS animations.
    el('world').getAnimations().forEach(animation => animation.finish());
    check(document.querySelector('.card.cur').getBoundingClientRect().top > 34, 'canvas centered');
    await snap('native-canvas');
    keys('?');
    const pop = el('pop'), active = () => pop.querySelector('[data-hit][aria-current]');
    const searchHelp = value => type(value, 'help-query');
    const count = () => pop.querySelector('.help-count').textContent;
    const visibleHit = () => {
      const rect = active().getBoundingClientRect();
      return rect.top >= pop.querySelector('.help-bar').getBoundingClientRect().bottom &&
        rect.bottom <= pop.getBoundingClientRect().bottom;
    };
    pop.style.fontSize = '17px';
    check([...pop.querySelectorAll('td')].every(cell => cell.scrollWidth <= cell.clientWidth + 1), 'long shortcuts wrap before their description');
    pop.style.removeProperty('font-size');
    await snap('native-canvas-help');
    pop.querySelector('.help-search').click();
    searchHelp('共识');
    const canvasQuery = el('help-query');
    canvasQuery.setSelectionRange(1,1);
    await snap('native-canvas-filter');
    pop.querySelector('[data-step="1"]').click();
    check(count().startsWith('2 / ') && document.activeElement === canvasQuery && canvasQuery.selectionStart === 1, 'next keeps focus and caret');
    pop.querySelector('[data-step="-1"]').click();
    check(count().startsWith('1 / '), 'previous button');
    keys('M-f');
    check(canvasQuery.selectionStart === 0 && canvasQuery.selectionEnd === 2, 'select existing search');
    searchHelp('cmd+k');
    check(active().textContent.includes('跨项目搜索会话') && !rt.search && !rt.cmd, 'help-only shortcut search');
    keys('Escape');
    el('win').style.height = '560px';
    keys('G', '/');
    searchHelp('画布与项目栏');
    keys('ArrowUp');
    // WebKit can scroll again to reveal the caret after the key handler returns.
    await sleep(240);
    check(active() === [...pop.querySelectorAll('[data-hit]')].at(-1) && visibleHit(), 'last hit stays visible with a focused search field');
    keys('ArrowDown');
    check(active() === pop.querySelector('[data-hit]') && visibleHit(), 'first hit below sticky toolbar');
    el('win').style.removeProperty('height');
    pop.querySelector('.help-close').click();
    check(mode() === 'NORMAL' && state.cur === 'c1', 'close from search without moving the canvas');
    await log('OK canvas help, mouse navigation, caret, Cmd+F and shortcut aliases');
    keys('Enter');
    await until(() => reader.source === 'pane', 'tmux capture');
    hints('READ', '会话', '滚动', '半页', '首尾', '搜索', '交互', '画布');
    check(!term.term && !term.target && reader.text.includes('START-OF-HISTORY'), 'must have real scrollback without attach');
    check(reader.atEnd() && reader.end > 1000, 'must start at bottom');
    await snap('native-read');
    keys('g', 'g');
    check(top() === 0, 'gg');
    keys('j');
    const line = top();
    check(line > 10 && line < 50, 'j line');
    keys('3', 'j');
    check(Math.abs(top() - 4 * line) < 4, 'count');
    keys('k');
    const old = top();
    keys('C-d');
    check(Math.abs(top() - old - el('readScroll').clientHeight / 2) < 2, 'half-page');
    keys('C-u');
    check(Math.abs(top() - old) < 2, 'back');
    await log('OK scrollback, gg, j/k, 3j, Ctrl-d/u');
    keys('/');
    hints('SEARCH', 'Enter', 'Esc', '⌘/');
    type('中文验收');
    check(reader.hits.length === 3, 'Chinese matches ' + reader.hits.length);
    keys('Enter', 'n');
    check(reader.index === 1 && top() > 0, 'next match');
    check(el('readPattern').textContent === '/中文验收' && el('readPos').textContent === '2 / 3', 'match count');
    await snap('native-search');
    const found = top();
    keys('N', 'N');
    check(reader.index === 2, 'previous wrap');
    keys('n', 'n', '/');
    type('<missing>');
    check(el('readPos').textContent.includes('无匹配'), 'miss');
    keys('Escape');
    check(reader.index === 1 && Math.abs(found - top()) < 2, 'cancel restores position and match');
    keys('Escape');
    check(mode() === 'READ' && !reader.query, 'clear highlight');
    keys('?');
    hints('HELP', '搜索帮助', '滚动', '关闭帮助');
    await snap('native-help');
    const field = el('help-query');
    const total = pop.querySelectorAll('tr').length;
    keys('C-d');
    const origin = pop.scrollTop;
    keys('/');
    hints('HELP', '选择', '定位原文', '退出搜索');
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles:true }));
    searchHelp('gongshi'); keys('Enter');
    check(document.activeElement === field && !count() && pop.querySelectorAll('tr').length === total, 'IME owns preedit and Enter');
    field.value = '共识';
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles:true }));
    const hits = pop.querySelectorAll('[data-hit]');
    check(hits.length > 1 && hits.length < total && count() === '1 / ' + hits.length, 'filter and count');
    check(active().querySelector('mark').textContent === '共识' && pop.querySelectorAll('tr').length === hits.length, 'literal highlight');
    await snap('native-help-filter');
    keys('ArrowUp');
    check(active() === hits[hits.length-1], 'previous wraps');
    keys('C-n', 'Tab');
    check(active() === hits[1], 'next wraps and Tab advances');
    keys('Enter');
    hints('HELP', '匹配', '清除搜索');
    check(pop.querySelectorAll('tr').length === total && active().textContent === hits[1].textContent, 'locate in full help');
    check(visibleHit(), 'current result in view');
    await snap('native-help-context');
    keys('N'); check(active().textContent === hits[0].textContent, 'previous in context');
    keys('n'); check(active().textContent === hits[1].textContent, 'next in context');
    keys('Escape');
    check(!field.value && !active() && origin > 0 && Math.abs(pop.scrollTop - origin) < 2, 'restore original scroll');
    keys('M-f'); searchHelp(':resume');
    check(count() === '1 / 1', 'command shortcut');
    active().click();
    check(!rt.help.searching && active().textContent.includes('接回') && !term.target, 'click locates without executing');
    keys('Escape');
    await log('OK help search, IME, wrap, click and Enter locate, n/N, Esc restores help scroll');
    keys('j', 'q');
    check(mode() === 'READ' && !reader.query && !term.target, 'return from help');
    await log('OK literal search, n/N, no matches, Esc restore, help');
    keys('l');
    await until(() => !reader.loading, 'stored conversation');
    check(state.cur === 'c2' && reader.source === 'log' && reader.text.includes('休眠对话') && !reader.text.includes('HIDDEN'), 'saved log');
    check(unread() === 1, 'reading the saved conversation should acknowledge only c2');
    hints('READ', 'Tab', '快照');
    await snap('native-saved');
    keys('Tab');
    check(reader.text.includes('上次快照'), 'snapshot fallback');
    keys('l', 'l');
    check(state.cur === 'c1', 'wrap within workspace');
    keys('h');
    check(state.cur === 'c3', 'reverse wrap');
    keys('q');
    check(state.cur === 'c3' && mode() === 'NORMAL', 'return current');
    keys('C-h'); hints('SIDEBAR', '只读');
    keys('j');
    check(unread() === 1, 'selecting the archive cleared its unread reply');
    keys('Enter');
    check(reader.archived && reader.text.includes('归档记录') && state.archive.length === 1, 'archive preview');
    check(unread() === 0, 'archive preview did not acknowledge its reply');
    keys('q', 'g', 'g', 'Enter', 'g', 'g');
    await until(() => reader.source === 'pane', 'live again');
    check(top() === 0 && !reader.follow, 'early gg');
    keys('G');
    await until(() => !reader.loading && reader.atEnd(), 'G after early gg');
    keys('y', 'Enter', 'd', 'd', 'M-r', 'M-i');
    check(mode() === 'READ' && !term.target && state.lastView == null, 'no accidental interaction');
    await log('OK live, sleeping, archived cards, Tab, project wrap, no active terminal');
    await log('VERIFY');
    await until(() => reader.text.includes('POLL-UPDATE'), 'live update');
    check(reader.atEnd(), 'follow latest');
    keys('C-u');
    const frozen = top();
    await log('PAUSE');
    await until(() => reader.pending, 'pending update');
    check(top() === frozen && !reader.text.includes('AFTER-PAUSE'), 'do not jump');
    keys('G');
    await until(() => reader.text.includes('AFTER-PAUSE'), 'resume following');
    check(reader.atEnd(), 'G to tail');
    await log('OK follow, scroll lock, G refresh');
    keys('i');
    await until(() => term.client !== null && term.target === 'vc-c1', 'attach');
    hints('AGENT', '⇧Enter', '⌘u', '⌘/', '⌘;');
    await snap('native-agent');
    keys('M-/'); hints('HELP', '关闭帮助');
    check(el('pop').querySelector('h3').textContent.includes('AGENT'), 'contextual agent help');
    keys('M-f', 'q', 'n', '?', '/');
    searchHelp('qn?/不存在'); keys('Enter');
    check(count() === '0 条' && pop.querySelector('.help-empty') && document.activeElement === el('help-query'), 'miss keeps input');
    await snap('native-help-empty');
    pop.querySelector('.help-clear').click();
    check(!count() && document.activeElement === el('help-query') && !el('help-query').value, 'clear and edit');
    keys('Escape', 'q'); hints('AGENT', '⇧Enter');
    check(el('term').contains(document.activeElement), 'return focus to terminal');
    await log('OK help over terminal, literal typing, no matches, clear and restore focus');
    keys('M-u');
    await until(() => mode() === 'HISTORY', 'history tip');
    const initial = rt.copying;
    await until(() => rt.copying !== initial && rt.copying.includes('vc-c1'), 'tmux reports copy-mode');
    hints('HISTORY', '退出历史');
    await snap('native-history');
    await invoke('pty_write', { client: term.client, data: 'q' });
    await until(() => mode() === 'AGENT', 'exit history');
    await invoke('pty_write', { client: term.client, data: 'explicit-input' });
    await until(() => term.text().includes('INPUT-ACCEPTED'), 'interactive PTY');
    keys('M-;');
    hints('NORMAL', '只读');
    keys('e');
    await until(() => term.target === 'vc-c1-nvim' && term.client !== null && term.text().includes('NVIM'), 'nvim');
    hints('NVIM', ':w', '保存', '⌘i', '⌘y', '⌘/');
    keys('M-/');
    check(el('pop').querySelector('h3').textContent.includes('NVIM'), 'contextual nvim help');
    keys('q');
    await snap('native-nvim');
    keys('M-y');
    await until(() => term.target === 'vc-c1-yazi' && term.client !== null && term.text().includes('README.md'), 'yazi');
    hints('YAZI', '多选', 'q', '⌘e', '⌘/');
    await snap('native-yazi');
    keys('M-;', ' ', ',');
    await until(() => term.target === 'vc-config-appearance-nvim' && term.client !== null && term.text().includes('background_opacity'), 'config');
    hints('CONFIG', ':wq', '放弃退出', '⌘;', '⌘/');
    await snap('native-config');
    keys('M-;');
    await log('OK real nvim, yazi, config editor and contextual shortcuts');
    keys('G', 'Enter', 'i');
    await until(() => term.target === 'vc-c3' && term.client !== null && term.text().includes('等待确认'), 'resume selected sleeper');
    hints('AGENT', '换行');
    keys('M-;');
    await log('OK i attaches correct live agent, explicit input, copy-mode hints, i resumes selected sleeper');
    keys('s'); hints('FLASH', '取消'); keys('Escape', 'o'); hints('NEW', '选择 Agent');
    keys('Escape', 'd', 'd');
    check(state.archive[0].id === 'c3' && mode() === 'NORMAL', 'dd shelves without stopping');
    keys('u', ':'); type('stop'); keys('Enter');
    await until(() => mode() === 'CONFIRM', 'stop confirmation');
    hints('CONFIRM', '取消'); keys('n');
    keys(':'); hints('COMMAND', '执行'); keys('Escape');
    keys(':'); type('help :kill'); keys('Enter');
    await until(() => rt.help?.searching, 'direct :help search');
    check(count() === '1 / 1' && active().textContent.includes(':kill'), 'direct command lookup');
    keys('Enter', 'Escape', 'q');
    check(mode() === 'NORMAL' && state.cur === 'c3', 'locating a command never executes it');
    await log('OK :help keyword from canvas, lookup only');
    keys(' '); hints('NORMAL', '选择功能'); keys('Escape');
    await log('OK flash, picker, confirmation, command, leader hints');
    keys('C-h', 'j', 'Enter');
    check(reader.archived && reader.card.id === 'c4', 'archive before restore');
    keys('i');
    await until(() => term.target === 'vc-c4' && term.client !== null && term.text().includes('等待确认'), 'restore selected archive');
    check(state.cur === 'c4' && !state.archive.length && state.cards.length === 4, 'archive restored once');
    keys('M-;');
    await log('OK only explicit i restores the archived card and opens its terminal');
    const unbound = { id:'c5', title:'缺少 ID 的归档', archivedAt:Date.now(), preview:['preview retained'],
      ws:state.ws, agent:'demo', x:0, y:0, named:true };
    state.archive.unshift(unbound);
    keys('C-h', 'G', 'Enter');
    check(reader.archived && reader.card.id === 'c5', 'read unbound archive');
    keys('i');
    await until(() => mode() === 'NORMAL' && window.__vc.statusOf(unbound) === 'blocked', 'no implicit new session');
    check(!term.target && !term.term && state.cur === 'c5' && unbound.preview[0] === 'preview retained',
      'retain unbound card and preview');
    await log('OK missing archive ID preserves the preview without starting a new terminal');
    await log('PASS');
  } catch (e) {
    await snap('native-failure').catch(() => {});
    await log('FAIL ' + e.message + ' (' + mode() + ') ' + e.stack);
  }
}

// A local terminal fixture with no network code. Record every byte reaching stdin.
function fixture() {
  const fs = require('node:fs'), home = __dirname;
  if (process.argv[2]) fs.appendFileSync(home + '/resumed', process.argv[2] + '\n');
  process.stdin.setRawMode(true);
  process.stdin.on('data', data => {
    fs.appendFileSync(home + '/input.bin', data);
    console.log('INPUT-ACCEPTED');
  });
  console.log('START-OF-HISTORY');
  for (let i = 1; i <= 155; i++) {
    console.log(i % 44 === 0 ? '  中文验收 · 用例 ' + i + '   \x1b[32mPASS\x1b[0m' : '  \x1b[32m✓\x1b[0m tests/search.spec.ts   ›  case ' + i + '  清空输入后，不再请求旧关键词');
  }
  console.log('\n\x1b[36m  src/search.ts\x1b[0m   +1  -1\n');
  console.log('  14   function onInput(text: string) {');
  console.log('\x1b[31m- 15     if (!text.trim()) return\x1b[0m');
  console.log('  16     clearTimeout(timer)');
  console.log('\x1b[32m+ 17     if (!text.trim()) return\x1b[0m');
  console.log('  18     timer = setTimeout(() => search(text), 250)\n  19   }');
  console.log('\n  \x1b[32m✓ 155 passed\x1b[0m   tests/search.spec.ts\n\n  已将清除定时器的操作移到提前返回之前，测试全部通过。\n');
  console.log('  等待确认  ·  是否继续检查其他页面？  (y/n)');
  const done = new Set();
  setInterval(() => {
    for (const name of ['POLL-UPDATE', 'AFTER-PAUSE']) if (!done.has(name) && fs.existsSync(home + '/' + name)) {
      done.add(name); console.log(name);
    }
  }, 50);
}

let child;
try {
  mkdirSync(proj);
  write('orchard/README.md', '# Orchard\n');
  const sid = randomUUID(), sleepingId = randomUUID(), archivedId = randomUUID();
  mkdirSync(join(home, '.pi/agent/sessions/project'), { recursive: true });
  write('.zshenv', 'export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
  write('config', 'background_opacity 0.92\n');
  write('agents.json', [{ id: 'demo', key: 'm', command: [process.execPath, fake], resume: [process.execPath, fake, '{id}'] }]);
  const mk = (id, title, x, y, extra = {}) => ({ id, ws: proj, agent: 'demo', title, named: true, x, y, preview: ['上次快照 · ' + title], ...extra });
  const completedAt = Date.now() - 120000;
  write('state.json', { language: 'zh-CN', ws: proj, cur: 'c1', workspaces: [{ path: proj, name: 'orchard', color: '#fc9867' }],
    cards: [mk('c1', '搜索框 · 清空后取消请求', 0, 0), mk('c2', '导入同名笔记', 390, 0, { agent: 'pi', sid, completedAt }), mk('c3', '核对错误提示', 0, 255, { sid: sleepingId })],
    archive: [mk('c4', '归档记录', 0, 0, { archivedAt: Date.now(), sid: archivedId, completedAt })] });
  write('.pi/agent/sessions/project/date_' + sid + '.jsonl', [
    { type: 'message', message: { role: 'user', content: '遇到同名笔记，能不能保留两份？' } },
    { type: 'message', message: { role: 'assistant', content: [{ type: 'thinking', text: 'HIDDEN' }, { type: 'text', text: '可以给新导入的笔记加序号，原文件不动。\n\n休眠对话仍可直接阅读。' }] } },
  ].map(x => JSON.stringify(x)).join('\n'));
  write('drive.js', '(' + drive.toString() + ')(' + JSON.stringify(evidence) + ')');
  write('fixture.cjs', '(' + fixture.toString() + ')()');
  tmux('new-session', '-d', '-x', '108', '-y', '30', '-s', 'vc-c1', '-c', proj, '--', process.execPath, fake);
  child = spawn(binary, { env, cwd: home, stdio: ['ignore', 'ignore', 'inherit'] });
  let last = '', verified = false, passed = false;
  for (let i = 0; i < 600; i++) {
    await delay(100);
    const data = read('e2e.log');
    if (data !== last) { process.stdout.write(data.slice(last.length)); last = data; }
    if (data.includes('FAIL')) throw Error('WebView validation failed');
    if (!verified && data.includes('VERIFY')) {
      assert.equal(tmux('list-sessions', '-F', '#{session_name} #{session_attached}'), 'vc-c1 0');
      assert.equal(read('input.bin'), '');
      console.log('OK tmux: only original session, 0 attached clients, 0 input bytes');
      verified = true;
      write('POLL-UPDATE', '');
    }
    if (data.includes('PAUSE') && !existsSync(join(home, 'AFTER-PAUSE'))) write('AFTER-PAUSE', '');
    if (data.includes('PASS')) { passed = true; break; }
    assert(child.exitCode === null && !child.signalCode, 'test app exited early');
  }
  assert(verified && passed, 'incomplete native test run');
  assert.deepEqual(read('resumed').trim().split('\n'), [sleepingId, archivedId]);
  assert(!tmux('list-sessions', '-F', '#{session_name}').split('\n').includes('vc-c5'));
  assert(read('input.bin').includes('explicit-input'));
  assert(!read('state.json').includes('START-OF-HISTORY'));
  assert(!read('state.json').includes('休眠对话仍可直接阅读'));
  console.log('OK exact resume ID, interactive input recorded, no full history or transcript in saved state');
} finally {
  if (child && child.exitCode === null && !child.signalCode) child.kill();
  try { tmux('kill-server'); } catch {}
  // nvim can finish writing its state just after tmux acknowledges shutdown.
  rmSync(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
}
