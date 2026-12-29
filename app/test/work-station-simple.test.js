import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolvePlugins } from '../src/plugins/registry.js';
import { sandbox } from '../src/plugins/demo.js';
import { briefing } from '../src/plugins/brief.js';
import { emptyData, defaults, inbox } from '../src/plugins/inbox.js';
import { handledInputs, dayKeydown } from '../src/plugins/day-actions.js';
import { answered, personalRequest, reminders, setAnswered } from '../src/plugins/follow-up.js';
import { previewProposal, validProposal, sendProposal } from '../src/plugins/handoff.js';
import { daily } from '../src/plugins/day-view.js';
import { actions, detail } from '../src/plugins/views.js';

const content = readFileSync(new URL('../plugins/work-station.json',import.meta.url),'utf8');
const spec = resolvePlugins([{file:'work-station.json',builtin:true,content}]).baseByRef('work-station@0.1');
const sample = () => {
  const s = sandbox(spec);
  const h = { ...s, demo:true, spec, sample:s, status:c=>c.status, feeds:[], paint(){}, notice(){}, host:{render(){}} };
  const day = () => briefing(h);
  const dispatch = () => {
    const t = day().today[0];
    return s.dispatch({id:'refund',plugin:spec.id,items:t.items,card:t.match.id,workspace:s.state.ws,agent:'codex',review:true});
  };
  return { h, day, dispatch };
};

test('one ranked list shares its count with the sidebar, a pending question appears exactly once', () => {
  const {h,day}=sample(), d=h.day=day();
  assert.deepEqual(d.queue.map(t=>t.id),['sample-1','demo-ask','sample-finance','sample-3']);
  assert.equal(d.count,4);
  const html = daily(h,d);
  assert.equal((html.match(/还保留旧版入口吗/g)||[]).length,1);
  assert.equal((html.match(/class="vc-button primary/g)||[]).length,1);
  assert.match(html,/Agent 在做/);
  assert.match(html,/4<\/b> 件等你处理/);
  h.onlyRisk = true;
  const risk = daily(h,d);
  assert.match(risk,/重复退款/);
  assert.doesNotMatch(risk,/旧版入口|支付回调测试/);
  h.state.cards.push({ id:'unverified',agent:'codex',title:'待核对',deliveryPending:true });
  assert.equal(day().queue[0].state,'verify');
});

test('the 15-minute response closes only its mail, leaving the associated issue actionable', () => {
  const { h,day }=sample();
  h.insights = h.modes.quick;
  const t = day().today[0];
  assert.ok(t.reply);
  const inputs=handledInputs(t);
  assert.deepEqual(inputs.map(i=>i.id),['sample-2']);
  h.data.items = h.data.items.filter(i=>!inputs.includes(i));
  assert.equal(day().today[0].id,'sample-1');
  assert.ok(!day().today[0].reply);
});

test('a personal response survives delivery, review, acceptance and relaunch until explicitly acknowledged', async () => {
  const {h,day,dispatch}=sample(), run=dispatch();
  for (const op of ['turn','deliver','reviewed','accept']) {
    h.next(run,op);
    const d = day();
    assert.equal(d.responses.length,1);
    assert.equal(d.responses[0].date.label,'11:00');
    assert.ok(!d.all.some(t=>t.items.some(i=>i.id==='sample-2')));
  }
  const d=h.day=day(), reminder=d.responses[0];
  assert.equal(d.queue[0],reminder);
  assert.match(daily(h,d),/修改已验收/);
  const called=[];
  h.cursor=reminder.id; h.act = op=>called.push(op);
  dayKeydown(h,{key:'Enter',target:{},preventDefault(){}});
  assert.deepEqual(called,['response']);
  await setAnswered(h,reminder,true);
  assert.equal(day().responses.length,0);
  assert.ok(!JSON.stringify(h.state.pluginResponses).includes('支付组'));
  const restored = { ...h, state:structuredClone(h.state), data:structuredClone(h.data) };
  assert.equal(briefing(restored).responses.length,0);
  await setAnswered(h,reminder,false);
  assert.equal(day().responses.length,1);
  run.trackFollowUp = false;
  assert.deepEqual(day().responses,[],'no retroactive backlog on upgrade');
});

test('acknowledgement is version scoped, reversible and rolls back on failed persistence', async () => {
  const { h,day,dispatch }=sample(), run=dispatch();
  const m=day().responses[0];
  h.demo=false; h.host.flush=async()=>{ throw Error('disk'); };
  await assert.rejects(()=>setAnswered(h,m,true),/disk/);
  assert.ok(!answered(h.state,m.item));
  h.host.flush=async()=>{};
  await setAnswered(h,m,true);
  h.next(run,'deliver'); h.next(run,'reviewed'); h.next(run,'accept');
  assert.equal(day().responses.length,0);
  run.reviewInputs = run.inputs.map(i=>({...i,version:'version-2'}));
  assert.equal(day().responses.length,1);
  await assert.rejects(()=>setAnswered(h,m,true),/已更新/);
  assert.ok(!answered(h.state,day().responses[0].item));
  assert.ok(!briefing({...h,spec:{...spec,opts:{...spec.opts,sources:['linear.mine']}}}).responses.length);
});

test('notifications, quoted mail and technical checks are distinct from requests addressed to the user', () => {
  const mail = body=>personalRequest({title:'Status',source:'outlook.flagged',body});
  assert.equal(mail('请在 11:00 放量前确认能否继续'),'reply');
  assert.equal(mail('Please reply to the release team.'),'reply');
  assert.equal(mail('请签字批准'),'decision');
  assert.equal(mail('无需回复，请确认收到。'),'');
  assert.equal(mail('FYI\n> Please reply to the group.'),'');
  assert.equal(personalRequest({title:'请确认超时不会重复扣款',source:'linear.mine'}),'');
  assert.equal(personalRequest({title:'需要你审批付款计划',source:'feishu.my_tasks'}),'decision');
});

function live() {
  const item={id:'i',version:'a',source:'manual',title:'核对 PAY-1',body:'说明'};
  const card={id:'c1',sid:'one',title:'PAY-1',agent:'codex',ws:'/p',startedAt:5};
  const state={cards:[card],ws:'/p',workspaces:[{name:'pay',path:'/p'}]};
  const data={...emptyData(),items:[item]}, row=inbox(data,spec).pending[0];
  const form={...defaults(spec,row,state),target:'existing',card:card.id};
  const run={id:form.id,seq:1,phase:'draft',agent:'codex',attached:true,sid:'one',card:'c1',workspace:'/p'};
  const log=[];
  const h={state,spec,data,form,selected:'i',panel:'handoff',status:()=>'idle',session:()=>({}),paint(){},
    selectedRow:()=>row,agents:[{id:'codex',available:true}], bindings:new Map([['c1',{run}]]),
    async rpc(op,args){
      log.push(op);
      if (op==='preview') return {prompt:'the exact prompt'};
      if (op==='prompt') return 'the exact prompt';
      if (op==='action') assert.equal(args.action.kind,'sent');
    },
    host:{byId:()=>card,refreshSessions:async()=>true,inputBusy:()=>false,tilde:s=>s,
      async flush(){log.push(card.deliveryPending?'persist pending':'persist receipt');},
      async invoke(cmd,args){
        log.push(cmd);
        if (cmd==='review_delivery') return 'local-confirmation';
        assert.equal(args.token,'local-confirmation'); assert.equal(args.target.fresh,false);
        return {launched:false,sid:'one'};
      }}};
  return { h,card,log,run };
}

test('the compact confirmation binds target, sources and actual prompt without dispatching during preview', async () => {
  const {h,card,log,run}=live();
  await previewProposal(h);
  assert.deepEqual(log,['preview','review_delivery']);
  const html = detail(h);
  assert.match(html,/确认并发送/); assert.match(html,/the exact prompt/);
  assert.doesNotMatch(html,/<select|<input/);
  assert.ok(validProposal(h,h.proposal));
  card.sid='other'; assert.ok(!validProposal(h,h.proposal)); card.sid='one';
  h.form.notes='edited'; assert.ok(!validProposal(h,h.proposal)); h.form.notes='';
  await sendProposal(h,h.proposal,run);
  assert.deepEqual(log.slice(-5),['prompt','persist pending','deliver_draft','action','persist receipt']);
  assert.ok(!card.deliveryPending);
});

test('a busy, ambiguous or edited session gets a draft only, never an automatic reroute', async () => {
  for (const alter of [
    ({card})=>card.draft='unsent', ({card})=>card.sid=null, ({h})=>h.status=()=>'working',
    ({h})=>h.status=()=>'waiting', ({h})=>h.host.inputBusy=()=>true,
    ({h})=>h.session=()=>({blocked:'hold'}), ({h})=>h.host.refreshSessions=async()=>false,
    ({h})=>h.rpc=async()=>({prompt:'one',manual:true}),
    ({h})=>h.host.invoke=async()=>{throw Error('not empty');},
  ]) {
    const ctx = live(), { h } = ctx; alter(ctx);
    await previewProposal(h);
    assert.ok(!h.proposal.delivery); assert.match(detail(h),/保存草稿/);
    assert.equal(h.form.target,'existing');
  }
});

test('uncertain delivery persists a single verification task, hides repeat send and never records success', async () => {
  const {h,card,run,log}=live(); await previewProposal(h);
  const proposal=h.proposal;
  h.host.invoke=async()=>{ throw {uncertain:true,message:'uncertain'}; };
  await assert.rejects(()=>sendProposal(h,proposal,run),/uncertain/);
  assert.ok(card.deliveryPending && !log.includes('action'));
  assert.match(actions(h,run),/confirm-receipt/);
  assert.doesNotMatch(actions(h,run),/data-op="handoff"/);
  const d=briefing({...h,data:{...h.data,runs:[{...run,plugin:spec.id,inputs:h.data.items}]}});
  assert.equal(d.count,1); assert.equal(d.queue[0].state,'verify');
  assert.equal(d.risks.length,1);
  await assert.rejects(()=>sendProposal(h,proposal,run),/目标或内容/);
});

test('a changed target, different text, or a failed disk write blocks a send', async () => {
  for (const drift of [
    ({card})=>card.ws='/other',({card})=>card.agent='pi',({card})=>card.sid='two',
    ({card})=>card.draft='draft',({h})=>h.rpc=async()=>'new prompt',
    ({h})=>h.host.flush=async()=>{throw Error('disk');},
  ]) {
    const ctx=live(),{h,log,run,card}=ctx;
    await previewProposal(h); drift(ctx);
    await assert.rejects(()=>sendProposal(h,h.proposal,run));
    assert.ok(!log.includes('deliver_draft') && !card.deliveryPending);
  }
});

test('a newer mail replaces its old reminder, including after that version is archived', () => {
  const {h,day,dispatch}=sample(), run=dispatch();
  for (const op of ['deliver','reviewed','accept']) h.next(run,op);
  const old=day().responses[0].item;
  const item={...old,version:'v3',title:'回复财务组',body:'请回复财务组',due:'',received:''};
  h.data.items.push(item);
  const d=day();
  assert.equal(d.responses.length,0);
  assert.equal(d.queue.filter(e=>e.item?.id===item.id).length,1);
  assert.ok(d.today.find(e=>e.id===item.id).updated);
  h.data.items.pop();
  h.data.hidden.push(item);
  assert.equal(day().responses.length,0);
  h.data.hidden.length=0;
  h.data.runs.unshift({...run,id:'new',inputs:[{...item,title:'进度',body:'无需回复'}]});
  assert.equal(day().responses.length,0);
});

test('one reply never clears a separate destination and copying exposes a completion button in the row', () => {
  const {h,day}=sample(), d=h.day=day();
  const topic=d.today.find(t=>t.id==='sample-finance');
  h.copiedReply=topic.stamp;
  assert.match(daily(h,d),/草稿已复制[^]*?data-op="handled" data-id="sample-finance"/);
  const copy={...topic.item,id:'second'};
  assert.deepEqual(handledInputs({...topic,items:[topic.item,copy],suggestion:{source:'second'}}),[copy]);
  assert.equal(personalRequest({title:'回复财务组',source:'manual'}),'reply');
  assert.equal(personalRequest({title:'回复模板无法保存',source:'manual'}),'');
});

test('an empty derived day uses its configured sources only, pasted titles are not echoed in the explanation', () => {
  const {h}=sample();
  Object.assign(h,{demo:false,canDemo:false,data:emptyData(),state:{workspaces:[],cards:[]},syncErrors:new Map(),
    spec:{...spec,opts:{...spec.opts,sources:['file.sales']}}});
  h.day=briefing(h);
  const html=daily(h,h.day);
  assert.match(html,/sales/);
  assert.doesNotMatch(html,/Outlook|Linear|飞书|试试示例/);
  const title='修复结算页点击失效';
  h.data.items.push({id:'local',version:'a',source:'manual',title,body:title+'\n覆盖回归测试',priority:1});
  h.day=briefing(h);
  assert.equal(daily(h,h.day).split(title).length,2);
  assert.match(daily(h,h.day),/覆盖回归测试/);
});

test('offer a new isolated Codex run only after read-only directory preflight, with an explicit draft path',async () => {
  for (const git of [true,false]) {
    const {h}=live();
    Object.assign(h.form,{target:'new',card:'',agent:'codex'});
    const requests=[];
    h.rpc=async (op,args)=>{
      requests.push(op);
      if (op==='preview') return {prompt:'new run'};
      assert.equal(op,'preflight');
      assert.ok(args.isolated);
      if (!git) throw Error('no git');
      return {base:'current',targetBranch:'local',worktree:'/independent'};
    };
    await previewProposal(h);
    assert.deepEqual(requests,['preview','preflight']);
    assert.equal(detail(h).includes('让 Codex 自动做'),git);
    assert.match(detail(h),git?/只存草稿/:/保存草稿/);
    h.form.manualOnly=true;
    await previewProposal(h);
    assert.doesNotMatch(detail(h),/让 Codex 自动做/);
    h.form.agent='';
    assert.match(detail(h),/还没有可用的 Agent/);
  }
});
