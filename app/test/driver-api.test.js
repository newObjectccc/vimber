import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolvePlugins } from '../src/plugins/registry.js';
import { slotFor, slots, sessionActions } from '../src/plugins/contributions.js';
import { previewInstall } from '../src/plugins/packages/catalog.js';
import { driverContext } from '../src/plugins/official/context.js';
import { driverCatalog, driverEntry, fullCatalog, isDriver, previewDriver, verifyDriver } from '../src/plugins/official/catalog.js';
import publishers from '../plugins/official-keys.json' with {type:'json'};
import { FORMAT, LIMIT } from '../plugins/driver-sdk/protocol.js';

const sample = id => ({ id, entry:JSON.parse(readFileSync(new URL('../plugins/'+id+'.json',import.meta.url),'utf8')) });
const local = (value,file='mine.json') => ({file,content:JSON.stringify(value)});
const host = (files,switches={}) => ({files,switches,registry:resolvePlugins(files,switches)});
const station = sample('work-station'), review = sample('codediff');
const patch = local({extends:'work-station@0.1',keys:{open:'<Space>v'}});
const child = local({extends:'work-station@0.1',id:'weekly',version:'1.0',command:'weekly'},'weekly.json');
const fake = (id,format=FORMAT) => JSON.stringify({format,payload:JSON.stringify({id,code:'throw 1'}),
  signature:Buffer.alloc(64).toString('base64')});

test('core-only catalog is empty, but old brief children remain usable and personal overrides stay dormant', () => {
  const registry = resolvePlugins([patch,child]);
  assert.deepEqual(registry.issues,[]);
  assert.equal(registry.byKey('v'),undefined);
  assert.equal(registry.byCommand('work'),undefined);
  assert.equal(registry.byCommand('weekly').view.kind,'dailyBrief');
  assert.deepEqual(sessionActions(registry.active),[]);
  const loaded = resolvePlugins([patch,child,driverEntry(station),driverEntry(review)]);
  assert.equal(loaded.byKey('v').view.kind,'linearPipeline');
  assert.equal(loaded.byCommand('weekly').view.kind,'dailyBrief');
  assert.equal(sessionActions(loaded.active).length,1);
  assert.equal(resolvePlugins([local({extends:'work-station@1.0'})]).issues.length,1);
});

test('neither declarative plugins nor ordinary panel packages may claim absent official identities', () => {
  for (const id of Object.keys(publishers)) {
    const regular = {...station.entry,id,command:'mine',keys:{}};
    const registry = resolvePlugins([local(regular)]);
    assert.equal(registry.plugins.length,0);
    assert.match(registry.issues[0].message,/保留标识/);
    const panel = {manifest:{api:2,id,version:'1.0.0',command:'mine',keys:{},permissions:[],
      view:{slot:'sidebar.top',kind:'panel',icon:'clock',title:'Mine'},description:'test'},code:'function render(){return []}'};
    assert.throws(() => previewInstall([],{},JSON.stringify(panel)),/保留标识/);
  }
  assert.equal(resolvePlugins([local({...review.entry,id:'guest'})]).plugins.length,0);
  assert.equal(resolvePlugins([local({...station.entry,id:'guest',builtin:true})]).plugins.length,0);
});

test('catalog order is stable and a failed driver store leaves other plugin families available',async () => {
  const order = slots.map(d=>d.id);
  const rows = order.toReversed().map(id => ({id,removed:false}));
  const result = driverCatalog([...rows,{id:'unknown',content:fake('unknown')}]);
  assert.deepEqual([...result.states.keys()],order);
  assert.deepEqual(result.files,[]);
  const { files } = await fullCatalog({rpc:async()=>({files:[child],switches:{}}),host:{
    invoke:async name => { if (name === 'driver_packages') throw Error('offline'); return []; },
  }});
  const registry = resolvePlugins(files);
  assert.equal(registry.byCommand('weekly').id,'weekly');
  assert.equal(registry.issues.length,1);
  assert.match(registry.issues[0].message,/offline/);
});

test('signature, size, format, slot and target are checked before mount and on every catalog read', () => {
  assert.equal(isDriver(fake(review.id)),true);
  assert.equal(isDriver('bad json'),false);
  assert.throws(() => verifyDriver('x'.repeat(LIMIT+1)),/512/);
  assert.throws(() => verifyDriver(fake(review.id,'vimber-driver/2')),/版本/);
  assert.throws(() => verifyDriver(fake('other')),/发布者/);
  assert.throws(() => verifyDriver(fake(station.id),review.id),/一致/);
  assert.throws(() => verifyDriver(fake(review.id)),/签名/);
  assert.throws(() => verifyDriver(JSON.stringify({...JSON.parse(fake(review.id)),publicKey:'untrusted'})),/损坏/);
  const result = driverCatalog([{id:review.id,content:fake(review.id)},{id:station.id,bundled:fake(station.id)}]);
  assert.equal(result.files.filter(file => file.builtin).length,0);
  assert.equal(result.files.filter(file => file.error).length,2);
});

test('installer checks disabled entries, existing keys, commands and previous customizations before update', () => {
  for (const conflict of [{command:'diff'},{keys:{open:'<Space>g'}}]) {
    const file = local({...station.entry,id:'mine',command:'mine',keys:{},...conflict});
    assert.throws(() => previewDriver(host([file],{mine:false}),review),/冲突/);
  }
  const h = host([driverEntry(station),patch,child],{[station.id]:false});
  const p = previewDriver(h,station);
  assert.equal(p.keys.open,'<Space>v');
  assert.equal(p.enabled,false);
  assert.equal(h.files.length,3);
});

test('workflow and repository services stay separate, with revocable host listeners and calls', async () => {
  const calls = [];
  const h = {...host([driverEntry(station),driverEntry(review)]),rpc:async (...args) => calls.push(args),
    host:{invoke:async (...args) => calls.push(args),render:()=>calls.push(['render'])}};
  const a = driverContext(h,slotFor(station.id),'workflow',{builtinAgents:['codex']});
  const b = driverContext(h,slotFor(review.id),'repository',{});
  assert.equal(a.context.enabled,true);
  assert.equal(a.context.repository,undefined);
  assert.equal(b.context.workflow,undefined);
  assert.equal(a.context.workflowRelay,1);
  assert.equal(b.context.workflowRelay,undefined);
  assert.equal(a.context.workflowComments,1);
  assert.equal(b.context.workflowComments,undefined);
  await a.context.workflow('linearComments',{id:'issue',version:'revision'});
  assert.deepEqual(calls.splice(0),[['linearComments',{id:'issue',version:'revision'}]]);
  assert.equal(a.context.workflowDelegate,1);
  assert.equal(b.context.workflowDelegate,undefined);
  await a.context.workflow('delegateLinear',{plan:{id:'one'}});
  await a.context.workflow('delegationPrompt',{id:'one'});
  assert.deepEqual(calls.splice(0),[['delegateLinear',{plan:{id:'one'}}],['delegationPrompt',{id:'one'}]]);
  await a.context.workflow('linearReport',{id:'flow',ticket:'round'});
  await a.context.workflow('controlLinear',{id:'flow',ticket:'round',action:'stop'});
  assert.deepEqual(calls.splice(0),[
    ['linearReport',{id:'flow',ticket:'round'}],['controlLinear',{id:'flow',ticket:'round',action:'stop'}],
  ]);
  assert.equal(a.context.host.invoke,undefined);
  assert.throws(() => a.context.workflow('dispatch',{}));
  assert.throws(() => a.context.workflow('sync',{op:'dispatch'}));
  assert.throws(() => a.context.host.directory('save_state',{input:''}));
  await a.context.workflow('sync',{config:{source:'linear.mine'}});
  await b.context.repository('card',{kind:'list'});
  assert.deepEqual(calls,[['sync',{config:{source:'linear.mine'}}],['repository',{card:'card',action:{kind:'list'}}]]);
  const target = new EventTarget();
  a.context.listen(target,'tick',a.context.host.render);
  target.dispatchEvent(new Event('tick'));
  a.revoke();
  target.dispatchEvent(new Event('tick'));
  assert.equal(calls.length,3);
  assert.equal(a.context.enabled,false);
  for (const op of ['launchLinear','controlLinear','linearReport','linearComments','delegateLinear','delegationPrompt'])
    await assert.rejects(a.context.workflow(op,{}),/停用/);
  b.revoke();
  await assert.rejects(b.context.repository('card',{kind:'commit'}),/停用/);
  assert.equal(calls.length,3);
});

test('distribution preparation rejects unverified input without creating a Plugins directory', () => {
  const root = mkdtempSync(join(tmpdir(),'driver-seed-'));
  try {
    const input = join(root,'fake.vimber'), out = join(root,'Plugins');
    writeFileSync(input,fake(review.id));
    const r = spawnSync(process.execPath,['plugins/seed.mjs',out,input],{encoding:'utf8'});
    assert.equal(r.status,1);
    assert.match(r.stderr,/signature/);
    assert.equal(existsSync(out),false);
    const offline = spawnSync(process.execPath,['plugins/check.mjs',input],{encoding:'utf8'});
    assert.equal(offline.status,1);
    assert.match(offline.stderr,/signature/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
