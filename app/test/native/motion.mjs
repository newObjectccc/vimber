// From app/: node test/native/motion.mjs ./src-tauri/target/release/vim-canvas 96 [glide|spring|echo] [active]
// No external agents or user data. Timings are diagnostics, not CI thresholds.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { motionStyle } from '../../src/motion-style.js';

export function board(path, count) {
  const cards = Array.from({ length: count }, (_, i) => ({
    id: 's' + i, ws: path, agent: 'local', title: '预览与回归 · ' + (i + 1), named: true,
    x: (i % 12) * 380, y: Math.floor(i / 12) * 244, startedAt: 100,
    preview: Array.from({ length: 12 }, (_, j) => '  \x1b[32m✓\x1b[0m  tests/canvas.test.ts  检查第 ' + (j + 1) + ' 项'),
  }));
  return { workspaces: [{ name: 'atlas', path, color: '#fc9867' }], ws: path, cards, cur: 's0', alpha: 3 };
}

export async function benchmark(active = false) {
  const { state, statuses } = window.__vc;
  if (active) {
    // Synthetic status load for the visible cards. Do not spawn processes.
    const pattern = ['working','working','waiting','error','done','working'];
    statuses.get = id => pattern[Number(id.slice(1)) % pattern.length];
    window.dispatchEvent(new Event('resize'));
  }
  const nextFrame = () => new Promise(resolve => {
    const id = requestAnimationFrame(t => { clearTimeout(timeout); resolve(t); });
    const timeout = setTimeout(() => { cancelAnimationFrame(id); resolve(null); }, 1200);
  });
  const wait = n => new Promise(resolve => setTimeout(resolve, n));
  const key = k => document.body.dispatchEvent(new KeyboardEvent('keydown', {
    key: k, code: 'Key' + k.toUpperCase(), bubbles: true, cancelable: true,
  }));
  const metrics = values => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const p = q => +sorted[Math.ceil(sorted.length * q) - 1].toFixed(2);
    return { samples: values.length, p50: p(.5), p95: p(.95), max: p(1),
      mean: +(values.reduce((s, v) => s + v, 0) / values.length).toFixed(2) };
  };
  const info = { count: state.cards.length, style:state.motionStyle, active, viewport: [innerWidth, innerHeight], hidden: document.hidden,
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches };
  const journey = 'lllllljjjhhhhhhkkk'.repeat(4);
  for (const k of 'lljjhhkk') key(k);
  await wait(300);
  let raf = !document.hidden && (await nextFrame()) !== null;
  const delays = [], intervals = [], idle = [];
  let last;
  if (raf) for (let i = 0; i < 16; i++) {
    const t = await nextFrame();
    if (t === null) { raf = false; break; }
    if (last) idle.push(t - last);
    last = t;
  }
  const observer = new MutationObserver(() => {});
  observer.observe(document.getElementById('win'), { childList: true, subtree: true, attributes: true });
  let writes = 0, removed = 0, expected = 0;
  for (const k of journey) {
    if (raf) {
      const t = await nextFrame();
      if (t === null) raf = false;
      else intervals.push(t - last);
      last = t;
    }
    const start = performance.now();
    key(k);
    // Include synchronous style/layout. The independent rAF series also sees paint.
    const el = document.querySelector('#world .card.cur');
    el.getBoundingClientRect();
    delays.push(performance.now() - start);
    expected += { h: -1, j: 12, k: -12, l: 1 }[k];
    if (state.cur !== 's' + expected || el.dataset.id !== state.cur) throw Error('missed ' + k + ' at ' + expected);
    for (const change of observer.takeRecords()) {
      writes++;
      removed += change.removedNodes.length;
    }
  }
  observer.disconnect();
  if (raf) {
    const end = await nextFrame();
    if (end === null) raf = false;
    else intervals.push(end - last);
  }
  const result = { ...info, hiddenAtEnd: document.hidden, keys: journey.length, writes, removed,
    keyLayoutMs: metrics(delays), frameMs: raf ? metrics(intervals) : null, idleMs: raf ? metrics(idle) : null,
    above25ms: raf ? intervals.filter(t => t > 25).length : null };
  // Allow the same script to measure builds predating the ring. All checks
  // below are outside the timing window.
  const ring = document.getElementById('cursor');
  if (ring) {
    const selected = () => document.querySelector('#world .card.cur');
    const aligned = () => {
      const a = ring.getBoundingClientRect(), b = selected().getBoundingClientRect();
      return !ring.hidden && b.width > 0 && ['x','y','width','height'].every(k => Math.abs(a[k] - b[k]) < 1);
    };
    if (removed) throw Error('navigation replaced ' + removed + ' nodes');
    for (const k of 'llhjkh') key(k);
    key('Enter');
    if (window.__vc.reader.card?.id !== 's0') throw Error('reader saw a stale selection');
    key('q');
    const world = document.getElementById('world');
    const frames = [], layouts = [], settled = [];
    // An occluded browser may schedule the first paint well after keydown.
    // Keep a hard failure bound, but wait on the real animation clock.
    const settle = async () => {
      const animations = [...ring.getAnimations(), ...world.getAnimations()];
      if (!animations.length) return;
      await Promise.race([Promise.allSettled(animations.map(a => a.finished)), wait(1200)]);
      if (animations.some(a => a.playState === 'running')) throw Error('animation did not finish');
    };
    let animated = 0, peakVisible = 0;
    // Exercise both a large pan and the reverse path. The logical target
    // must update synchronously even though the ring is still in flight.
    for (const keys of ['G', 'gg', 'G', 'gg']) {
      const expected = keys === 'G' ? state.cards.at(-1).id : 's0';
      const start = performance.now();
      for (const k of keys) key(k);
      if (state.cur !== expected || selected()?.dataset.id !== expected) throw Error('long jump lost selection');
      ring.getBoundingClientRect();
      layouts.push(performance.now() - start);
      if (ring.getAnimations().length && world.getAnimations().length) animated++;
      const finished = settle().then(() => settled.push(performance.now() - start));
      peakVisible = Math.max(peakVisible, world.querySelectorAll('.card:not([hidden])').length);
      if (raf) {
        let t = await nextFrame();
        while (t !== null && performance.now() - start < 250) {
          const next = await nextFrame();
          if (next !== null) frames.push(next - t);
          t = next;
        }
      }
      await finished;
      await wait(Math.max(0, 270 - (performance.now() - start)));
      if (!aligned()) throw Error('long jump did not settle on ' + expected);
    }
    result.longJumps = { animated, peakVisible, keyLayoutMs: metrics(layouts), frameMs: metrics(frames), settleMs: metrics(settled) };
    if (raf && !info.reduced && !document.hidden && animated !== 4) throw Error('distant jumps missing transitions');
    key('G'); key('g'); key('g');
    await settle();
    if (state.cur !== 's0' || !aligned()) throw Error('immediate reversal lost the current card');
    key('l');
    await settle();
    if (state.cur !== 's1' || !aligned()) throw Error('focus ring did not settle');
    key('h'); key('j');
    window.dispatchEvent(new Event('blur'));
    await wait(150);
    result.finalCard = state.cur;
  }
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const binary = resolve(process.argv[2] || 'src-tauri/target/release/vim-canvas');
  if (!readFileSync(binary).includes('VIM_CANVAS_E2E')) throw Error('Use a local e2e build');
  const count = Number(process.argv[3] || 96);
  if (!Number.isInteger(count) || count < 48 || count > 1000) throw Error('Expected 48–1000 cards');
  const style = motionStyle(process.argv[4]);
  if (process.argv[4] && style.id !== process.argv[4]) throw Error('Unknown motion style');
  const home = mkdtempSync(join(tmpdir(), 'vc-motion-')), project = join(home, 'atlas');
  const env = { PATH: process.env.PATH, HOME: home, USER: process.env.USER, SHELL: '/bin/zsh', LANG: 'en_US.UTF-8',
    VIM_CANVAS_HOME: home, VIM_CANVAS_SOCKET: 'motion-' + randomUUID(), VIM_CANVAS_E2E: join(home, 'drive.js') };
  let child;
  try {
    mkdirSync(project);
    writeFileSync(join(home, 'state.json'), JSON.stringify({ ...board(project, count), motionStyle:style.id }));
    writeFileSync(join(home, 'config'), 'background_opacity 1\nbackground_blur 0\n');
    writeFileSync(join(home, '.zshenv'), 'export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"\n');
    async function drive(run, active) {
      while (!window.__vc?.ready) await new Promise(r => setTimeout(r, 25));
      let line;
      try { line = JSON.stringify(await run(active)); } catch (e) { line = 'FAIL ' + e.message; }
      await window.__vc.invoke('e2e_log', { line });
    }
    writeFileSync(env.VIM_CANVAS_E2E, '(' + drive + ')(' + benchmark + ',' + (process.argv[5] === 'active') + ')');
    child = spawn(binary, { cwd: home, env, stdio: ['ignore', 'ignore', 'inherit'] });
    const log = join(home, 'e2e.log');
    let line = '';
    for (let i = 0; i < 650; i++) {
      await delay(100);
      if (child.exitCode !== null || child.signalCode) throw Error('app exited');
      line = existsSync(log) ? readFileSync(log, 'utf8').trim() : '';
      if (line) break;
    }
    if (!line || line.startsWith('FAIL')) throw Error(line || 'timeout in native benchmark');
    const result = JSON.parse(line);
    if (result.finalCard) {
      const read = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'));
      for (let i = 0; i < 60 && read().cur !== result.finalCard; i++) await delay(25);
      if (result.finalCard !== 's12' || read().cur !== result.finalCard) throw Error('did not save the last active card');
    }
    console.log(JSON.stringify(result));
  } finally {
    if (child && child.exitCode === null && !child.signalCode) child.kill();
    rmSync(home, { recursive: true, force: true });
  }
}
