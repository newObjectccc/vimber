import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import { builtinFiles, inspect } from '../plugins/author.mjs';
import { resolvePlugins } from '../src/plugins/registry.js';
import { catalog, previewInstall } from '../src/plugins/packages/catalog.js';
import { capabilities, subscriptions, panelManifest, packageEntry, unpack, validateGrants, BUNDLE_BYTES } from '../src/plugins/packages/manifest.js';
import { checkedShortcut } from '../src/plugins/packages/manager.js';
import { parseMaps } from '../src/bindings/map.js';
import { projectData, changes, readEndpoint } from '../src/plugins/packages/context.js';
import { compilePanel } from '../src/plugins/packages/ui.js';
import { startGuest } from '../src/plugins/packages/engine.js';

const read = name => readFileSync(new URL('../plugins/'+name,import.meta.url),'utf8');
const example = { manifest:JSON.parse(read('examples/session-timeline/plugin.json')), code:read('examples/session-timeline/main.js') };
const source = JSON.stringify(example);
const manifest = example.manifest;
const entry = packageEntry('timeline.vimber',example,'first');
const builtin = builtinFiles();
const bundle = patch => JSON.stringify({ ...example, manifest:{...manifest,...patch} });
const compile = (ui,permissions=[],data={}) => compilePanel(ui, {permissions,...data}, ['https://example.org/catalog']);

test('published v2 schema agrees with shipped gallery and available permissions and events', () => {
  const schema = JSON.parse(read('panel.schema.json'));
  const ajv = new Ajv({strict:false});
  ajv.addSchema(JSON.parse(read('manifest.schema.json')),'manifest.schema.json');
  const valid = ajv.compile(schema);
  assert.ok(valid(manifest),JSON.stringify(valid.errors));
  assert.deepEqual(new Set(schema.properties.permissions.items.enum),new Set(Object.keys(capabilities)));
  assert.deepEqual(new Set(schema.properties.events.items.enum),new Set(Object.keys(subscriptions)));
  for (const patch of [
    {id:'prototype'}, {api:1}, {description:' '}, {version:'*'}, {command:'plugins'}, {keys:{open:'<Space>d'}},
    {permissions:[]}, {events:['terminal.input']}, {view:{...manifest.view,kind:'codeDiff'}},
    {permissions:['sessions.open'],events:[]}, {permissions:['network.read'],events:[]},
    {permissions:['storage','storage'],events:[]}, {extra:'test'},
  ]) {
    assert.equal(valid({...manifest,...patch}),false,JSON.stringify(patch));
    assert.throws(() => unpack(bundle(patch)));
  }
});

test('packages require validated installation records, do not inherit overrides or v1 switches', () => {
  const raw = {file:'untrusted.json',content:JSON.stringify(manifest)};
  const override = {file:'personal.json',content:JSON.stringify({extends:manifest.id+'@'+manifest.version,view:{title:'renamed'}})};
  const derived = {file:'copy.json',content:JSON.stringify({extends:manifest.id+'@'+manifest.version,id:'copy',version:'1.0',command:'copy-view'})};
  assert.equal(resolvePlugins([raw]).plugins.length,0);
  const list = resolvePlugins([raw,override,derived,entry],{[manifest.id]:false});
  assert.equal(list.issues.length,3);
  assert.equal(list.byKey('v').view.title,manifest.locales['zh-CN'].title);
  assert.equal(list.byKey('v').spec.view.title,manifest.view.title);
  assert.equal(list.byCommand('timeline').id,manifest.id);
  assert.equal(resolvePlugins([{...entry,package:{...entry.package,enabled:false}}],{[manifest.id]:true}).active.length,0);
  assert.equal(resolvePlugins([{...entry,package:{...entry.package,grants:['files.pick']}}]).active.length,0);
  assert.throws(() => validateGrants(manifest.permissions,['sessions.open']));
  assert.throws(() => validateGrants(manifest.permissions,['storage','storage']));
  assert.throws(() => unpack(JSON.stringify({ ...example, code:'我'.repeat(BUNDLE_BYTES/2) })));
  assert.throws(() => unpack(JSON.stringify({ ...example, init:'evil' })));
});

test('install, update and re-enable preview real leader keys, dormant personal overrides and prefix collisions', () => {
  const bindings = (...lines) => parseMaps(lines.map((text,i) => ({ file:'keymaps.conf', line:i+1, text })));
  const { panel } = previewInstall(builtin,{},source);
  const { active } = resolvePlugins(builtin);
  const check = (...lines) => checkedShortcut(panel, active, [], bindings(...lines));
  assert.equal(check(), 'Space v');
  assert.throws(() => check('map menu.theme <Leader>v'), /keymaps.conf 第 1 行.*menu.theme.*session-timeline/);
  assert.throws(() => check('map menu.theme <Leader>vx'), /前缀冲突/);
  assert.throws(() => check('map plugin.session-timeline <Leader>P'), /插件管理|管理插件/);
  assert.equal(check('mapleader ,', 'map plugin.session-timeline <Leader>i'), ',i');
  assert.equal(check('map plugin.session-timeline none'), '');
  assert.equal(checkedShortcut(panel,[...active,panel],[],bindings('map menu.theme <Leader>v','map plugin.session-timeline <Leader>i')), 'Space i');
});

test('install preview rejects shadowing and key conflicts, even for disabled entries and personal rebinding', () => {
  for (const patch of [{id:'work-station'},{command:'work'},{keys:{open:'<Space>g'}}]) {
    assert.throws(() => previewInstall(builtin,{},bundle(patch)));
  }
  const triage = { file:'triage.json', content:read('examples/triage.json') };
  assert.throws(() => previewInstall([...builtin,triage],{triage:false},bundle({keys:{open:'<Space>r'}})));
  const patch = { file:'key.json',content:JSON.stringify({extends:'work-station@0.1',keys:{open:'<Space>v'}}) };
  assert.throws(() => previewInstall([...builtin,patch],{},source));
  assert.throws(() => previewInstall([...builtin,entry],{},bundle({id:'other',command:'other'})));
  const update = previewInstall([...builtin,entry],{},bundle({version:'2.0'}));
  assert.equal(update.prior.package.revision,'first');
  assert.equal(update.panel.version,'2.0');
  assert.deepEqual(update.panel.package.grants,[]);
  assert.equal(resolvePlugins([...builtin,patch,entry]).byKey('v').id,manifest.id);
});

const card = { id:'card', ws:'/private/current', title:'当前会话', status:'working', agent:'codex', startedAt:50,
  sid:'not-an-app-id', cwd:'/hidden', draft:'hidden prompt', preview:['private transcript'], x:30,y:45 };
const host = {
  state: { ws:card.ws, workspaces:[{name:'Alpha',path:card.ws},{name:'Beta',path:'/private/other'}],
    cards:[card, {...card,ws:'/private/other',id:'foreign'}, {...card,kind:'note',id:'note'}] },
  agents: () => [{id:'codex',name:'Codex',available:true,command:'secret argv'}],
  title:c=>c.title, status:c=>c.status, sessionEvent:()=>100,
};

test('the host projects only the granted slices of the active project, including after a scope change', () => {
  assert.deepEqual(projectData({},[]),{});
  assert.deepEqual(projectData(host,['canvas.read']),{});
  const single = projectData(host,['sessions.read']);
  assert.deepEqual(single,{sessions:[{id:'card',title:card.title,agent:'codex',status:'working',updatedAt:100}]});
  const all = projectData(host,Object.keys(capabilities));
  assert.deepEqual(all.canvas,[{id:'card',x:30,y:45}]);
  assert.deepEqual(all.projects,[{name:'Alpha',current:true},{name:'Beta',current:false}]);
  assert.deepEqual(all.agents,[{id:'codex',name:'Codex',available:true}]);
  assert.doesNotMatch(JSON.stringify(all),/private|foreign|secret|prompt|transcript|not-an-app-id/);
  const moved = projectData({...host,state:{...host.state,ws:'/private/other'}},Object.keys(capabilities));
  assert.equal(moved.sessions[0].id,'foreign');
  assert.equal(moved.sessions.length,1);
  assert.deepEqual(changes(['project.changed','session.finished'],all,moved),[{type:'project.changed'}]);
});

test('subscriptions fire only for changed, allowed fields and completed transitions, not every poll', () => {
  const data = projectData(host,['sessions.read']);
  const done = {sessions:[{...data.sessions[0],status:'done'}]};
  const events = Object.keys(subscriptions);
  assert.deepEqual(changes(events,{},{}),[]);
  assert.deepEqual(changes(events,data,data),[]);
  assert.deepEqual(changes(events,data,done),[{type:'sessions.changed'},{type:'session.finished',ids:['card']}]);
  assert.deepEqual(changes(events,done,done),[]);
  assert.deepEqual(changes([],data,done),[]);
});

test('UI nodes are bounded, inert, and cannot dispatch internal commands, HTML or fabricated targets', () => {
  const hostile = '"><img src=x onerror=alert(1)>';
  const out = compile([{type:'text',text:hostile},{type:'field',name:'x',value:hostile,label:hostile},
    {type:'button',action:'dispatch',key:'p',label:hostile,op:'toggle',onclick:'open()'}]);
  assert.doesNotMatch(out.html,/<img|data-op="dispatch"|data-op="toggle"|onclick=/);
  assert.match(out.html,/&lt;img/);
  assert.equal(out.actions[0].type,'action');
  assert.throws(() => compile([{type:'html',text:'<div>'}]));
  assert.throws(() => compile([{type:'button',label:'Back',action:'exit',key:'q'}]));
  assert.throws(() => compile([{type:'button',label:'a',action:'a',key:'a'},{type:'button',label:'b',action:'b',key:'a'}]));
  assert.throws(() => compile([{type:'session',id:'foreign'}],['sessions.read','sessions.open'],{sessions:[card]}));
  const controls = [{type:'terminal',id:'card'},{type:'session',id:'card'},{type:'file'},{type:'network',index:0}];
  assert.equal(compile(controls).html,'');
  const visible = compile(controls,Object.keys(capabilities),{sessions:[card]});
  assert.equal(visible.actions.length,4);
  assert.match(visible.html,/example.org/);
  assert.throws(() => compile([{type:'network',index:1}],['network.read']));
  let deep = [{type:'rule'}];
  for(let i=0;i<10;i++) deep = [{type:'stack',children:deep}];
  assert.throws(() => compile(deep));
  assert.throws(() => compile(Array(401).fill({type:'space'})));
});

test('network endpoint lists are explicit and static, streamed requests omit credentials and refuse oversized responses',async t => {
  const base = {...manifest,permissions:['network.read'],events:[]};
  for (const route of ['http://example.org','https://a:b@example.org','https://example.org#fragment','file:///etc/passwd','https://',
    'https:///example.org','https://@example.org','https://example.org/\u202ehello']) {
    assert.throws(() => panelManifest({...base,endpoints:[route]}));
  }
  assert.equal(panelManifest({...base,endpoints:['https://EXAMPLE.org:443/path/../info.json']}).endpoints[0],
    'https://example.org/info.json');
  const url = 'https://example.org/info.json';
  assert.equal(panelManifest({...base,endpoints:[url]}).endpoints[0],url);
  t.mock.method(globalThis,'fetch',async (target,options) => {
    assert.equal(target,url);
    assert.equal(options.method,'GET');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(options.referrerPolicy,'no-referrer');
    return new Response('hello');
  });
  assert.equal(await readEndpoint(url),'hello');
  globalThis.fetch.mock.mockImplementation(async () => new Response('x'.repeat(65537)));
  await assert.rejects(readEndpoint(url),/64 KB/);
});

test('QuickJS provides no browser globals, host functions, network, timers, process or native IPC',async () => {
  const guest = await startGuest(`function render(ctx) {
    const g = ({}).constructor.constructor("return globalThis")();
    return ['document','window','process','require','fetch','XMLHttpRequest','WebSocket','postMessage','setTimeout',
      '__TAURI__','__TAURI_INTERNALS__','WebAssembly'].map(k=>typeof g[k]);
  }`);
  try { assert.deepEqual(JSON.parse(guest.send('{}')).ui,Array(12).fill('undefined')); }
  finally { guest.close(); }
});

test('compile-only update preflight never executes even the top level',async () => {
  await assert.rejects(startGuest('function render(',true),/编译失败/);
  assert.equal(await startGuest('throw Error("not executed"); function render() {}',true),undefined);
  assert.equal(await startGuest('while (true) {}',true),undefined);
});

test('failure of either catalog leaves the other plugin family available',async () => {
  const failure = () => Promise.reject(Error('unavailable'));
  const legacy = await catalog({ rpc:async () => ({files:builtin,switches:{}}), host:{invoke:failure} });
  assert.equal(resolvePlugins(legacy.files).active.length,2);
  const modern = await catalog({ rpc:failure, host:{invoke:async () => [entry]} });
  assert.equal(resolvePlugins(modern.files).byKey('v').id,manifest.id);
  assert.ok(modern.offline);
});

test('invalid code, tight loops, invalid output and failures are isolated per guest',async () => {
  await assert.rejects(startGuest('function bad() {}'),/render/);
  await assert.rejects(startGuest('while (true) {}'),/超时/);
  for (const [code,re] of [['while(true) {}',/超时/],['return {}',/数组/],['return ["x".repeat(300000)]',/256 KB/],
    ['throw { get stack() { while (true) {} } }',/事件失败/]]) {
    const guest = await startGuest('function render(){'+code+'}');
    try { assert.throws(() => guest.send('{}'),re); }
    finally { guest.close(); }
  }
  const next = await startGuest('function render(){ return ["ready"]; }');
  try { assert.deepEqual(JSON.parse(next.send('{}')).ui,['ready']); }
  finally { next.close(); }
});

test('shipped timeline runs in the same VM with no permissions, scoped data, local actions and a saved preference',async () => {
  const guest = await startGuest(example.code);
  const render = ctx => JSON.parse(guest.send(JSON.stringify({language:'zh-CN',...ctx})));
  try {
    const denied = render({permissions:[],event:{type:'open'}});
    assert.match(compile(denied.ui).html,/允许读取/);
    const ctx = { ...projectData(host,manifest.permissions), permissions:manifest.permissions,storage:{} };
    const first = render({...ctx,event:{type:'open'}});
    const controls = compilePanel(first.ui,ctx,[]);
    assert.match(controls.html,/当前会话/);
    assert.equal(controls.keys.get('w').title,'待处理');
    const second = render({...ctx,event:{type:'action',id:'star:card'}});
    assert.deepEqual(second.storage,{starred:['card']});
    assert.match(compilePanel(second.ui,ctx,[]).html,/取消收藏/);
    const english = render({...ctx, language:'en', event:{type:'sessions.changed'}});
    const view = compilePanel(english.ui,ctx,[]);
    assert.match(view.html,/Unstar/);
    assert.match(view.html,/当前会话/);
    assert.equal(view.keys.get('w').title,'Pending');
  } finally { guest.close(); }
});

test('offline authoring creates a project and a portable package without executing code or overwriting files',t => {
  const dir = mkdtempSync(join(tmpdir(),'vimber-package-'));
  t.after(() => rmSync(dir,{force:true,recursive:true}));
  const run = (cmd,...args) => spawnSync(process.execPath,[fileURLToPath(new URL('../plugins/'+cmd+'.mjs',import.meta.url)),...args],
    {cwd:dir,encoding:'utf8'});
  assert.equal(run('pack','--init','counter').status,0);
  assert.notEqual(run('pack','--init','counter').status,0);
  assert.notEqual(run('pack','--init','../escape').status,0);
  const code = join(dir,'counter/main.js');
  writeFileSync(code,'throw Error("not executed"); function render(){return []}');
  assert.equal(run('pack','counter').status,0);
  assert.ok(existsSync(join(dir,'counter.vimber')));
  assert.notEqual(run('pack','counter').status,0);
  assert.equal(run('check','counter.vimber').status,0);
  assert.equal(inspect(join(dir,'counter.vimber')).package.enabled,true);
  writeFileSync(code,'function render(');
  assert.notEqual(run('pack','counter','invalid.vimber').status,0);
  assert.equal(existsSync(join(dir,'invalid.vimber')),false);
});

test('the exported author kit scaffolds, packs and validates outside the app without installed dependencies', t => {
  const dir = mkdtempSync(join(tmpdir(),'vimber-author-'));
  t.after(() => rmSync(dir,{force:true,recursive:true}));
  const kit = join(dir,'Vimber Plugin Kit');
  const exportKit = () => spawnSync(process.execPath,[fileURLToPath(new URL('../plugins/kit.mjs',import.meta.url)),kit],{cwd:dir,encoding:'utf8'});
  const result = exportKit();
  assert.equal(result.status,0,result.stderr);
  assert.notEqual(exportKit().status,0);
  assert.ok(!existsSync(join(kit,'node_modules')) && !existsSync(join(kit,'src-tauri')));
  for (const args of [['pack','--init','my-counter'],['pack','my-counter'],['pack','plugins/examples/session-timeline'],
       ['check','my-counter.vimber','session-timeline.vimber']]) {
    const [tool,...params] = args;
    const run = spawnSync(process.execPath,['plugins/'+tool+'.mjs',...params],{cwd:kit,encoding:'utf8',env:{}});
    assert.equal(run.status,0,run.stderr);
  }
  assert.deepEqual(unpack(readFileSync(join(kit,'session-timeline.vimber'),'utf8')),example);
  for (const guide of ['README','plugins/PANELS','plugins/SOURCES']) {
    const en = readFileSync(join(kit,guide+'.md'),'utf8');
    const zh = readFileSync(join(kit,guide+'.zh-CN.md'),'utf8');
    assert.match(en, /Settings → Language/);
    assert.match(zh, /简体中文/);
    assert.ok(en.includes(guide.split('/').at(-1)+'.zh-CN.md'));
    assert.ok(zh.includes(guide.split('/').at(-1)+'.md'));
  }
  const counter = unpack(readFileSync(join(kit,'my-counter.vimber'),'utf8'));
  assert.match(counter.manifest.description, /standalone panel/);
  assert.match(counter.manifest.locales['zh-CN'].description, /独立面板/);
  const starter = join(kit,'vimber-source-tickets');
  for (const [cwd,args] of [
    [kit,['plugins/source-sdk/init.mjs','tickets']],
    [starter,['sdk/pack.mjs','--unsigned']],
    [starter,['sdk/pack.mjs']],
    [kit,['plugins/check.mjs','vimber-source-tickets/dist/source-tickets-1.0.0.vimber']],
  ]) {
    const run = spawnSync(process.execPath,args,{cwd,encoding:'utf8',env:{}});
    assert.equal(run.status,0,run.stderr);
  }
  for (const file of ['LICENSE','NOTICE']) {
    assert.equal(readFileSync(join(kit,file),'utf8'),readFileSync(join(starter,'sdk',file),'utf8'));
  }
  const product = join(starter,'dist','source-tickets-1.0.0');
  assert.equal(JSON.parse(readFileSync(product+'.vimber','utf8')).payload,readFileSync(product+'.json','utf8'));
});
