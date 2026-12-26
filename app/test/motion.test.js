import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travel } from '../src/motion.js';
import { drawRegion, previewCache } from '../src/canvas-dom.js';
import { parseConfig, parseValue } from '../src/config.js';
import { W, H, STEP } from '../src/model.js';
import { setColors } from '../src/ansi.js';

const origin = { ws: 'one', width: 1100, height: 740, x: 100, y: 110, scale: 1, id: 'a', cx: 0, cy: 0 };
const right = { ...origin, id: 'b', cx: W + STEP, x: origin.x - W - STEP };
const snap = { cursor: 0, camera: 0 };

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

test('first paint, project switches, resize and distant camera jumps snap to their destinations', () => {
  assert.deepEqual(travel(null, origin, Infinity), snap);
  for (const overrides of [{ ws: 'two' }, { width: 880 }, { height: 700 }, { x: 2000 }, { y: -600 }, { scale: .1 }]) {
    assert.deepEqual(travel(origin, { ...right, ...overrides }, 80), snap);
  }
});

test('the camera and focus ring use the same timing at the viewport edge, shorter during repeat', () => {
  assert.deepEqual(travel(origin, right, Infinity), { camera: 136, cursor: 136 });
  assert.deepEqual(travel(origin, right, 60), { camera: 66, cursor: 66 });
  assert.deepEqual(travel(right, origin, 10), { camera: 42, cursor: 42 });
  assert.deepEqual(travel(origin, { ...origin, cy: H + STEP, id: 'c' }, 0), { camera: 42, cursor: 42 });
  assert.equal(travel(origin, { ...origin, scale: .5 }, 50).camera, 180);
  assert.equal(travel(origin, { ...right, cx: (W + STEP) * 2 }, 50).cursor, 0);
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
