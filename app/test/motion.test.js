import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travel } from '../src/motion.js';
import { drawRegion, previewCache, statusChip } from '../src/canvas-dom.js';
import { createHighlight, motionStyle, motionStyles } from '../src/motion-style.js';
import { parseConfig, parseValue } from '../src/config.js';
import { W, H, STEP } from '../src/model.js';
import { setColors } from '../src/ansi.js';

const origin = { ws: 'one', width: 1100, height: 740, x: 100, y: 110, scale: 1, id: 'a', cx: 0, cy: 0 };
const right = { ...origin, id: 'b', cx: W + STEP, x: origin.x - W - STEP };
const snap = { cursor: 0, camera: 0 };

test('motion presets share camera timing, bound repeats and tolerate older layouts', () => {
  assert.deepEqual(motionStyles.map(s => s.id), ['glide','spring','echo']);
  assert.equal(motionStyle(undefined), motionStyle('glide'));
  assert.equal(motionStyle('unknown'), motionStyle('glide'));
  assert.equal(new Set(motionStyles.map(s => s.ease)).size, 3);
  for (const style of motionStyles) {
    assert.deepEqual(travel(origin, right, Infinity, style), { camera:style.duration, cursor:style.duration });
    assert.deepEqual(travel(right, origin, 12, style), { camera:42, cursor:42 });
    assert.deepEqual(travel(origin, { ...right, ws:'another' }, 180, style), snap);
    const far = travel(origin, { ...right, x:-12000, cx:12000 }, Infinity, style);
    assert.ok(far.arrival && far.camera === far.cursor && far.camera <= 210);
  }
});

test('highlights follow direction, cancel on reversal and skip repeat or a stationary cursor', () => {
  const runs = [];
  const frame = { dataset:{}, children:['rim','a','b'].map(name => ({
    animate(frames, options) {
      const effect = { name, frames, options, cancel() { this.stopped = true; } };
      runs.push(effect);
      return effect;
    },
  })) };
  const fx = createHighlight(frame);
  fx.play(motionStyle(), 1, 0, 136);
  assert.equal(frame.dataset.effect, 'glide-x');
  assert.match(runs[0].frames[0].transform, /translateX\(-/);
  fx.play(motionStyle(), 0, -244, 136);
  assert.equal(frame.dataset.effect, 'glide-y');
  assert.ok(runs.slice(0,2).every(r => r.stopped));
  assert.match(runs.at(-1).frames[0].transform, /translateY\(90%/);
  fx.play(motionStyle('spring'), -380, 0, 174);
  assert.equal(frame.dataset.effect, 'spring');
  assert.deepEqual(runs.slice(-3).map(r => r.name), ['rim','a','b']);
  fx.play(motionStyle('echo'), -380, 0, 116);
  assert.equal(frame.dataset.effect, 'echo');
  const normal = runs.slice(-2);
  assert.match(normal[0].frames[1].transform, /translate\(4.5%,0%\)/);
  fx.play(motionStyle('echo'), 380, 0, 116, 3);
  const slow = runs.slice(-2);
  assert.equal(slow[1].options.duration, normal[1].options.duration * 3);
  const count = runs.length;
  fx.play(motionStyle('echo'), 380, 0, 42);
  fx.play(motionStyle('spring'), 0, 0, 174);
  assert.equal(runs.length, count);
  assert.ok(runs.every(r => r.stopped));
  assert.ok(runs.every(r => r.frames.every(f => Object.keys(f).every(k => ['offset','transform','opacity'].includes(k)))));
});

test('status chips distinguish outcomes while preserving detail and passive labels', () => {
  for (const [status,mark] of [['waiting','!'],['error','×'],['blocked','×'],['done','✓'],['working',''],['starting','']]) {
    const html = statusChip(status, '● 任务 &lt;1&gt;');
    assert.ok(html.includes('aria-hidden="true">' + mark + '</span>'));
    assert.ok(html.includes('>任务 &lt;1&gt;</span>'));
  }
  for (const status of ['saved','planned','note','idle','interrupted']) assert.equal(statusChip(status, '◌ 休眠'), '◌ 休眠');
});

test('a viewport contains its edges and the incoming row in every direction, at any zoom', () => {
  for (const s of [.25, .5, 1]) {
    const cam = { x: -800, y: 1352, s }, size = { width: 968, height: 731 };
    const visible = drawRegion(cam, size);
    const w = size.width / (2 * s), h = size.height / (2 * s);
    assert.ok(visible({ x: cam.x - w - W * 2 - STEP, y: cam.y - h - H * 2 - STEP }));
    assert.ok(visible({ x: cam.x + w + W + STEP, y: cam.y + h + H + STEP }));
    assert.ok(!visible({ x: cam.x + w + W * 2, y: cam.y }));
    assert.ok(!visible({ x: cam.x, y: cam.y - h - H * 3 }));
  }
});

test('first paint, missing focus, project switches, resize and extreme zoom snap to their destinations', () => {
  assert.deepEqual(travel(null, origin, Infinity), snap);
  for (const overrides of [{ ws: 'two' }, { width: 880 }, { height: 700 }, { id: undefined }, { scale: .1 }]) {
    assert.deepEqual(travel(origin, { ...right, ...overrides }, 80), snap);
  }
});

test('the camera and focus ring use the same timing at the viewport edge, shorter during repeat', () => {
  assert.deepEqual(travel(origin, right, Infinity), { camera: 136, cursor: 136 });
  assert.deepEqual(travel(origin, right, 60), { camera: 66, cursor: 66 });
  assert.deepEqual(travel(right, origin, 10), { camera: 42, cursor: 42 });
  assert.deepEqual(travel(origin, { ...origin, cy: H + STEP, id: 'c' }, 0), { camera: 42, cursor: 42 });
  assert.equal(travel(origin, { ...origin, scale: .5 }, 50).camera, 180);
  assert.equal(travel(origin, { ...right, cx: (W + STEP) * 2 }, 50).cursor, 55);
});

test('a sparse board still moves the ring across visible horizontal, vertical and diagonal gaps', () => {
  for (const [cx, cy] of [[850, 0], [0, 470], [-800, 450]]) {
    const target = { ...origin, id: 'far', cx, cy };
    const timing = travel(origin, target, Infinity);
    assert.ok(timing.cursor > 136 && timing.cursor <= 210);
    assert.equal(timing.camera, timing.cursor);
    assert.equal(timing.arrival, undefined);
    assert.deepEqual(travel(target, origin, 1), { camera: 42, cursor: 42 });
  }
});

test('multi-screen jumps keep the original screen-space focus and bound camera movement to the destination', () => {
  for (const [cx, cy] of [[10000, 0], [0, -7000], [-8000, 4000]]) {
    const start = { ...origin, scale: .5 };
    const target = { ...start, id: 'far', cx, cy, x: start.x - cx / 2, y: start.y - cy / 2 };
    const { camera, cursor, arrival } = travel(start, target, Infinity);
    assert.equal(camera, 210);
    assert.equal(cursor, camera);
    const dx = arrival.x - target.x, dy = arrival.y - target.y;
    assert.ok(Math.hypot(dx, dy) <= 180.001 && dx * cx + dy * cy > 0);
    assert.equal(arrival.x + arrival.cx * target.scale, start.x);
    assert.equal(arrival.y + arrival.cy * target.scale, start.y);
    assert.equal(travel(target, start, 25).cursor, 42);
  }
});

test('the focus ring and camera shorten together when a card changes its own position', () => {
  assert.deepEqual(travel(origin, { ...right, id: 'a' }, 20), { camera: 42, cursor: 42 });
});

test('motion follows the system or turns off, with invalid settings leaving the previous value intact', () => {
  assert.deepEqual(parseValue('motion', 'auto'), { value: 'auto' });
  assert.deepEqual(parseValue('motion', 'off'), { value: 'off' });
  const { values, errors } = parseConfig([{ file: 'config', line: 3, text: 'motion always' }], { motion: 'off' });
  assert.equal(values.motion, 'off');
  assert.match(errors[0], /auto.*off/);
});

test('new previews and palette changes invalidate the cached terminal body', () => {
  const previews = previewCache(), card = { preview: ['<one>'] };
  assert.match(previews.get(card), /&lt;one&gt;/);
  card.preview = ['\x1b[31mtwo\x1b[0m'];
  assert.match(previews.get(card), /two/);
  try {
    setColors({ color1: '#123abc' });
    previews.reset();
    assert.match(previews.get(card), /#123abc/);
  } finally {
    setColors({});
  }
});
