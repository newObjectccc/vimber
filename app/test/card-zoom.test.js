import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cardFrame, positionZoom, zoomHeader, zoomTransform } from '../src/card-zoom.js';
import { W, H } from '../src/model.js';
import { guide } from '../src/keys.js';

const camera = Object.freeze({ x: 110, y: 55, s: 1 });
const center = Object.freeze({ x: camera.x - W / 2, y: camera.y - H / 2 });

test('on-canvas terminal is centered on its card and keeps a readable size at overview zoom', () => {
  const bounds = { width: 1300, height: 856 };
  const frame = cardFrame(center, camera, bounds);
  const overview = cardFrame(center, { ...camera, s: .25 }, bounds);
  assert.ok(Math.abs(frame.x + frame.w / 2 - bounds.width / 2) < 1);
  assert.ok(Math.abs(frame.y + frame.h / 2 - bounds.height / 2) < 1);
  assert.ok(frame.w > W && frame.h > H);
  assert.deepEqual([frame.x, frame.y, frame.w, frame.h], [overview.x, overview.y, overview.w, overview.h]);
  assert.deepEqual(frame.source, { x:(bounds.width - W) / 2, y:(bounds.height - H) / 2, w:W, h:H });
  assert.equal(overview.source.w, W / 4);
  assert.equal(overview.source.h, H / 4);
});

test('frame and close controls stay inside the canvas for edge, offscreen and very small cards', () => {
  for (const [width, height] of [[390, 340], [600, 511], [1024, 620], [2490, 1300]]) {
    for (const s of [.01, .5, 1]) for (const x of [-5000, 0, 5000]) for (const y of [-5000, 0, 5000]) {
      const frame = cardFrame({ x, y }, { ...camera, s }, { width, height });
      assert.ok(frame.x >= 0 && frame.y > 28 && frame.w > 0 && frame.h > 0);
      assert.ok(frame.x + frame.w <= width && frame.y + frame.h <= height);
      if (frame.source) assert.ok(Object.values(frame.source).every(Number.isFinite));
    }
  }
});

test('zoom uses the exact projected edge, including a partially visible card at fractional scale', () => {
  const bounds = { width: 1033, height: 671 };
  const cam = { x: 0, y: 0, s: .625 };
  const frame = cardFrame({ x:-900, y:-512 }, cam, bounds);
  assert.deepEqual(frame.source, { x:-46, y:15.5, w:212.5, h:127.5 });
  assert.equal(zoomTransform(frame, 0), `translate(-60px,-52.5px) scale(${212.5 / frame.w},${127.5 / frame.h})`);
  assert.equal(zoomTransform(frame, 1), 'translate(0px,0px) scale(1,1)');
  assert.match(zoomTransform(frame, .5), /^translate\(-30px,-26\.25px\)/);
  assert.equal(cardFrame({ x:5000, y:0 }, cam, bounds).source, null);
  assert.equal(cardFrame(center, cam, { width:0, height:0 }).source, null);
});

test('the note editor accounts for the sidebar; the terminal is relative to the canvas', () => {
  const props = new Map();
  const host = { style: { getPropertyValue: key => props.get(key), setProperty: (key, v) => props.set(key, v) } };
  const bounds = { width: 1200, height: 840, left: 250, top: 0 };
  positionZoom(host, center, camera, bounds);
  const x = parseFloat(props.get('--zoom-left')), y = props.get('--zoom-top');
  positionZoom(host, center, camera, bounds, true);
  assert.equal(parseFloat(props.get('--zoom-left')), x + 250);
  assert.equal(props.get('--zoom-top'), y);
  const header = zoomHeader('会话"><script>', '<CLI>', '');
  assert.doesNotMatch(header, /<script>|<CLI>/);
  assert.match(header, /&lt;CLI&gt;/);
  assert.match(header, /data-zoom="close"/);
});

test('the zoom shortcut is visible on individual cards; terminal keys remain distinct from canvas keys', () => {
  const normal = { mode: 'normal', pane: 'canvas', toks: [] };
  const hints = opts => guide(normal, { hasWorkspace: true, hasCards: true, ...opts }).keys.map(([key]) => key);
  for (const opts of [{}, { note: true }, { markdown: true }, { plan: true }]) {
    assert.ok(hints(opts).includes('Z'));
  }
  assert.ok(!hints({ cover: true }).includes('Z'));
  const terminal = guide({ ...normal, mode: 'session', view: { tool: 'agent', inCard: true } }, { agent: 'codex' });
  assert.ok(terminal.keys.some(([key, action]) => key === '⌘;' && action === '收起卡片'));
  assert.ok(!terminal.keys.some(([key]) => key === 'Z'));
});
