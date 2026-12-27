import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

test('a derived view inherits an immutable base and permits a separate personal override', () => {
  const file = read('examples/focus.json');
  const local = patch({extends:'focus@1.0',view:{title:'My Team'}});
  const change = patch({opts:{workflow:'implement-only'}});
  for (const files of [[file,local,change,builtin],[builtin,change,local,file]]) {
    const reg = resolvePlugins(files);
    assert.deepEqual(reg.issues,[]);
    const p = reg.byKey('i');
    assert.equal(p.parent,'work-station@0.1');
    assert.equal(p.view.title,'My Team');
    assert.equal(p.opts.agent,'codex');
    assert.equal(p.opts.workflow,'implement-then-review');
    assert.deepEqual(p.opts.sources,['file.triage']);
    assert.equal(reg.byKey('w').opts.workflow,'implement-only');
    assert.equal(reg.byCommand('focus'),p);
  }
  const bare=patch({id:'bare',version:'1.1',command:'bare'});
  const broken=patch({extends:'bare@1.1',id:'child',version:'1.1',command:'child'});
  const reg=resolvePlugins([builtin,bare,broken,patch({id:'bad'})]);
  assert.equal(reg.issues.length,2);
  assert.equal(reg.byKey('w').id,'work-station');
  assert.equal(reg.byCommand('bare').keys.open,undefined);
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

test('the offline authoring check accepts the kit and fails closed on duplicates or unsupported input', t => {
  const dir = mkdtempSync(join(tmpdir(),'vc-plugin-check-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const check = (...args) => spawnSync(process.execPath,['plugins/check.mjs',...args],{cwd:new URL('../',import.meta.url),encoding:'utf8'});
  const example = file => 'plugins/examples/'+file+'.json';
  const result=check(example('triage'),example('focus'),example('personal'),'--feed',example('triage.feed'));
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/focus@1.0/);
  assert.match(result.stdout,/codediff@0.1 :diff <Space>g/);
  assert.equal(check(example('focus'),example('focus')).status,1);
  const file = join(dir,'local.json'), item={id:'PAY-1',title:'本地任务'};
  for (const due of ['2028-02-29','2026-12-26T13:00:00+08:00','2026-12-26T13:00:00.001Z']) {
    writeFileSync(file,JSON.stringify({api:1,account:'demo',items:[{...item,due}]}));
    assert.equal(check('--feed',file).status,0);
  }
  for (const items of [[item,item],[{...item,url:'http://example.invalid/'}],[{...item,command:'test'}],
    [{...item,due:'2026-02-29'}],[{...item,due:'2026-12-26T13:00:00'}],[{...item,due:'2026-12-26T29:00:00+08:00'}]]) {
    writeFileSync(file,JSON.stringify({api:1,account:'demo',items}));
    assert.equal(check('--feed',file).status,1);
  }
  writeFileSync(file,'{invalid');
  assert.equal(check(file).status,1);
});
