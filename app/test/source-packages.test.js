import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatibility, manifest, FORMAT, POINT } from '../plugins/source-sdk/protocol.js';
import { startGuest } from '../src/plugins/packages/engine.js';
import { verifySource, sourceInfo, sourceAPI } from '../src/plugins/sources/runtime.js';
import { sourceCards } from '../src/plugins/sources/manager.js';

const raw=readFileSync(new URL('../plugins/sources/source-linear.vimber',import.meta.url),'utf8');
const example={api:1,id:'source-internal',name:'内部',version:'2.1.2',description:'测试',
  dependencies:{'work-station':'^1.4.0'},contributes:{[POINT]:{api:1,input:'snapshot',noun:'工单',capabilities:[]}}};
const host={enabled:true,pack:{version:'1.4.0',extensionPoints:{[POINT]:1}}};
const row={id:example.id,enabled:true,manifest:example,revision:'a'};
test('extension declarations are data only and require a compatible active provider',()=>{
  assert.equal(compatibility(example,host),'');
  for(const version of ['1.3.10','2.0.0','1.4.0-pre']) assert.ok(compatibility(example,{...host,pack:{...host.pack,version}}));
  assert.ok(compatibility(example,{...host,enabled:false}));
  assert.ok(compatibility(example,{...host,pack:{...host.pack,extensionPoints:{[POINT]:2}}}));
  assert.equal(sourceInfo(row,host).source,'ext.source-internal');
  assert.equal(sourceInfo({...row,enabled:false},host).active,false);
  assert.equal(sourceInfo({...row,removed:true},host).active,false);
  for(const patch of [{name:'Linear'},{id:'source-linear'},{permissions:['terminal.open']},{view:{}},
    {contributes:{[POINT]:{...example.contributes[POINT],input:'linear.mcp'}}}])
    assert.throws(()=>manifest({...example,...patch}));
});
test('only a pinned release can provide Linear and source packages never get a sidebar command',()=>{
  const official=verifySource(raw);
  assert.equal(official.manifest.id,'source-linear');
  assert.throws(()=>verifySource(raw.replace('ListIssues','ListWrites').replace('listissues','listwrites')),/签名/);
  assert.throws(()=>verifySource(raw,'source-other'));
  const pack={manifest:example,code:'function* sync(){}'};
  const custom=verifySource(JSON.stringify({format:FORMAT,payload:JSON.stringify(pack)}));
  assert.deepEqual(custom.manifest,example);
  const info=sourceInfo(row,host);
  const html=sourceCards({sourcePackages:[info]});
  assert.match(html,/package-source-toggle/);
  assert.doesNotMatch(html,/open-plugin/);
});
test('desktop sandbox runs the actual published Linear code one page at a time',async()=>{
  const guest=await startGuest(verifySource(raw).code,false,true);
  const step=(data,start=false)=>JSON.parse(guest.send(JSON.stringify({data,start})));
  try {
    const req=step({tools:['list_issues'],user:'u',legacy:false},true);
    assert.equal(req.args.view.userId,'u');
    const {items}=step({issues:[{id:'id',url:'https://linear.app/a',identifier:'ABC-99',title:'ABC',
      updatedAt:'today',status:'Open',project:{id:'p',name:'app'}}],page:{hasMore:false}});
    assert.equal(items[0].project,'ABC');
    assert.equal(items[0].group.id,'p');
    assert.deepEqual(step(null),{done:true});
  } finally {guest.close();}
});
test('guest has neither host primitives nor another source, and a disabled source cannot be called',async()=>{
  const guest=await startGuest('function* sync(ctx){ yield { visible:Object.keys(ctx), host:[typeof fetch,typeof process,typeof window,typeof __TAURI__,typeof require] }; }',false,true);
  try {
    const result=JSON.parse(guest.send(JSON.stringify({start:true,data:{snapshot:null}})));
    assert.deepEqual(result,{visible:['snapshot'],host:Array(5).fill('undefined')});
  } finally {guest.close();}
  const api=sourceAPI({sourcePackages:[sourceInfo(row,host)]},()=>false);
  assert.deepEqual(api.list(),[]);
  await assert.rejects(api.sync(row),/变更/);
  assert.throws(()=>api.comments(row,'a','b'),/变更/);
  await assert.rejects(startGuest('function render(){}',false,true),/sync/);
});
