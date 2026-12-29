import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolvePlugins } from '../src/plugins/registry.js';
import { emptyData, choices, plan } from '../src/plugins/inbox.js';
import { previewFields } from '../src/plugins/panels.js';
import { sandbox } from '../src/plugins/demo.js';
import { briefing, chooseDay, checkStamp, dueText } from '../src/plugins/brief.js';
import { dayKey, clock, deadline } from '../src/plugins/deadlines.js';
import { daily, question, evidence } from '../src/plugins/day-view.js';
import { packet } from '../src/plugins/organize.js';

const plugin = file => ({file,content:readFileSync(new URL('../plugins/'+file,import.meta.url),'utf8')});
const base = {...plugin('work-station.json'),builtin:true};
const registry = resolvePlugins([base,plugin('examples/focus.json'),plugin('examples/triage.json')]);
const spec = registry.baseByRef('work-station@0.1');
const now = +new Date(2026,11,26,9,12);
const at = (h,m=0,offset=0) => new Date(2026,11,26 + offset,h,m).toISOString();
const ticket = (id,props={}) => ({
  source:'linear.mine',id:String(id),project:'PAY',code:'PAY-'+id,version:'1',title:'退款重试 '+id,body:'',...props,
});
const mail = (id,props={}) => ticket(id,{source:'outlook.flagged',code:'Outlook',project:'',...props});
const card = (id,status,props={}) => ({id,status,ws:'/pay',agent:'codex',title:'PAY-1 · 退款',...props});
const layout = (cards=[]) => ({ws:'/pay',cards,workspaces:[{path:'/pay',name:'payments'},{path:'/app',name:'app'}]});
function view(items,options={}) {
  const data = {...emptyData(),items,...options.data};
  const state = options.state || layout();
  return briefing({data,now,state,spec:options.spec || spec,status:c => c.status,detail:c => c.detail,insights:options.insights,...(options.now?{now:options.now}:{})});
}
const props = (d,extra={}) => ({spec,day:d,demo:false,feeds:[],syncErrors:new Map(),state:layout(),insights:new Map(),...extra});

test('only a session can be the previous conversation for a ticket', () => {
  const unrelated = [{kind:'markdown'}, {kind:'note'}, {planned:true}, {deliveryPending:true}]
    .map((fields,i) => card('other'+i,'waiting',fields));
  for (const c of unrelated) {
    const day = view([ticket(1)],{state:layout([c])});
    assert.equal(day.all[0].match,null);
    assert.equal(day.waiting.length,0);
  }
  const day = view([ticket(1)],{state:layout([...unrelated,card('session','idle')])});
  assert.equal(day.all[0].match.id,'session');
});

test('the v1 template and derivatives retain the brief and explicit taskList', () => {
  assert.deepEqual(registry.issues,[]);
  assert.equal(registry.byKey('w').view.kind,'linearPipeline');
  assert.equal(spec.view.kind,'dailyBrief');
  assert.equal(registry.byKey('r').view.kind,'taskList');
  const focus = registry.byKey('i');
  assert.equal(focus.view.kind,'dailyBrief');
  assert.equal(focus.opts.sessions,'workspace');
  assert.ok(focus.opts.briefPrompt.includes('release'));
  const chinese = resolvePlugins([base,plugin('examples/focus.zh-CN.json')]).byCommand('focus');
  assert.ok(chinese.opts.briefPrompt.includes('上线'));
  const state = layout([card('other','waiting',{ws:'/app'})]);
  assert.equal(view([],{state}).count,1);
  assert.equal(view([],{spec:focus,state}).count,0);
  for (const opts of [{briefPrompt:'a'.repeat(401)},{briefPrompt:42},{sessions:'remote'},{briefPrompt:'a\nb'}]) {
    const bad = {file:'bad',content:JSON.stringify({extends:'work-station@0.1',opts})};
    assert.equal(resolvePlugins([base,bad]).issues.length,1);
  }
});

test('calendar days remain intact in the local zone, including leap day and year boundaries', () => {
  assert.equal(dayKey(now),'2026-12-26');
  const allDay = deadline({due:'2026-12-26'},now);
  assert.equal(allDay.label,'今天截止');
  assert.equal(clock(allDay.at),'23:59');
  assert.equal(deadline({due:'2026-12-25'},now).overdue,true);
  assert.equal(deadline({due:'2026-12-26'},+new Date(2026,11,27)).overdue,true);
  assert.equal(deadline({due:'2027-01-03'},now).label,'2027-01-03');
  assert.equal(deadline({due:'2028-02-29'},now).day,'2028-02-29');
  assert.equal(deadline({due:'2027-02-29'},now).unknown,true);
  assert.equal(deadline({},now),null);
  assert.equal(deadline({due:'0'},now),null);
});

test('Graph offsets, Windows and IANA zones, DST gaps and folds are explicit', () => {
  const due = (value,zone) => deadline({due:value,dueZone:zone},now);
  const cn = due('2026-12-26T09:30:00.1234567','China Standard Time');
  assert.equal(cn.at,Date.parse('2026-12-26T01:30:00.123Z'));
  assert.equal(due('2026-12-26T09:30:00+08:00','UTC').at,Date.parse('2026-12-26T01:30:00Z'));
  assert.equal(due('2026-06-20T09:30:00','Pacific Standard Time').at,Date.parse('2026-06-20T16:30:00Z'));
  assert.equal(due('2026-12-26T09:30:00','America/Los_Angeles').at,Date.parse('2026-12-26T17:30:00Z'));
  for (const [value,zone] of [['2026-03-08T02:30:00','America/Los_Angeles'],['2026-11-01T01:30:00','Pacific Standard Time'],
    ['2026-12-26T12:00:00','Unknown Region'],['2026-12-26T12:00:00',''],['bad','UTC']]) {
    const result = due(value,zone);
    assert.ok(result.unknown && !result.overdue && !result.today);
  }
});

test('Feishu all-day dates and absolute times do not share a midnight cutoff', () => {
  const due = String(Date.UTC(2026,11,26));
  const all = deadline({due,dueAllDay:true},now);
  assert.equal(all.day,'2026-12-26'); assert.ok(all.today && !all.overdue);
  assert.equal(deadline({due},now).at,+due);
  assert.equal(deadline({due:String(+new Date(at(8)))},now).overdue,true);
});

test('one authoritative issue and the matching sources yield one decision with the earliest deadline', () => {
  const items = [mail(2,{title:'请处理 PAY-1',due:at(11)}),ticket(1,{due:'2026-12-26',priority:1}),
    ticket(3,{source:'feishu.my_tasks',code:'F3',title:'验证',body:'跟进 pay-1。'})];
  const d = view(items,{state:layout([card('c','idle')])});
  assert.equal(d.count,1); assert.equal(d.risks.length,1);
  const t = d.today[0]; assert.equal(t.id,'1'); assert.equal(t.items.length,3); assert.equal(t.match.id,'c');
  assert.equal(t.date.item.id,'2'); assert.equal(dueText(t),'11:00');
  assert.equal(checkStamp(items),checkStamp([...items].reverse()));
});

test('ambiguous references, partial identifiers, duplicate authorities and multiple candidate cards stay apart', () => {
  const primary = ticket(1);
  for (const text of ['PAY-10','XPAY-1','PAY-1-1','PAY-1 and PAY-2','x_PAY-1','PAY-1_3','same title']) {
    assert.equal(view([primary,mail(2,{title:text})]).all.length,2);
  }
  const alt = ticket(3,{code:'PAY-1',account:'another'});
  assert.equal(view([primary,alt,mail(2,{title:'PAY-1'})]).all.length,3);
  const duplicate = view([primary],{state:layout([card('x','idle'),card('y','idle')])});
  assert.equal(duplicate.all[0].match,null);
  assert.equal(view([primary],{state:layout([card('q','waiting',{ws:'/app'})])}).all[0].match,null);
  const distinct = view([mail(2,{title:'PAY-1',due:at(10)}),mail(3,{title:'PAY-1',due:at(12)})],{state:layout([card('x','working')])});
  assert.equal(distinct.today.length,2);
});

test('notes, Markdown, unstarted plans and drafts never become the automatic continuation', () => {
  const cards = [{kind:'note'},{kind:'markdown'},{planned:true},{draft:'private draft'},{deliveryPending:true}];
  for (const extra of cards) {
    const d = view([ticket(1,{priority:1})],{state:layout([card('other','idle',extra)])});
    assert.equal(d.today[0].match,null);
    assert.equal(d.checks.length,extra.deliveryPending ? 1 : 0);
  }
  const state = layout([card('a','saved'),card('b','planned'),card('note','working',{kind:'note'})]);
  const d = view([ticket(1,{priority:1})],{state});
  assert.equal(d.today[0].match.id,'a');
  assert.deepEqual(d.running,[]);
});

test('session numbers follow canvas order even when a namesake is hidden, busy, or in another agent', () => {
  const state = layout([
    card('first','planned',{planned:true}), card('second','waiting',{question:'请确认要切换到灰度吗？'}),
    card('other','working',{agent:'pi'}), card('third','working'), card('fourth','working',{ws:'/app'}),
  ]);
  const d = view([],{state});
  const html = daily(props(d,{state}),d);
  assert.ok(html.includes('请确认要切换到灰度吗？'));
  assert.ok(html.includes('#2 PAY-1 · 退款') && html.includes('#3 PAY-1 · 退款'));
  assert.ok(!html.includes('#1 PAY-1') && !html.includes('#4 PAY-1'));
  assert.match(html,/class="agent-name" data-agent="pi"/);
  assert.equal(d.waiting[0].title,'PAY-1 · 退款');
  assert.equal(state.cards[1].title,'PAY-1 · 退款');
});

test('the confirmation shows the original number and dispatch uses only the selected card and session IDs', () => {
  const state = layout([card('a','saved',{planned:true}),card('b','saved',{sid:'stable-id'})]);
  const data = emptyData(), item = ticket(1,{priority:1});
  assert.deepEqual(choices(state,data,state.ws).map(c=>c.id),['b']);
  const d = view([item],{state});
  const html = daily(props(d,{state,expanded:'1'}),d);
  assert.ok(html.includes('#2 PAY-1 · 退款'));
  const route = plan(spec,{target:'existing',workspace:state.ws,card:'b',item,related:[]},state,data);
  assert.equal(route.card,'b');
  assert.equal(route.sid,'stable-id');
  assert.ok(!JSON.stringify(route).includes('#2'));
  const preview = previewFields({state},route,item.title);
  assert.ok(preview.includes('接续「#2 PAY-1 · 退款」'));
  assert.ok(preview.includes('class="vc-code vc-prompt">退款重试 1</pre>'));
  assert.throws(()=>plan(spec,{target:'existing',workspace:state.ws,card:'a'},state,data),/请选择原会话/);
});

test('authentication, failed requests, blocked sessions and uncertain input stay visible, a clean exit stays quiet', () => {
  const state = layout([card('a','error',{detail:'请检查登录或密钥'}),card('b','blocked'),
    card('c','exited',{detail:'退出码 1'}),card('d','exited'),card('e','waiting',{detail:'目录信任'}),
    card('f','working',{deliveryPending:true,planned:true,draft:'do not include secret text'})]);
  const d = view([],{state});
  assert.deepEqual(d.running,[]);
  assert.equal(d.waiting.length,4);
  assert.equal(d.count,5);
  assert.equal(d.risks.length,4);
  assert.equal(d.checks.find(x=>x.id==='f').prompt,'核对上次发送');
  const html = daily(props(d,{state}),d);
  for (const text of ['请检查登录或密钥','无法启动','退出码 1','目录信任','核对上次发送']) assert.ok(html.includes(text),text);
  assert.ok(!html.includes('secret text'));
  const linked = view([ticket(1,{priority:1})],{state:layout([state.cards[0]])});
  assert.equal(linked.count,1);
  assert.equal(linked.waiting[0].linked.id,'1');
  assert.equal(linked.risks.length,1);
});

test('a mail thread is scoped to an account and does not merge unrelated conversations', () => {
  const items = ['joe','joe','sue'].map((account,i)=>mail(i,{thread:'same',account}));
  assert.equal(view(items).all.length,2);
  assert.equal(view(items.map(i=>({...i,thread:''}))).all.length,3);
});

test('urgent is not a deadline and today in a stale mail or modification time is not a new request', () => {
  const today = mail(1,{title:'请今天下班前确认预算',received:at(8)});
  const d = view([today,mail(2,{title:today.title,received:at(9,0,-1),updated:at(9)}),
    ticket(3,{priority:1}),ticket(4,{stage:'Blocked'}),ticket(5,{priority:2,updated:at(9)}),
    mail(6,{title:'今天开会',received:at(8)}),mail(7,{title:'请明天确认',received:at(8)})]);
  assert.equal(d.today.length,3);
  assert.equal(d.risks.length,2); assert.ok(!d.today.some(t=>t.due));
  assert.deepEqual(d.rest.map(t=>t.id).sort(),['2','5','6','7']);
  assert.equal(dueText(d.today.find(t=>t.id==='1')),'来信提到今天');
});

test('missed and near deadlines outrank AI preferences, and unknown dates stay unconfirmed', () => {
  const later = ticket(1,{due:at(15)}), other = ticket(2,{due:at(10)}), missed = ticket(3,{due:at(8)});
  const noDate = ticket(4), unknown = mail(5,{due:'2026-12-26T11:00:00',dueZone:'unknown'});
  const insights = new Map([[checkStamp([later]),{order:'later'}],[checkStamp([noDate]),{order:'first'}]]);
  const d = view([later,other,missed,noDate,unknown],{insights});
  assert.deepEqual(d.today.map(t=>t.id),['3','2','4','1']);
  assert.equal(d.rest[0].date.unknown,true);
  assert.equal(d.risks.length,2);
  assert.equal(view([{...noDate,version:'2'}],{insights}).today.length,0);
});

test('working cards are observable but not assigned to the user, waiting takes precedence and a turn is not a verdict', () => {
  const items = [ticket(1,{due:at(10)})];
  const state = layout([card('c','working'),card('d','done',{title:'other'})]);
  const d = view(items,{state});
  assert.equal(d.count,0); assert.equal(d.running.length,1); assert.equal(d.risks.length,1);
  assert.equal(d.running[0].linked.id,'1'); assert.equal(packet(d).count,0);
  state.cards[0].status='waiting';
  const wait = view(items,{state});
  assert.equal(wait.count,1); assert.equal(wait.waiting[0].id,'c');
  assert.equal(view([],{state}).count,1);
  assert.equal(question({preview:['old?','\x1b[31m是否保留旧版入口？\x1b[0m','? for shortcuts']}),'是否保留旧版入口？');
});

test('run claims prevent duplicate handoffs, highlight new mail and distinguish draft, pause, review and completion', () => {
  const item = ticket(1), run = { id:'flow', inputs:[item], plugin:spec.id, card:'dev', workspace:'/pay', agent:'codex' };
  const state = layout([card('dev','done'),card('review','working',{title:'review'})]);
  const data = phase => ({ runs:[{...run,phase,reviewCard:'review'}] });
  const done = view([item],{data:data('doing'),state});
  assert.equal(done.all.length,0); assert.equal(done.waiting[0].prompt,'核对本轮结果');
  assert.equal(view([item],{data:data('reviewing'),state}).running.length,1);
  for (const phase of ['draft','reviewDraft','verdict','uncertain','paused']) {
    const d = view([item],{data:data(phase),state}); assert.equal(d.waiting.length,1);
  }
  const fresh = view([item,mail(2,{title:'补充 PAY-1'})],{data:data('working'),state});
  assert.equal(fresh.waiting[0].prompt,'有新增资料'); assert.equal(fresh.all.length,0);
  const modified = view([{...item,version:'2'}],{data:data('working'),state});
  assert.equal(modified.waiting[0].risk,'原文有变化');
});

test('later is reversible, bounded by the deadline, and invalidated by updates or day rollover', () => {
  const state = layout(), item = ticket(1,{due:at(10)}), d=view([item],{state});
  const context = {state,spec,day:d.day,now};
  state.pluginDay = chooseDay(context,d.today[0],'later');
  const later = view([item],{state});
  assert.equal(dueText(later.later[0]),'10:00 再看');
  assert.deepEqual(later.today,[]); assert.equal(later.risks.length,1);
  assert.equal(view([{...item,version:'2'}],{state}).later.length,0);
  assert.equal(view([item],{state,now:+new Date(at(10,1))}).today.length,1);
  state.pluginDay = chooseDay(context,d.today[0],null);
  assert.equal(view([item],{state}).later.length,0);
  const unknown = ticket(2,{body:'business context is private'});
  state.pluginDay = chooseDay(context,view([unknown],{state}).rest[0],'pin');
  assert.equal(view([unknown],{state}).today[0].pinned,true);
  assert.equal(view([unknown],{state,now:+new Date(at(9,0,1))}).today.length,0);
  assert.doesNotMatch(JSON.stringify(state.pluginDay),/business|退款/);
});

test('bounded advisory requests contain only references and purpose, can select one or the next batch', () => {
  const items = Array.from({length:40},(_,n)=>ticket(n,{body:'private content',url:'https://private.example'}));
  const d = view(items);
  const q = packet(d);
  assert.equal(q.groups.length,12);
  assert.doesNotMatch(JSON.stringify(q.topics),/private|title|url|body/);
  assert.equal(packet(d,null,'18').groups[0].items[0].id,'18');
  const insights = new Map(q.groups.map(g=>[g.stamp,{order:'later'}]));
  const next = packet(view(items,{insights}),'more');
  assert.equal(next.groups.length,12); assert.equal(next.groups[0].items[0].id,'12');
  const many = items.flatMap(t=>[t,...[1,2,3].map(n=>mail(t.id+'-'+n,{title:t.code}))]);
  const bounded = packet(view(many));
  assert.equal(bounded.count,24); assert.ok(bounded.groups.every(g=>g.items.length<=3));
});

test('source failures, partial and stale caches are called out, even when the queue is empty', () => {
  const d = view([]);
  const feed = {source:'linear.mine',connected:true,at:now};
  const ui = extra=>daily(props(d,extra),d);
  assert.match(ui({syncErrors:new Map([['linear.mine','token']])}),/未同步/);
  assert.match(ui({feeds:[{...feed,connected:false}]}),/未同步/);
  assert.match(ui({feeds:[{...feed,more:true}]}),/尚有未同步/);
  assert.match(ui({feeds:[{...feed,at:now-3600000}]}),/缓存/);
  assert.match(ui({feeds:[feed]}),/1\/3 来源/);
  assert.doesNotMatch(ui({}),/全部完成|全部同步|一切正常/);
});

test('model copy, raw excerpts and terminal prompts render as text, never markup or links', () => {
  const bad = '"><img src=x onerror="notCode()">', item = ticket(1,{title:bad,body:bad});
  const insights = new Map([[checkStamp([item]),{source:item.id,quote:bad,action:bad,why:bad,order:'first'}]]);
  const state = layout([card('w','waiting',{title:bad,question:bad})]);
  const d = view([item],{state,insights});
  const html = daily(props(d,{state,expanded:'1'}),d) + evidence([item],now,false,d.today[0].suggestion);
  assert.doesNotMatch(html,/<img|href=/);
  assert.match(html,/&lt;img/);
});

test('tutorial switches from delegating to drafting a reply without claiming a live account', () => {
  const sample = sandbox(spec);
  const d = mode=>briefing({...sample,spec,status:c=>c.status,insights:sample.modes[mode]});
  assert.equal(d('release').today[0].reply,false); assert.equal(d('quick').today[0].reply,true);
  assert.equal(d('local').today[0].suggestion,undefined);
  assert.equal(d('local').today.length,3);
  assert.equal(d('quick').waiting.length,1);
  assert.equal(d('quick').running.length,2);
});

test('an approval is a personal decision, flagged FYI mail never auto-composes a reply', () => {
  const d = view([ticket(1,{title:'请审批上线申请',due:at(10)}),mail(2,{title:'FYI 成本报表',due:at(11)}),
    mail(3,{title:'请回复设计组',due:at(12)})]);
  assert.deepEqual(d.today.map(t=>t.hint),['personal','personal','reply']);
  assert.equal(d.today[0].personal,true);
  assert.match(daily(props(d),d),/data-op="decide"/);
  assert.equal(packet(d).topics[0].hint,'personal');
});

test('an undated follow-up reappears as a personal choice, even after being deferred', () => {
  const state = layout(), item=ticket(4), d=view([item],{state});
  state.pluginDay=chooseDay({state,spec,day:d.day,now},d.rest[0],'later');
  assert.equal(view([item],{state}).later.length,1);
  const next=view([item],{state,now:now + 3600001});
  assert.ok(next.today[0].pinned && !next.today[0].date);
});

test('a waiting question gets a single primary action when no outside work is pending', () => {
  const state=layout([card('c','waiting',{question:'是否切回旧版本？'})]);
  const d=view([],{state});
  const html = daily(props(d,{state}),d);
  assert.equal((html.match(/是否切回旧版本/g)||[]).length,1);
  assert.equal((html.match(/data-op="signal"/g)||[]).length,1);
});

test('demo attachment remains running until an actual event and is freed after cancellation', () => {
  const sample=sandbox(spec);
  const d=()=>briefing({...sample,spec,status:c=>c.status});
  const t=d().today[0];
  const run=sample.dispatch({id:'attach',plugin:spec.id,items:t.items,workspace:'/pay',agent:'codex',card:t.match.id,review:true});
  assert.ok(d().running.some(s=>s.id==='attach'));
  sample.next(run,'turn');
  assert.equal(d().waiting.find(s=>s.id==='attach').prompt,'核对本轮结果');
  assert.ok(!run.reviewCard);
  sample.next(run,'cancel');
  assert.equal(d().today[0].match.id,'demo-original');
});
