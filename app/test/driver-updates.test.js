import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUpdates, compareVersions, driverBusy, updateTick } from '../src/plugins/official/updates.js';
import { updateStrip } from '../src/plugins/official/manager.js';
const station='work-station';
function host() {
  const row = { id:station, pack:{version:'1.1.0'}, revision:'first', updates:{automatic:true} };
  const h = { notice() {}, official:new Map([[station,row]]),host:{render() {},byId:id=>({id}),status:()=> 'working'},
    real:{runs:[],launches:[]},dialog:{open:false} };
  return {row,h};
}

test('compares numeric releases and escapes untrusted source labels and update errors', () => {
  assert.ok(compareVersions('1.10.0','1.9.99')>0);
  assert.ok(compareVersions('2.0.0','2.0.1')<0);
  const {row}=host();
  row.updates.repo='<img>';row.updateError='<script>';
  assert.doesNotMatch(updateStrip(row,''),/<img|<script/);
});

test('manual checks skip pins and queues, reject unsigned data and discard late responses',async()=>{
  const {row,h}=host();
  const calls=[];
  h.host.invoke=async (_,args)=>{calls.push(args);return {offer:{content:'fake'}}};
  row.updates.automatic=false;
  await checkUpdates(h);
  assert.equal(calls.length,0);
  await checkUpdates(h,true);
  assert.match(row.updateError,/损坏/);assert.equal(row.offer,null);
  row.updates.pinned=true;await checkUpdates(h,true);
  row.updates.pinned=false;row.updates.queued='x';await checkUpdates(h,true);
  assert.equal(calls.length,1);
  row.updates.queued=null;
  h.host.invoke=async()=>{ h.official.set(station,{...row,updateError:''});return {warnings:['stale']} };
  await checkUpdates(h,true);
  assert.equal(h.official.get(station).updateError,'');
});

test('deferred upgrades respect active handoffs, terminals and open forms',()=>{
  const {row,h}=host();row.updates.queued='pending';h.checkAfter=Date.now()+1000;
  h.real.launches=[{flow:{stage:'sending'}}];assert.ok(driverBusy(h,station));
  updateTick(h);assert.ok(!h.applyingUpdate);
  h.real.launches=[{work:{card:'a',startedAt:1}}];assert.ok(driverBusy(h,station));
  h.host.status=()=> 'idle';assert.ok(!driverBusy(h,station));
  h.dialog.open=true;updateTick(h);assert.ok(!h.applyingUpdate);
  h.dialog.open=false;h.visible=true;h.panel='linear';updateTick(h);assert.ok(!h.applyingUpdate);
});
