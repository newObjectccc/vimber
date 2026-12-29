import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { bytes, diskView, memoryView, recordMemory, trend } from '../src/resources.js';

test('volume reports user-available bytes, low space, a full disk and missing data', () => {
  const total = 500e9;
  assert.deepEqual(diskView({ total, available: 150e9 }),
    { total: '共 500 GB', free: '可用 150 GB', used: .7, level: 'normal', caption: '已用 70%' });
  assert.equal(diskView({ total, available: 450e9 }).caption, '已用 10%');
  assert.equal(diskView({ total, available: 8e9 }).level, 'low');
  assert.equal(diskView({ total, available: 4.5e9 }).level, 'critical');
  assert.equal(diskView({ total: 64e9, available: 8e9 }).level, 'normal');
  assert.equal(diskView({ total: 64e9, available: 2e9 }).level, 'low');
  assert.equal(diskView({ total: 64e9, available: 1e9 }).level, 'critical');
  assert.equal(diskView({ total, available: 0 }).free, '可用 0 B');
  for (const data of [null, {}, { total: 0, available: 0 }, { total, available: total + 1 }, { total, available: -1 }]) {
    assert.equal(diskView(data), null);
  }
  assert.equal(bytes(1.242e9), '1.24 GB');
  assert.equal(bytes(520e6), '520 MB');
  assert.equal(bytes(undefined), '—');
});

test('canvas excludes notes, documents and shelf, keeps duplicate sessions in stable order', () => {
  const cards = [
    { id: 'a', title: '工作', ws: 'one' },
    { id: 'n', kind: 'note' },
    { id: 'b', title: '工作', ws: 'two' },
    { id: 'd', kind: 'markdown' },
    { id: 's', archivedAt: 10 },
    { id: 'c', status: 'planned' },
    { id: 'e', status: 'exited' },
  ];
  const snaps = new Map([
    ['a', { memory: { bytes: 100e6, processes: 2 } }],
    ['b', { memory: { bytes: 900e6, processes: 1 } }],
    ['e', { dead: true }],
    ['s', { memory: { bytes: 1e9, processes: 1 } }],
  ]);
  const view = (fresh = true) => memoryView(cards, c => c.title, c => c.status, snaps, fresh);
  assert.deepEqual(view().rows.map(row => row.card.id), ['a', 'b', 'c', 'e']);
  assert.deepEqual(view().rows.map(row => row.value), ['100 MB', '900 MB', '待启动', '已退出']);
  assert.equal(view().total, '1 GB');
  assert.deepEqual(view().rows.slice(0, 2).map(r => r.label), ['one · 工作', 'two · 工作']);
  snaps.set('a', { memory: { bytes: 1.2e9, processes: 2, partial: true } });
  assert.equal(view().total, '≥2.1 GB');
  assert.equal(view().rows[0].value, '≥1.2 GB');
  snaps.set('a', { memory: { processes: 0, bytes: 0, partial: true } });
  assert.equal(view().rows[0].value, '—');
  assert.equal(view().total, '≥900 MB');
  assert.equal(view(false).total, '—');
  assert.equal(memoryView([], null, null, null, true).total, '暂无会话');
});

test('long matching titles get a visible project, agent or number prefix', () => {
  const cards = [{ id: 'a', agent: 'codex', ws: '/one/lib' }, { id: 'b', agent: 'droid', ws: '/two/lib' }];
  const labels = projects => memoryView(cards, () => '统一接口', () => 'planned', new Map(), true, projects)
    .rows.map(row => row.label);
  const projects = new Map([['/one/lib', 'atlas'], ['/two/lib', 'orbit']]);
  assert.deepEqual(labels(projects), ['atlas · 统一接口', 'orbit · 统一接口']);
  projects.set('/two/lib', 'atlas');
  assert.deepEqual(labels(projects), ['codex · 统一接口', 'droid · 统一接口']);
  cards[1].agent = 'codex';
  assert.deepEqual(labels(projects), ['#1 · 统一接口', '#2 · 统一接口']);
});

test('a sparkline stores only recent observations, with no bridging across missing samples', () => {
  const history = [];
  assert.equal(trend(history, 0, 200).path, 'M50.0 8.0');
  for (let i = 0; i < 100; i++) trend(history, i * 1000, 200);
  assert.equal(history.length, 31);
  assert.equal(history[0].at, 69000);
  assert.equal(trend(history, 99010, 500e6).y, '2.0');
  assert.equal(history.length, 31);
  for (let t = 99100; t <= 100000; t += 100) trend(history, t, 10e6);
  assert.equal(history.at(-1).at, 100000);
  assert.equal(trend(history, 120000, 100).path, 'M50.0 8.0');
  assert.equal(trend(history, 80000, 100).path, 'M50.0 8.0');
});

test('offscreen meters retain observations across scrolling, but not missing or restarted processes', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    card: { id: 'c' + i, startedAt: 0 }, memory: { bytes: i * 1e6, processes: 1 },
  }));
  let series = new Map();
  for (let t = 0; t <= 34000; t += 1000) series = recordMemory(series, rows, t);
  assert.equal(series.size, 1000);
  assert.equal(series.get('c999').history.length, 31);
  assert.equal(series.get('c999').history[0].at, 4000);
  series = recordMemory(series, rows, 34000);
  assert.equal(series.get('c999').history.length, 31);
  rows[0].card.startedAt++;
  rows[1].memory.partial = true;
  rows[2].memory = null;
  rows.pop();
  series = recordMemory(series, rows, 35000);
  assert.equal(series.get('c0').history.length, 1);
  assert.equal(series.get('c1').history.length, 1);
  assert.ok(!series.has('c2') && !series.has('c999'));
  rows[1].memory.partial = false;
  series = recordMemory(series, rows, 36000);
  assert.equal(series.get('c0').history.length, 2);
  assert.equal(series.get('c1').history.length, 1);
  assert.equal(series.get('c998').history.length, 31);
});
