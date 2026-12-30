// From app/ run node test/native/sidebar-scale.mjs path/to/e2e/vim-canvas [evidence-dir]
// Set VC_SINGLE_PROJECT=1 to put all sessions in one project.
// Real WKWebView, private home. Planned sessions never spawn an agent or a shell.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

async function drive(screenshots) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const $ = selector => document.querySelector(selector);
  const check = (value, reason) => { if (!value) throw Error(reason); };
  const until = async (test, hint) => {
    for (let i = 0; i < 200; i++) {
      if (test()) return;
      await wait(50);
    }
    throw Error('timeout ' + hint);
  };
  const key = (...keys) => {
    for (const stroke of keys) {
      const k = stroke.split('+').at(-1);
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {
        key: k, ctrlKey: stroke.startsWith('Ctrl+'), shiftKey: k === 'G', bubbles: true, cancelable: true,
      }));
    }
  };
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log', { line });
  try {
    await until(() => window.__vc?.ready, 'app');
    const { state, rt, plugins, term, invoke } = window.__vc;
    check(plugins.host.home.includes('vc-sidebar-'), 'private profile required');
    const shot = async name => {
      if (!screenshots) return;
      await wait(210);
      await invoke('e2e_snapshot', { path: screenshots + '/sidebar-' + name + '.png' });
    };
    const side = $('#side'), memory = $('#memory-list');
    const meters = () => memory.querySelectorAll('[data-memory-card]').length;
    const selected = () => side.querySelector('.row.sel');
    const within = (row, list) => {
      if (!row) return false;
      const box = row.getBoundingClientRect(), view = list.getBoundingClientRect();
      const head = row.closest('.side-cards')?.previousElementSibling;
      const filters = row.closest('.side-group') && $('.side-filters').getBoundingClientRect();
      const start = Math.max(view.top, head?.getBoundingClientRect().bottom || 0, filters?.bottom || 0);
      return box.top >= start - .5 && box.bottom <= view.bottom + .5;
    };
    const checkFocus = () => {
      check(within(selected(), side), 'sidebar lost ' + rt.sideKey);
      if (!selected().dataset.sideCard) return;
      check(selected().dataset.sideCard === rt.sideKey && state.cur === rt.sideKey, 'wrong session ' + rt.sideKey);
      const meter = memory.querySelector('[aria-current]');
      check(meter?.dataset.memoryCard === state.cur && within(meter, memory), 'meter lost ' + state.cur);
    };
    check(state.cards.length === 1000 && plugins.registry.active.length === 12, 'incomplete fixture');
    check($('#memory-count').textContent === '1000', 'incomplete memory count');
    const bars = (lists = [side, memory]) => {
      check(lists.every(el => el.scrollHeight > el.clientHeight), 'all lists should scroll');
      const measured = lists.map(el => {
        const css = getComputedStyle(el);
        // The help panel has a border on both sides, unlike the sidebar lists.
        const gutter = el.offsetWidth - el.clientWidth - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth);
        return { style: css.scrollbarWidth, gutter, right: el.getBoundingClientRect().right };
      });
      const [a, b] = measured;
      check(measured.every(bar => bar.style === a.style && bar.gutter === a.gutter),
        'unequal scrollbar widths ' + JSON.stringify(measured));
      check(Math.abs(a.right - b.right) < .5, 'sidebar scrollbar right edges misaligned');
      return measured;
    };
    check(within($('#disk-usage'), $('#sidebar')), 'disk not visible');
    key('?');
    const help = $('#pop.help');
    check(help, 'help panel did not open');
    await shot('help');
    const result = { viewport: [innerWidth, innerHeight], plugins: plugins.registry.active.length,
      bars: bars([side, memory, help]), projects: state.workspaces.length, sessions: state.cards.length };
    key('Escape');
    key('Ctrl+h');
    const initialMeters = [...memory.querySelectorAll('[data-memory-card]')];
    const ms = [];
    for (let i = 0; i < 104; i++) {
      const previous = rt.sideKey, start = performance.now();
      key('j');
      selected()?.getBoundingClientRect();
      if (i >= 4) ms.push(performance.now() - start);
      check(previous !== rt.sideKey, 'missed key at '+i+' · '+previous+' · '+rt.pane+' · '+rt.mode);
      checkFocus();
    }
    ms.sort((a,b) => a-b);
    result.keyToLayoutMs = { p50: ms[49], p95: ms[94], max: ms.at(-1) };
    result.mounted = { sidebar: side.querySelectorAll('.row').length, memory: meters() };
    result.reusedMeters = initialMeters.filter(el => memory.contains(el)).length;
    key('G');
    checkFocus();
    check(rt.sideKey === 'c999', 'last row');
    await shot('last');
    side.scrollTop = Math.round(side.scrollHeight / 2);
    memory.scrollTop = Math.round(memory.scrollHeight / 2);
    const before = [side.scrollTop, memory.scrollTop];
    // A real app poll rebuilds titles, badges and the sidebar model.
    state.cards[999].title = '回归结束 · 1000';
    await until(() => $('#status')?.textContent.includes('回归结束') || document.body.innerText.includes('回归结束'), 'poll');
    result.scroll = { before, after: [side.scrollTop, memory.scrollTop] };
    check(result.mounted.sidebar < 220 && result.mounted.memory <= 20, 'offscreen rows still mounted');
    check(result.reusedMeters > 0 && result.reusedMeters === result.mounted.memory, 'meter nodes replaced');
    check(before[0] === side.scrollTop && before[1] === memory.scrollTop, 'poll stole scroll position');
    await shot('browse');
    // A change of UI scale moves a deep row by thousands of pixels. Both
    // lists should keep the user’s place, even with c999 still selected.
    const visible = (list, attr) => [...list.querySelectorAll('[' + attr + ']')].filter(el => within(el, list));
    const card = visible(side, 'data-side-card')[2].dataset.sideCard;
    const win = $('#win');
    const scale = async value => {
      win.style.setProperty('--ui-size', value);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };
    for (const size of ['18px', '12px', '']) {
      await scale(size);
      check(within(memory.querySelector('[data-memory-card="c501"]'), memory), 'lost meter on resize ' + size);
      check(within(side.querySelector('[data-side-card="' + card + '"]'), side), 'lost row on resize ' + size);
    }
    for (const width of [200, 320, 480, 250]) {
      win.style.setProperty('--preferred-side-width', width + 'px');
      await scale('');
      bars();
      const expected = Math.min(width, innerWidth - 600);
      check(side.offsetWidth === expected && $('#canvas').offsetLeft === expected, 'sidebar and canvas width ' + width);
      check([side, $('.side-filters'), $('#resources')].every(el => el.scrollWidth <= el.clientWidth), 'overflow at ' + width);
      check(within(memory.querySelector('[data-memory-card="c501"]'), memory), 'lost meter at width ' + width);
      check(within(side.querySelector('[data-side-card="' + card + '"]'), side), 'lost row at width ' + width);
      if (width !== 250) await shot('width-' + width);
    }
    win.style.removeProperty('--preferred-side-width');
    result.resize = { retained: [card, 'c501'], widths:[200,320,480,250] };
    key('m');
    check($('#side-menu').open && $('.side-menu-title').textContent.includes('回归结束'), 'wrong menu target');
    key('Escape');
    key('k');
    checkFocus();
    key('Ctrl+u');
    checkFocus();
    check(rt.sideKey !== 'c998', 'half page did not move');
    key('Ctrl+d');
    checkFocus();
    check(rt.sideKey === 'c998', 'half page did not reverse');
    key('h', 'z', 'a');
    check(state.folded[state.ws] && selected()?.classList.contains('ws'), 'fold lost project');
    key('z', 'a', 'j');
    checkFocus();
    check(rt.sideKey === state.cards.find(c => c.ws === state.ws).id, 'first row after unfolding');
    key('g', 'g');
    checkFocus();
    check(selected().dataset.plugin === 'work-station', 'first plugin');
    await shot('plugins');
    key('G');
    for (const size of ['18px', '12px', '']) {
      await scale(size);
      checkFocus();
    }
    result.resize.followed = rt.sideKey;
    memory.scrollTop = Math.floor(memory.scrollHeight / 2);
    await until(() => [...memory.querySelectorAll('button')].some(el => within(el, memory)), 'recycled meter');
    const target = [...memory.querySelectorAll('button')].find(el => within(el, memory));
    // Remember the session before clicking. The button may be reused as the list moves.
    const id = target.dataset.memoryCard;
    check(/^c50\d$/.test(id), 'wrong meter range');
    target.click();
    const current = side.querySelector('.row.on[data-side-card]');
    check(state.cur === id && current?.dataset.sideCard === id && within(current, side) &&
      memory.querySelector('[aria-current]')?.dataset.memoryCard === id,
      'memory click did not locate the right card');
    const neighbor = [...side.querySelectorAll('[data-side-card]')].find(el =>
      el.dataset.sideCard !== state.cur && within(el, side));
    const neighborId = neighbor.dataset.sideCard;
    neighbor.click();
    check(state.cur === neighborId && !term.target, 'click on recycled row');
    check(within($('#disk-usage'), $('#sidebar')), 'disk clipped');
    key('Ctrl+h', 'G');
    checkFocus();
    check(within($('.side-filters'), side), 'filters scrolled away');
    key('f', 'Escape');
    check(!$('#side-menu').open, 'filter menu did not close');
    checkFocus();
    key('f');
    const status = name => $('#side-menu [data-action="'+name+'"]');
    check(status('planned').querySelector('b').textContent === '1000', 'offscreen results missing');
    status('planned').click();
    checkFocus();
    check(rt.sideKey === 'c999' && side.querySelectorAll('.row').length < 220, 'filtered list lost window or identity');
    key('f');
    status('running').click();
    check(!side.querySelector('.side-group') && within($('.side-filter-empty button'), side), 'empty result has no visible reset');
    key('d');
    check(!rt.confirm && !rt.sideKey && state.cur === 'c999', 'empty result targeted hidden card');
    $('.side-filter-empty button').click();
    key('Ctrl+h');
    checkFocus();
    check(rt.sideKey === 'c999' && state.cards.length === 1000, 'reset lost original session');
    result.filters = { planned: 1000, empty: true, restored: rt.sideKey };
    await log(JSON.stringify(result));
  } catch (e) {
    await log('FAIL ' + String(e) + ' ' + e.stack);
  }
}

const binary = resolve(process.argv[2] || 'src-tauri/target/debug/vim-canvas');
if (!readFileSync(binary).includes('VIM_CANVAS_E2E')) throw Error('Use a local e2e build');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'vc-sidebar-')));
const shots = process.argv[3] && resolve(process.argv[3]);
const write = (name, value) => writeFileSync(join(home, name), typeof value === 'string' ? value : JSON.stringify(value));
const env = { PATH: process.env.PATH, HOME: home, USER: process.env.USER, SHELL: '/bin/zsh', LANG: 'en_US.UTF-8',
  VIM_CANVAS_HOME: home, VIM_CANVAS_SOCKET: 'sidebar-' + randomUUID(), VIM_CANVAS_E2E: join(home, 'test.js') };
let child;
try {
  if (shots) mkdirSync(shots, { recursive: true });
  const perProject = process.env.VC_SINGLE_PROJECT === '1' ? 1000 : 20;
  const workspaces = Array.from({ length: 1000 / perProject }, (_, i) => {
    const name = 'project-' + String(i + 1).padStart(2, '0'), path = join(home, name);
    mkdirSync(path);
    return { name, path, color: ['#a9dc76', '#fc9867', '#ab9df2'][i % 3] };
  });
  const cards = Array.from({ length: 1000 }, (_, i) => ({
    id: 'c' + i, ws: workspaces[Math.floor(i / perProject)].path,
    title: ['键盘导航', '长列表与小窗口', '回归验证', '同步会话状态'][i % 4] + ' · ' + (i + 1),
    agent: ['codex', 'claude', 'grok', 'droid'][i % 4], named: true, planned: true,
    x: (i % 4) * 380, y: Math.floor(i % perProject / 4) * 240,
  }));
  write('state.json', { workspaces, ws: workspaces[0].path, cur: 'c0', cards, alpha: 3 });
  write('config', 'background_opacity 1\nbackground_blur 0\n');
  write('.zshenv', 'export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"\n');
  mkdirSync(join(home, 'plugins'));
  for (let i = 1; i <= 10; i++) write('plugins/view-' + i + '.json', {
    extends: 'work-station@0.1', id: 'view-' + i, version: '0.1', command: 'view' + i,
    view: { title: '自定义视图 ' + i }, keys: { open: null }, opts: { sources: [] },
  });
  write('test.js', '(' + drive + ')(' + JSON.stringify(shots || null) + ')');
  child = spawn(binary, { cwd: home, env, stdio: ['ignore', 'ignore', 'inherit'] });
  const log = join(home, 'e2e.log');
  for (let i = 0; i < 500 && !existsSync(log); i++) {
    if (child.exitCode !== null || child.signalCode) throw Error('app exited');
    await delay(100);
  }
  const result = existsSync(log) && readFileSync(log, 'utf8').trim();
  if (!result || result.startsWith('FAIL')) throw Error(result || 'timeout');
  console.log(JSON.stringify(JSON.parse(result)));
} finally {
  if (child && child.exitCode === null && !child.signalCode) child.kill();
  rmSync(home, { recursive: true, force: true });
}
