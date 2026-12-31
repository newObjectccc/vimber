import test from 'node:test';
import assert from 'node:assert/strict';
import { dutyAdapter } from '../src/plugins/official/duty.js';

function setup() {
  let active=true, busy=false;
  const state={ws:'/a',shownWorkspaces:['/a','/b'],workspaces:[{path:'/a'},{path:'/b'}],cur:'current',lastAgent:'pi',
    cards:[{id:'c1',agent:'codex',ws:'/b',sid:'native',startedAt:12}]};
  const calls=[];
  const c=state.cards[0];
  const host={state,
    byId:id=>state.cards.find(c=>c.id===id),
    agents:()=>[{id:'codex',available:true},{id:'helper',available:true},{id:'claude',command:['custom'],available:true}],
    status:()=> 'done',inputBusy:()=>busy,refreshSessions:()=>{},flush:async()=>{},
    invoke:async(op,args)=>{ calls.push([op,args]); if(op==='review_delivery') return 'reviewed';
      return {launched:args.target?.fresh,sid:'new-native',startedAt:42}; },
  };
  const form={querySelector:q=>q==='[data-wd-project]'};
  const h={host,dialog:{open:true,querySelector:()=>form}};
  const api=dutyAdapter(h,()=>active);
  const send=b=>api.send(b,'Please review',()=>{},{account:'test',team:'AT',issueId:'1',version:'v1'});
  return {api,state,c,calls,h,host,send,revoke:()=>{active=false;},setBusy:()=>{busy=true;}};
}

test('folder selection previews eligible sessions without hiding the current project or allowing early binding',async()=>{
  const {api,h,host,state,c}=setup();
  delete state.shownWorkspaces;
  state.cards.push({...c,id:'pending',deliveryPending:true},{...c,id:'copy',fork:true});
  host.showProject=path=>{state.ws=path;};
  host.invoke=async op=>{assert.equal(op,'resolve_dir');return '/b';};
  const choice=await api.projects.select('~/alias');
  assert.deepEqual(choice.sessions,[c]);
  assert.deepEqual(api.sessions('/b'),[]);
  assert.throws(()=>api.bind('/b',c.id));
  assert.throws(()=>choice.show());
  assert.equal(state.ws,'/a');
  h.submitting=true;
  choice.show();
  assert.equal(api.bind('/b',c.id).workspace,'/b');
});

test('only explicit creation writes, registers the canonical path once and preserves visible board selection',async()=>{
  const {api,h,host,state,calls}=setup();
  host.registerProject=path=>state.workspaces.push({path});
  host.invoke=async(op,{input})=>{
    calls.push([op,input]);
    return op==='project_dirs' ? {items:[],create:true} : '/new project';
  };
  host.flush=async()=>calls.push('save');
  const path='~/new project';
  assert.deepEqual(await api.projects.search(path),{items:[],create:true});
  assert.equal(state.workspaces.length,2);
  await api.projects.select(path,true);
  const again=await api.projects.select('/new project');
  assert.deepEqual(calls,[['project_dirs',path],['create_project_dir',path],'save',['resolve_dir','/new project']]);
  assert.equal(state.workspaces.length,3);
  assert.equal(state.ws,'/a');
  h.submitting=true;
  state.workspaces.pop();
  assert.throws(()=>again.show());
});

test('closed, replaced, unrelated or revoked forms cannot reuse folder operations',async()=>{
  for (const change of ['closed','replaced','revoked','unrelated']) {
    const {api,h,host,revoke,state}=setup();
    host.invoke=async()=>{
      if (change==='closed') h.dialog.open=false;
      if (change==='replaced') h.dialog.querySelector=()=>({});
      if (change==='revoked') revoke();
      if (change==='unrelated') h.dialog.querySelector().querySelector=()=>false;
      return '/new';
    };
    await assert.rejects(api.projects.select('~/new'));
    assert.equal(state.workspaces.length,2);
    let invoked=false;
    host.invoke=()=>{invoked=true;};
    await assert.rejects(api.projects.search('~'));
    await assert.rejects(api.projects.select('~/new',true));
    assert.equal(invoked,false);
  }
});

test('creating a watcher in another visible project does not change selection, camera project or preferred agent',async()=>{
  const {api,state,send,calls}=setup();
  assert.deepEqual(api.agents(),['codex']);
  assert.throws(()=>api.bind('/b','','helper'));
  const b=api.bind('/b','','codex','Watcher');
  const c=api.card(b);
  assert.ok(c.planned && c.ws==='/b');
  assert.deepEqual([state.ws,state.cur,state.lastAgent],['/a','current','pi']);
  await send(b);
  assert.deepEqual(calls.map(x=>x[0]),['review_delivery','driver_packages','deliver_watch']);
  assert.equal(calls[2][1].target.fresh,true);
  assert.equal(calls[2][1].token,'reviewed');
  assert.deepEqual(calls[2][1].item,{id:'1',version:'v1'});
  assert.equal(c.sid,'new-native');assert.equal(b.sid,c.sid);
  assert.ok(!c.planned && !c.deliveryPending && c.prompted);
});

test('never send to an unrelated card, custom command, fork or pipeline role, or if identity or lease changes',async()=>{
  const {api,c,state,send,host}=setup();
  state.cards.push(...[{kind:'note'},{agent:'helper'},{stationRun:'id'},{fork:{}},{cwd:'/c'},{agent:'claude'}]
    .map((overrides,i)=>({...c,id:'other'+i,...overrides})));
  assert.deepEqual(api.sessions('/b'),[c]);
  assert.throws(()=>api.bind('/a',c.id));
  const b=api.bind('/b',c.id);
  c.sid='new';await assert.rejects(send(b));c.sid='native';
  c.draft='unfinished';await assert.rejects(send(b));delete c.draft;
  c.deliveryPending=true;await assert.rejects(send(b));delete c.deliveryPending;
  state.shownWorkspaces=['/a'];await assert.rejects(send(b));state.shownWorkspaces.push('/b');
  let calls=0;
  host.invoke=async()=>{calls++; c.sid='changed';};
  await assert.rejects(send(b));assert.equal(calls,1);
  assert.equal(c.deliveryPending,undefined);
});

test('draft, interaction or revoke after checkpoint blocks submission, uncertain IPC stays interlocked',async()=>{
  for (const kind of ['draft','busy','revoke','uncertain','refused']) {
    const {api,c,host,send,revoke,setBusy}=setup(),b=api.bind('/b',c.id);
    host.flush=async()=>{ if (kind==='draft') c.draft='keep';if(kind==='busy')setBusy();if(kind==='revoke')revoke(); };
    let submitted=false;
    host.invoke=async op=>{
      if (op==='deliver_watch') { submitted=true; throw {message:'stale',uncertain:kind==='uncertain'}; }
    };
    await assert.rejects(send(b));
    assert.equal(submitted,['uncertain','refused'].includes(kind));
    assert.equal(!!c.deliveryPending,kind==='uncertain');
    assert.equal(c.draft,kind==='draft'?'keep':undefined);
  }
});
