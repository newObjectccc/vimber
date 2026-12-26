import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolvePlugins, targetFor, localRouting, routeChoice } from '../src/plugins/registry.js';

const read = f => ({ file: f, content: readFileSync(new URL('../plugins/' + f, import.meta.url), 'utf8') });
const builtin = { ...read('work-station.json'), builtin: true }, external = read('examples/triage.json');
const patch = (...opts) => ({ file: 'override', content: JSON.stringify(Object.assign({ extends: 'work-station@0.1' }, ...opts)) });

test('the bundled and third-party extensions share commands, keys and versioned overrides', () => {
  const registry = resolvePlugins([read('examples/personal.json'), builtin, external]);
  assert.deepEqual(registry.issues, []);
  assert.equal(registry.active.length, 2);
  const p = registry.byCommand('work');
  assert.equal(p.id, 'work-station');
  assert.equal(p.keys.open, '<Space>w');
  assert.equal(p.opts.agent, 'codex');
  assert.equal(p.opts.workspaceByProject.PAY, 'checkout');
  assert.equal(p.opts.workflow, 'implement-then-review');
  assert.deepEqual(p.opts.sources, ['linear.mine', 'outlook.flagged', 'feishu.my_tasks']);
  assert.equal(registry.byKey('r'), registry.byCommand('triage'));
  assert.equal(registry.byKey('w'), p);
  assert.equal(registry.byKey('r').view.title, 'Team Triage');
});

test('a disabled view relinquishes both key and command, reset recovers file defaults', () => {
  const files = [builtin, external, patch({ enabled: false })];
  const disabled = resolvePlugins(files);
  assert.equal(disabled.active.length, 1);
  assert.equal(disabled.byKey('w'), undefined);
  assert.equal(disabled.byCommand('work'), undefined);
  const enabled = resolvePlugins(files, { 'work-station': true, triage: false });
  assert.equal(enabled.byCommand('work').configured, false);
  assert.equal(enabled.byCommand('triage'), undefined);
});

test('bad versions, fields, paths, scripts and conflicts cannot break working registrations', () => {
  for (const p of [
    { extends: 'work-station@latest' }, { view: { slot: 'canvas.rawHtml' } }, { enabled: 'yes' },
    { keys: { open: '<Space>e' } }, { keys: { open: '<Space>r' } }, { keys: { open: false } },
    { keys: { open: '' } }, { command: 'triage' }, { command: 'rm' },
    { opts: { sources: ['file.../outside'] } }, { opts: { sources: ['file.a', 'file.a'] } },
    { opts: { script: 'alert()' } }, { view: { icon: '<img>' } },
    { opts: { workspaceByProject: JSON.parse('{"__proto__":{"pwned":true}}') } },
  ]) {
    const r = resolvePlugins([builtin, external, patch(p)]);
    assert.equal(r.issues.length, 1, JSON.stringify(p));
    assert.equal(r.byKey('w').id, 'work-station');
    assert.equal(r.byKey('r').id, 'triage');
  }
  assert.equal({}.pwned, undefined);
  const result = resolvePlugins([builtin, { file: 'bad', content: '{' }, builtin, { file: 'io', error: 'not a file' }, patch(), patch()]);
  assert.equal(result.issues.length, 4);
  assert.equal(result.active.length, 1);
});

test('project routing never guesses among ambiguous names or absent targets', () => {
  const p = resolvePlugins([builtin, patch({ opts: { workspaceByProject: { WEB: 'site', APP: '/app' } } })]).byKey('w');
  const ws = [{ path: '/site', name: 'site' }, { path: '/app', name: 'app' }];
  assert.equal(targetFor(p, 'WEB', ws, '/app').path, '/site');
  assert.equal(targetFor(p, 'APP', ws, '/site').path, '/app');
  assert.equal(targetFor(p, 'other', ws, '/app').path, '/app');
  assert.equal(targetFor(p, 'WEB', [], '/app').path, '');
  assert.ok(targetFor(p, 'WEB', [...ws, { path: '/other', name: 'site' }], '/app').warning);
});

test('local routing is per plugin and reset recovers inherited settings without mutating the manifest', () => {
  const reg = resolvePlugins([builtin,external,patch({opts:{workspaceByProject:{PAY:'checkout'}},keys:{open:null}})]);
  const p = reg.byCommand('work'), q = reg.byCommand('triage');
  assert.equal(reg.byKey('w'),undefined);
  const state = {workspaces:[{path:'/app',name:'checkout'},{path:'/other',name:'checkout'}]};
  state.pluginRoutes = routeChoice(p,state,'PAY','/other');
  assert.equal(targetFor(localRouting(p,state),'PAY',state.workspaces,'/app').path,'/other');
  assert.equal(localRouting(q,state).opts.workspaceByProject.PAY,undefined);
  assert.equal(p.opts.workspaceByProject.PAY,'checkout');
  assert.throws(() => routeChoice(p,state,'PAY','/missing'));
  assert.throws(() => routeChoice(p,state,'__proto__','/app'));
  assert.equal(targetFor(localRouting(p,state),'PAY',state.workspaces.slice(0,1),'/app').path,'');
  state.pluginRoutes = routeChoice(p,state,'PAY',null);
  assert.equal(localRouting(p,state).opts.workspaceByProject.PAY,'checkout');
});
