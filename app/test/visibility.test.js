import test from 'node:test';
import assert from 'node:assert/strict';
import { projectScene, restoreFilter, selection, shownPaths } from '../src/visibility.js';
import { visible, overlaps } from '../src/canvas.js';
import { connections, linkPath, fromLayout, toLayout } from '../src/consensus.js';

const layout = () => ({
  workspaces: ['/a', '/b', '/c'].map((path) => ({ path })),
  ws: '/a',
  cur: 'a1',
  cards: ['a', 'b', 'c'].flatMap((k) => [
    { ws: '/' + k, id: k + '1', x: 0, y: 0, consensus: [k + '2'] },
    { ws: '/' + k, id: k + '2', x: 0, y: 260, kind: 'markdown' },
  ]),
  groups: [],
  archive: [],
});

test('old layouts retain the current project and an explicit empty filter survives restart', () => {
  const s = layout();
  restoreFilter(s);
  assert.deepEqual(shownPaths(s), ['/a']);
  s.shownWorkspaces = selection(s, '/b');
  assert.deepEqual(shownPaths(s), ['/a', '/b']);
  s.shownWorkspaces = selection(s, '/a');
  restoreFilter(s);
  assert.equal(s.ws, '/b');
  s.shownWorkspaces = selection(s, '/b');
  const fresh = fromLayout(JSON.parse(JSON.stringify(toLayout(s))));
  restoreFilter(fresh);
  assert.deepEqual(shownPaths(fresh), []);
  assert.equal(fresh.ws, null);
  assert.deepEqual(selection(fresh, null, 'all'), ['/a', '/b', '/c']);
  assert.deepEqual(selection(fresh, '/c', 'only'), ['/c']);
  assert.deepEqual(fresh.cards, s.cards);
  fresh.shownWorkspaces = ['/gone', '/c', '/c', '/a'];
  restoreFilter(fresh);
  assert.deepEqual(fresh.shownWorkspaces, ['/a', '/c']);
});

test('project placement reserves ghost space, projects wires, isolates folds and never edits cards', () => {
  const s = layout();
  s.shownWorkspaces = selection(s, null, 'all');
  s.groups.push({ ws: '/c', id: 'g', folded: true });
  s.cards.filter((c) => c.ws === '/c').forEach((c) => (c.group = 'g'));
  const before = structuredClone(s);
  const draw = () =>
    projectScene(
      s,
      (ws) => visible(s, ws),
      (cards) => [{ from: cards[0], to: { x: 380, y: 260 }, ghost: true }]
    );
  const scene = draw();
  assert.equal(scene.cards.length, 5);
  assert.equal(scene.labels.length, 3);
  const nodes = [...scene.cards, ...scene.links.map((l) => l.to)];
  for (const a of nodes) for (const b of nodes) if (a !== b) assert.equal(overlaps(a, b), false);
  const paths = connections(s.cards, s.cur, scene.cards).paths;
  assert.equal(paths.split('<path').length - 1, 2);
  assert.ok(paths.includes(linkPath(scene.cards[3], scene.cards[2])));
  assert.deepEqual(s, before);
  s.ws = '/b';
  const next = draw(),
    { dx, dy } = scene.groups[1];
  next.cards.forEach((c, i) => {
    assert.equal(c.x, scene.cards[i].x - dx);
    assert.equal(c.y, scene.cards[i].y - dy);
  });
  assert.equal(next.cards[2], s.cards[2]);
  s.shownWorkspaces = ['/b'];
  const single = draw();
  assert.equal(single.labels.length, 0);
  assert.deepEqual(single.cards, s.cards.slice(2, 4));
});
