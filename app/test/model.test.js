import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveStatus, freeSpot, nearest, order, previewLines, H, W } from '../src/model.js';
import { ansiToHtml, plain } from '../src/ansi.js';

const at = (id, x, y) => ({ id, x, y });
const grid = [at('a', 0, 0), at('b', 400, 0), at('c', 0, 300), at('d', 400, 320)];

test('spatial moves and reading order', () => {
  assert.equal(nearest(grid, 'a', 'l'), 'b');
  assert.equal(nearest(grid, 'a', 'j'), 'c');
  assert.equal(nearest(grid, 'a', 'h'), null);
  assert.deepEqual(order([...grid].reverse()).map(c => c.id), ['a', 'b', 'c', 'd']);
});

test('new cards do not overlap', () => {
  const spot = freeSpot(grid, 0, 0, 1);
  assert.ok(grid.every(c => Math.abs(c.x - spot.x) >= W || Math.abs(c.y - spot.y) >= H));
});

const now = 1_000_000;
const snap = over => ({ exists: true, dead: false, activity: now - 500, event: null, hook: null, eventAt: now - 5000, ...over });
const status = (agent, over, typed, screen = '', card = {}) => deriveStatus({ agent, prompted: true, ...card }, snap(over), now, screen, typed);

test('status from process state', () => {
  assert.equal(deriveStatus({ agent: 'claude' }, undefined, now, ''), 'saved');
  assert.equal(status('claude', { exists: false }), 'saved');
  assert.equal(status('claude', { dead: true }), 'exited');
});

test('status from hook events', () => {
  assert.equal(status('claude', { event: 'SessionStart' }), 'idle');
  assert.equal(status('claude', { event: 'UserPromptSubmit' }), 'working');
  assert.equal(status('droid', { event: 'PreToolUse', hook: { tool_name: 'AskUser' } }), 'waiting');
  assert.equal(status('droid', { event: 'Notification', hook: { notification_type: 'permission_prompt' } }), 'waiting');
  assert.equal(status('droid', { event: 'Notification', hook: { notification_type: 'idle_prompt' } }), 'idle');
  assert.equal(status('droid', { event: 'Notification', hook: { notification_type: 'idle_prompt' } }, {}, '', { prompted: false }), 'idle');
  assert.equal(status('claude', { event: 'Stop' }), 'done');
  assert.equal(status('pi', { event: 'Interrupted' }), 'interrupted');
  assert.equal(status('codex', { event: 'task_started' }, {}, 'Would you like to run the following command?'), 'waiting');
  assert.equal(status('codex', { event: 'task_complete' }), 'done');
});

test('answers and interrupts typed in the terminal', () => {
  const waiting = { event: 'PermissionRequest' };
  assert.equal(status('claude', waiting, { answeredAt: now - 1000 }), 'working');
  assert.equal(status('claude', waiting, { answeredAt: now - 9000 }), 'waiting');
  assert.equal(status('claude', { event: 'UserPromptSubmit', activity: now - 3000 }, { interruptedAt: now - 2500 }), 'interrupted');
  assert.equal(status('claude', { event: 'UserPromptSubmit', activity: now - 13000 }), 'working');
});

test('agents without hooks use screen activity', () => {
  assert.equal(status('opencode', {}), 'working');
  assert.equal(status('opencode', { activity: now - 8000 }), 'idle');
  assert.equal(status('opencode', { activity: now - 8000 }, {}, 'Proceed? (y/n)'), 'waiting');
});

test('startup prompts count as waiting', () => {
  assert.equal(status('codex', {}, {}, 'Hooks need review\n1 hook is new or changed.\n› 1. Review hooks'), 'waiting');
  assert.equal(status('droid', {}, {}, 'Trust this folder?\n> 1. Trust this folder\nEnter to confirm · Esc to exit\n\n'), 'waiting');
  assert.equal(status('codex', {}, {}, '› 1. Update now\n  2. Skip\n  enter continue · esc skip'), 'waiting');
  assert.equal(status('claude', { event: 'Stop' }, {}, 'Do you trust me?'), 'done');
});

test('codex screen covers what its transcript does not log', () => {
  assert.equal(status('codex', {}, {}, '• Working (3s • esc to interrupt)\n› '), 'working');
  assert.equal(status('codex', { event: 'task_complete' }, {}, '› 1. Switch\n  2. Keep\n  enter select · esc back   \n\n'), 'waiting');
  assert.equal(status('codex', { event: 'task_complete' }, {}, '• ok\n› Ask Codex to do anything'), 'done');
});

test('preview keeps content and drops frames', () => {
  const screen = '\x1b[1mhello\x1b[0m\n╭────╮\n│ > typed   │\n╰────╯\n\n  done';
  assert.deepEqual(previewLines(screen, 5, plain).map(plain), ['hello', ' > typed   ', '  done']);
});

test('ansi colors render and text stays escaped', () => {
  assert.equal(ansiToHtml('\x1b[31m<b>\x1b[0m & \x1b[38;2;1;2;3mx'), '<span style="color:#ff6188">&lt;b&gt;</span> &amp; <span style="color:rgb(1,2,3)">x</span>');
});
