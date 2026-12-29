import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolvePlugins } from '../src/plugins/registry.js';
import { inbox, plan, defaults, matching, stages, statusLabel, ref, choices, emptyData, progress, badge, hasNewerInput, pendingCounter } from '../src/plugins/inbox.js';
import { projectRuns, pairs, policy, effectiveStatus, flowSummary } from '../src/plugins/canvas.js';
import { sandbox } from '../src/plugins/demo.js';
import { graph, list, detail, actions, versionDiff } from '../src/plugins/views.js';

const content = readFileSync(new URL('../plugins/work-station.json', import.meta.url), 'utf8');
const spec = resolvePlugins([{ file: 'builtin', content, builtin: true }]).baseByRef('work-station@0.1');
const state = () => ({ ws: '/checkout', cards: [], archive: [], workspaces: [{ name: 'checkout', path: '/checkout' }] });
const item = { id: 'item-1', code: 'P-4', title: '退款', source: 'linear.mine', project: 'PAY', version: 'v1' };
const run = { id: 'run-1', workspace: '/checkout', card: 'dev', agent: 'codex', phase: 'draft', review: true, inputs: [item] };

test('sidebar counts match each filtered inbox and update with shared claims and revised snapshots', () => {
  const personal = {...spec,id:'personal',opts:{sources:['file.team']}};
  const data = {...emptyData(),revision:0,items:[item,{...item,source:'manual',id:'m'},{...item,source:'file.team',id:'f'}]};
  const first = pendingCounter(data);
  assert.deepEqual([first(spec), first(personal)], [2,2]);
  const original = inbox(data,spec);
  assert.equal(original,inbox(data,spec));
  data.revision++; data.runs.push({...run,inputs:[data.items[2],data.items[1]]});
  const next = pendingCounter(data);
  assert.notEqual(original,inbox(data,spec));
  for (const p of [spec,personal]) assert.equal(next(p),inbox(data,p).pending.length);
  assert.deepEqual([next(spec), next(personal)], [1,0]);
  assert.equal(first(personal),2);
});

test('reader fallback follows the correct snapshot and keeps task bodies out of the layout', () => {
  const r = { ...run, inputs: [{ ...item, body: '第一稿\u001b[31m' }], reviewInputs: [{ ...item, body: '新版要求' }],
    notes: '私人备注', feedback: '复审反馈', delivery: '开发摘要', verification: '实测', reviewCard: 'check', phase: 'reviewDraft' };
  const s = state(), bindings = projectRuns(s, [r]);
  const dev = flowSummary(bindings.get('dev')), review = flowSummary(bindings.get('check'));
  assert.equal(flowSummary(null), '');
  assert.match(dev, /第一稿.*私人备注.*复审反馈.*开发摘要.*实测/s);
  assert.doesNotMatch(dev, /新版要求|\u001b/);
  assert.match(review, /新版要求.*实测/s);
  assert.doesNotMatch(review, /第一稿|私人备注|开发摘要/);
  assert.doesNotMatch(JSON.stringify(s), /第一稿|新版要求|复审反馈/);
});

test('sample is isolated, does not confuse turn end with delivery and preserves both versions', () => {
  const trial = sandbox(spec);
  const group = inbox(trial.data, spec);
  assert.equal(group.pending.length, 5);
  assert.equal(group.active.length, 1);
  const f = defaults(spec, group.pending[0], trial.state);
  f.related = [ref(group.pending[1].item)];
  const p = plan(spec, f, trial.state, trial.data);
  const r = trial.dispatch(p);
  assert.equal(trial.dispatch(p), r);
  assert.equal(inbox(trial.data, spec).pending.length, 3);
  trial.next(r, 'turn'); assert.equal(r.phase, 'doing');
  assert.ok(!r.reviewCard);
  trial.next(r, 'change'); assert.equal(r.phase, 'paused');
  assert.ok(!r.reviewCard);
  trial.next(r, 'useNew');
  assert.notEqual(r.inputs[0].version, r.reviewInputs[0].version);
  assert.notEqual(r.sid, r.reviewSid);
  assert.deepEqual(stages(r).map(n => n.title), ['原始任务', '已交付', '复审中', '等待交付']);
  trial.next(r, 'reviewed'); trial.next(r, 'accept');
  assert.equal(inbox(trial.data, spec).history.length, 1);
  assert.equal(sandbox(spec).data.items.length, 6);
});

test('attaching an existing card is explicit and never falls through to a fresh auto run', () => {
  const s = state(), d = emptyData();
  s.cards.push({ id: 'c1', title: '原始会话', ws: s.ws, sid: 'sid-existing', agent: 'pi' });
  const form = defaults(spec, { item }, s);
  form.target = 'existing';
  assert.throws(() => plan(spec, form, s, d));
  form.card = 'c1';
  const p = plan(spec, form, s, d);
  assert.equal(p.sid, 'sid-existing');
  assert.equal(p.agent, 'pi');
  form.auto = true;
  assert.throws(() => plan(spec, form, s, d));
  form.auto = false;
  d.runs = [{ ...run, card: p.card }];
  assert.deepEqual(choices(s, d, s.ws), []);
  assert.throws(() => plan(spec, form, s, d));
  const bindings = projectRuns(s, [{ ...run, attached: true, card: p.card, agent: 'pi', sid: p.sid }]);
  assert.equal(s.cards[0].title, '原始会话');
  assert.equal(policy(bindings.get(p.card), s.cards[0]).strict, true);
  assert.ok(policy(bindings.get(p.card), { ...s.cards[0], sid: 'other' }).blocked);
});

test('projection is idempotent, preserves user coordinates and leaves archived or missing targets alone', () => {
  const s = state();
  projectRuns(s, [run]); projectRuns(s, [run]);
  assert.equal(s.cards.length, 1);
  s.cards[0].x = 246;
  const ghost = pairs(s.cards, [run])[0];
  assert.equal(ghost.ghost, true);
  const next = { ...run, reviewCard: 'review', phase: 'reviewDraft' };
  projectRuns(s, [next]); projectRuns(s, [next]);
  assert.equal(s.cards.length, 2);
  assert.equal(s.cards[0].x, 246);
  assert.equal(s.cards[1].x, ghost.to.x);
  assert.equal(pairs(s.cards, [next])[0].ghost, false);
  s.archive.push(s.cards.pop());
  projectRuns(s, [next]);
  assert.equal(s.cards.length, 1);
  assert.equal(pairs(s.cards, [next]).length, 0);
  projectRuns(s,[{ ...run, attached: true, card: 'missing' }]);
  assert.equal(s.cards.length, 1);
});

test('a managed card has no implicit terminal launch while active or unbound', () => {
  const s = state();
  const r = { ...run, phase: 'working', auto: true };
  const first = projectRuns(s, [r]).get('dev');
  assert.equal(effectiveStatus(first, 'saved'), 'working');
  assert.ok(policy(first, s.cards[0]).blocked);
  const second = projectRuns(s,[{...r, phase:'verdict', delivery:'proof',sid:'sid-1'}]).get('dev');
  assert.equal(policy(second, s.cards[0]).strict,true);
  assert.equal(effectiveStatus(second, 'saved'), 'done');
  assert.equal(s.cards[0].sid, 'sid-1');
  assert.equal(effectiveStatus(second, 'waiting'), 'waiting');
  assert.equal(statusLabel.waiting,'等你回应');
});

test('guided card resume stays strict after a late session ID, archiving or an app restart', () => {
  const s = state();
  const waiting = projectRuns(s, [run]).get(run.card);
  const c = s.cards[0];
  assert.equal(policy(waiting, c).strict, false);
  c.startedAt = 10;
  assert.equal(policy(waiting, c).strict, true);
  c.sid = 'late';
  const done = {...run, phase:'accepted'};
  s.archive.push(s.cards.pop());
  const restored = projectRuns(s, [done]);
  assert.equal(s.cards.length, 0);
  assert.equal(policy(restored.get(c.id), c).strict, true);
  assert.ok(policy(undefined, c).blocked);
  assert.deepEqual(policy(undefined, {id:'ordinary'}), {});
});

test('shared claims hide tasks in other views, with no fuzzy matching of identical titles', () => {
  const same = { ...item, id:'item-2', source:'outlook.flagged' };
  const d = { ...emptyData(), items:[item,same], runs:[{ ...run,plugin:'other-plugin' }] };
  const group = inbox(d,spec);
  assert.deepEqual(group.pending.map(row => row.id),[same.id]);
  assert.equal(group.active.length,1);
  assert.equal(matching(group.all,'outlook').length,1);
  assert.equal(matching(group.all,'PAY').length,2);
  assert.equal(matching(group.all,'unrelated').length,0);
});

test('unresolved verdicts are distinct from a pass and archive hides duplicate records', () => {
  for (const [status, title] of [['changes','需修改'],['blocked','复审受阻']]) {
    const flagged = {...run,phase:'verdict',reviewStatus:status,verdict:'check this'};
    assert.equal(progress(flagged),title);
    assert.equal(badge(flagged),'alert');
    assert.equal(stages(flagged)[2].tone,'alert');
    assert.match(actions({demo:false},flagged),/primary.*sendBack/);
  }
  const data = {...emptyData(),hidden:[item],runs:[{...run,phase:'accepted'}]};
  assert.equal(inbox(data,spec).history.length,1);
  assert.match(actions({data},data.runs[0]),/reopen/);
  data.runs[0].phase = 'returned';
  data.hidden = [];
  data.items = [item];
  assert.equal(inbox(data,spec).pending.length,1);
  assert.equal(pairs([{id:run.card}],data.runs).length,0);
});

test('compare the last reviewed version and retain separate controls for newer local archives', () => {
  const second = {...item, title:'<新版>', version:'v2'};
  const third = {...item, title:'<下一版>', version:'v3'};
  const accepted = {...run, phase:'accepted', reviewInputs:[second]};
  const data = {...emptyData(), hidden:[second], runs:[accepted]};
  assert.equal(inbox(data,spec).history.length,1);
  assert.match(actions({data},accepted),/reopen/);
  data.hidden = [third];
  assert.equal(inbox(data,spec).history.length,2);
  assert.doesNotMatch(actions({data},accepted),/reopen/);
  data.hidden = [];
  data.items = [second];
  assert.equal(inbox(data,spec).pending[0].prior,null);
  assert.equal(hasNewerInput(accepted,data),false);
  data.items = [third];
  assert.equal(hasNewerInput(accepted,data),true);
  const row = inbox(data,spec).pending[0];
  assert.equal(row.prior.version,'v2');
  const html = versionDiff(row.prior,row.item);
  assert.match(html,/&lt;新版&gt;.*&lt;下一版&gt;/s);
  assert.doesNotMatch(html,/<新版>|<下一版>/);
});

test('task, agent, project, revision and source strings are treated as text, never HTML', () => {
  const raw = '<img src=x onerror="throw 1">';
  const untrusted = { ...item, title:raw,code:raw,body:raw,version:raw };
  const unsafe = { ...run, inputs:[untrusted],agent:raw };
  assert.ok(!graph(unsafe).includes('<img'));
  const s = state(), row = {item:untrusted,kind:'pending',id:item.id};
  s.workspaces[0].name = raw;
  const h = {state:s, data:{...emptyData(),items:[untrusted]},spec,routing:spec,agents:[{id:raw,available:true}],
    selectedRow:()=>row,forms:new Map(),form:defaults(spec,row,s),host:{tilde:v=>v},feeds:[],tab:'all',search:''};
  for (const html of [list(h),detail(h)]) {
    assert.ok(!html.includes('<img'));
    assert.ok(html.includes('&lt;img'));
  }
});
test('isolated dispatch is opt-in and both projected cards use the same physical checkout', () => {
  const s = state(), d = emptyData();
  const f = defaults(spec, {item}, s);
  f.isolated = true;
  assert.equal(plan(spec, f, s, d).isolated, false);
  f.auto = true;
  assert.equal(plan(spec, f, s, d).isolated, true);
  const r = { ...run, worktree:'/worktrees/unit', phase:'accepted', auto:true, reviewCard:'rev', reviewSid:'s2', sid:'s1' };
  const binding = projectRuns(s,[r]).get('rev');
  assert.equal(s.cards.length, 2);
  assert.ok(s.cards.every(c => c.cwd === r.worktree && c.ws === s.ws));
  assert.equal(policy(binding,s.cards[1]).strict,true);
  assert.ok(policy(binding,{...s.cards[1],cwd:'/elsewhere'}).blocked);
  Object.assign(f,{target:'existing',auto:false,card:'dev'});
  assert.equal(plan(spec,f,s,d).expectedCwd,r.worktree);
});
