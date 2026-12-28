import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { pluginCatalog } from '../src/mcp/catalog.js';
import { createService } from '../src/mcp/service.js';

function setup() {
  let online=true;
  const w={path:'/project',mcpId:'abc'};
  const state={ws:w.path,workspaces:[w],cards:[],archive:[]};
  const grant={id:'client',role:'reader',projects:['abc'],workstation:{team:'APP',account:'me'}};
  const settings={paused:false,profiles:[grant]};
  const port={api:1,enabled:()=>online,scopes:()=>[grant.workstation],accepts:s=>s.account==='me'&&s.team==='APP',
    call:async(_name,_args,scope)=>{scope.check();return {changes:[],hasMore:false,nextCursor:'epoch:12'}}};
  const mounted={pack:{mcp:'workstation/1'},driver:{mcp:port}};
  const ctx={state,rt:{},agents:()=>[],mountedDriver:()=>mounted,invoke:async()=>{}};
  const api=createService(ctx,settings);
  const rpc=(method,params)=>api.dispatch({method,params,profile:'client'});
  const invoke=async(name,args={workspaceId:'abc'})=>(await rpc('tools/call',{name,arguments:args})).result.structuredContent;
  const list=async()=>(await rpc('tools/list')).result.tools.map(t=>t.name).filter(n=>n.startsWith('workstation_'));
  return {ctx,grant,settings,port,mounted,invoke,list,disable(){online=false}};
}
test('MCP extension requires an active signed contract, one visible project, the same team and an explicit opt-in',async()=>{
  const {ctx,grant,mounted,invoke,list,disable}=setup();
  assert.equal((await list()).length,3);
  assert.equal((await invoke('workstation_propose')).error.code,'ACCESS_DENIED');
  grant.role='planner';
  assert.equal((await list()).length,4);
  assert.ok((await invoke('get_capabilities',{})).data.tools.includes('workstation_propose'));
  assert.equal((await invoke('workstation_get_run',{workspaceId:'abc',issueId:'bad',newFlag:true})).error.code,'INVALID_ARGUMENT');
  assert.equal((await invoke('workstation_list_changes',{workspaceId:'elsewhere'})).error.code,'ACCESS_DENIED');
  assert.equal((await invoke('workstation_propose',{workspaceId:'abc',issueId:'id',sessionId:'absent',version:'v',
    intent:'continue',reason:'x',requestId:'1'})).error.code,'SESSION_UNAVAILABLE');
  const scope=grant.workstation;
  grant.workstation=null;assert.deepEqual(await list(),[]);
  grant.workstation={...scope,account:'other'};assert.deepEqual(await list(),[]);
  grant.workstation=scope;
  ctx.state.shownWorkspaces=[];assert.deepEqual(await list(),[]);
  delete ctx.state.shownWorkspaces;
  mounted.pack.mcp='other';assert.deepEqual(await list(),[]);
  mounted.pack.mcp='workstation/1';grant.projects.push('other');assert.deepEqual(await list(),[]);
  grant.projects.pop();disable();assert.deepEqual(await list(),[]);
});
test('output schemas compile, stale native mounts, revoked grants & delayed data cannot return a response',async()=>{
  const ajv=new Ajv({strict:true});
  for(const t of pluginCatalog){ajv.compile(t.inputSchema);ajv.compile(t.outputSchema)}
  const {invoke,settings,port,ctx}=setup();
  const result=await invoke('workstation_list_changes');
  assert.equal(ajv.validate(pluginCatalog[0].outputSchema,result),true);
  const prev=ctx.invoke;
  ctx.invoke=async()=>{throw Error('replaced')};
  assert.equal((await invoke('workstation_list_changes')).error.code,'ACCESS_DENIED');
  ctx.invoke=prev;
  port.call=async()=>{settings.paused=true;return {body:'must not be visible'}};
  const response=await invoke('workstation_get_issue',{workspaceId:'abc',issueId:'id'});
  assert.equal(response.error.code,'ACCESS_DENIED');
  assert.doesNotMatch(JSON.stringify(response),/must not/);
});

test('source consent requires a compatible driver, an exact revision and a successful second native check',async()=>{
  const {grant,port,ctx,invoke,list}=setup();
  const source='ext.source-company', revision='version-one';
  grant.workstation={...grant.workstation,source,revision};
  assert.deepEqual(await list(),[]); // pre-source driver
  port.sourceApi=1;
  assert.equal((await list()).length,3);
  let count=0;
  ctx.invoke=async (op,{request})=>{
    assert.equal(op,'plugin_host');
    assert.deepEqual(request,{op:'sourceAccess',source,revision,api:1,account:'me'});
    if (++count===2) throw Error('disabled');
  };
  const result=await invoke('workstation_list_changes');
  assert.equal(count,2);
  assert.equal(result.error.code,'ACCESS_DENIED');
  ctx.invoke=async ()=>{};
  port.call=async()=>{grant.workstation.revision='version-two';return {body:'private'};};
  const changed=await invoke('workstation_get_issue',{workspaceId:'abc',issueId:'id'});
  assert.equal(changed.error.code,'ACCESS_DENIED');
  assert.doesNotMatch(JSON.stringify(changed),/private/);
});
