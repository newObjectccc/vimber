import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { plain } from '../src/ansi.js';
import { canReadLog, highlight, occurrences, wrap } from '../src/reader.js';
import { guide } from '../src/keys.js';

test('literal search survives colour boundaries, case and UTF-16 offsets', () => {
  assert.deepEqual(occurrences(plain('\x1b[32m中\x1b[0m文 中文'), '中文'), [0, 3]);
  assert.deepEqual(occurrences('İ🌳AbC abc', 'ABC'), [3, 7]);
  assert.deepEqual(occurrences('[a-z]+ . [a-z]+', '[a-z]+'), [0, 9]);
  assert.deepEqual(occurrences('a.b', '.'), [1]);
  assert.deepEqual(occurrences('text', ''), []);
  assert.deepEqual(occurrences('text', 'missing'), []);
});

test('matches wrap in either direction, including counted motions and a single card', () => {
  assert.equal(wrap(-1, 3), 2);
  assert.equal(wrap(3, 3), 0);
  assert.equal(wrap(-10, 3), 2);
  assert.equal(wrap(99, 1), 0);
});

test('highlight escapes the entire output, including the user-selected occurrence', () => {
  const text = '<img> A&B "quoted" <img>';
  const html = highlight(text, occurrences(text, '<img>'), 5, 1);
  assert.equal(html, '<mark data-hit="0">&lt;img&gt;</mark> A&amp;B &quot;quoted&quot; <mark data-hit="1">&lt;img&gt;</mark>');
});

test('a common term keeps the full text and a bounded number of navigable markers', () => {
  const text = 'x'.repeat(20000), hits = occurrences(text, 'x');
  assert.equal(hits.length, 20000);
  for (const index of [0, 11500, 19999]) {
    const html = highlight(text, hits, 1, index);
    assert.ok(html.includes('data-hit="' + index + '"'));
    assert.ok(html.match(/<mark /g).length <= 1001);
    assert.equal(html.replace(/<[^>]+>/g, ''), text);
  }
});

test('only built-in cards with a session id offer conversation lookup', () => {
  for (const agent of ['claude', 'codex', 'droid', 'pi', 'grok']) {
    assert.equal(canReadLog({ agent, sid: 'session' }), true);
    assert.equal(canReadLog({ agent }), false);
  }
  assert.equal(canReadLog({ agent: 'custom', sid: 'session' }), false);
  assert.equal(canReadLog(null), false);
});

function check(rt, ctx, name, ...labels) {
  const actual = guide({ mode: 'normal', toks: [], ...rt }, { hasCards: true, hasWorkspace: true, ...ctx });
  assert.equal(actual.name, name);
  const hints = actual.keys.flat().join(' ');
  for (const label of labels) assert.ok(hints.includes(label), name + ' missing ' + label + ' in ' + hints);
  if (name !== 'HELP') assert.ok(hints.includes('帮助'));
  return hints;
}

test('Grok keyboard hints match the active tool and preserve fork navigation', () => {
  const session = {mode:'session', view:{tool:'agent'}};
  check(session, {agent:'grok'}, 'AGENT', '⇧Enter 换行', '⌃c 中断', '⇧Tab 模式', '⌃x 快捷键', '画布');
  for (const [inputMode, label] of [['login','登录 Grok'], ['question','下个答案'], ['permission','按屏幕选择']]) {
    const prompts = check(session, {agent:'grok', inputMode}, 'AGENT', label, '画布');
    assert.doesNotMatch(prompts, /换行/);
  }
  assert.doesNotMatch(check(session, {agent:'pi'}, 'AGENT'), /⌃x 快捷键/);
  for (const [rt, name] of [[{}, 'NORMAL'], [{mode:'read'}, 'READ'], [{pane:'side'}, 'SIDEBAR']]) {
    check(rt, {plan:true, handoff:true}, name, 'i 预览发送');
  }
  check({mode:'dialog'}, {dialog:'fork'}, 'FORK', 'x p c d b 目标', '截止回合', '预览', '保存');
});

test('canvas and sidebar show only actions available for the selected kind of row', () => {
  check({}, {}, 'NORMAL', 'Enter 只读', 'i 交互', '⌃h', 'Space', '?');
  check({ search: 'hi' }, {}, 'NORMAL', 'n N', 'Esc 清除');
  assert.doesNotMatch(check({}, { hasCards: false }, 'NORMAL', '新建会话'), /只读/);
  check({}, { hasWorkspace: false }, 'NORMAL', ':add');
  const side = { pane: 'side' };
  for (const hasWorkspace of [true, false]) {
    assert.doesNotMatch(check(side, { row: 'plugin', hasWorkspace }, 'SIDEBAR', '打开插件', 'Space P 插件管理'), /只读|交互/);
  }
  check(side, { row: 'ws' }, 'SIDEBAR', '折叠', '打开');
  check(side, { row: 'open' }, 'SIDEBAR', 'Enter 只读', 'i 交互');
  assert.doesNotMatch(check(side, { row: 'old' }, 'SIDEBAR', 'Enter 只读', 'l 放回画布'), /i 交互/);
});

test('read controls distinguish sources, active search, counts and pending gg', () => {
  const read = { mode: 'read' };
  assert.doesNotMatch(check(read, {}, 'READ', 'h l', '半页', 'gg G', '/ 搜索', 'n N', 'i 交互', 'q Esc', '?'), /Tab/);
  check(read, { canLog: true }, 'READ', 'Tab 对话');
  check(read, { canLog: true, log: true, hasPane: true }, 'READ', 'Tab 终端');
  check(read, { canLog: true, log: true, archived: true }, 'READ', 'Tab 快照', '放回并交互');
  check(read, { query: 'x' }, 'READ', 'Esc 清除');
  check({ ...read, toks: ['3'] }, {}, 'READ', 'Esc 取消');
  check({ ...read, toks: ['g'] }, {}, 'READ', 'g 到首行');
  check({ ...read, cmd: '/' }, { finding: {} }, 'SEARCH', 'Enter 定位', 'Esc', '⌘/');
});

test('menus, prompts, prefixes and scrollable popups explain the next key and cancellation', () => {
  check({ mode: 'picker' }, {}, 'NEW', '字母', '↑ ↓', '打开选中项', 'Ctrl+R', 'Esc');
  check({ mode: 'flash' }, {}, 'FLASH', '卡片字母', 'Esc');
  check({ mode: 'confirm' }, {}, 'CONFIRM', 'y 确认', 'n Esc');
  check({ mode: 'cmd', cmd: ':' }, {}, 'COMMAND', '执行', 'Esc', '⌘/');
  check({ mode: 'cmd', cmd: ':', dirs: {} }, {}, 'COMMAND', 'Tab', '⌃n ⌃p', '⌃w', 'Enter 添加', 'Esc');
  check({ mode: 'cmd', cmd: '/' }, {}, 'FIND', '匹配卡片', 'Esc');
  check({ pop: 'set' }, {}, 'SET', '滚动', ':set', '关闭');
  check({ pop: 'ls' }, {}, 'LIST', '半页', ':b', '关闭');
  for (const key of ['g', 'z', '[', ']', 'd', 'm', "'", ' ']) {
    check({ toks: [key] }, {}, 'NORMAL', 'Esc 取消');
  }
  check({ pane: 'side', toks: ['z'] }, {}, 'NORMAL', '折叠');
  check({ help: true, mode: 'session' }, {}, 'HELP', '半页', '首尾', 'q Esc');
});

test('terminal and copy-mode hints preserve the applications’ own question mark', () => {
  const session = tool => ({ mode: 'session', view: { tool } });
  for (const tool of ['agent', 'nvim', 'yazi', 'config']) {
    const visible = check(session(tool), {}, tool.toUpperCase(), '⌘u', '⌘;', '⌘/ 帮助');
    assert.doesNotMatch(visible, /\? 帮助/);
  }
  check(session('agent'), {}, 'AGENT', '⇧Enter', '⌘e', '⌘y');
  check(session('nvim'), {}, 'NVIM', ':w', '⌘i', '⌘y');
  check(session('yazi'), {}, 'YAZI', '多选', '查找', '⌘e');
  check(session('config'), {}, 'CONFIG', ':wq', ':q!');
  check(session('agent'), { copying: true }, 'HISTORY', 'v 选择', 'y 复制', 'q Esc', '⌘/');
  check({ ...session('agent'), ctrlBackslash: true }, {}, 'AGENT', '⌃n 回画布');
});
