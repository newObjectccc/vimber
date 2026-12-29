import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { builtinAgents } from '../src/agent-status.js';
import { resolvePlugins } from '../src/plugins/registry.js';
import { sessionPairs } from '../src/plugins/paired-sessions.js';
import { policy, projectRuns, pairs, flowBadge } from '../src/plugins/canvas.js';
const isStation = spec => spec?.view.kind === 'linearPipeline';
const base = {file:'work-station.json', builtin:true,
  content:readFileSync(new URL('../plugins/work-station.json',import.meta.url),'utf8')};
const extra = patch => ({file:'mine.json',content:JSON.stringify({extends:'work-station@0.1',...patch})});
const spec = resolvePlugins([base]).byKey('w');
const feed = {source:'linear.mine', account:'team/u', connected:true, at:1};
const item = {id:'ref', version:'one', code:'APP-1', project:'APP', title:'光标丢失', body:'打开搜索\n取消时保留焦点',
  priority:2,stage:'进行中',due:'2026-12-29',comments:0,source:feed.source,account:feed.account};
const launch = () => ({id:'pair',issue:item.id,code:item.code,title:item.title,at:2,workspace:'/app',
  work:{card:'first',agent:'codex',startedAt:1}, check:{card:'second',agent:'grok',startedAt:2}});
const host = () => {
  const state = {cards:[],archive:[],workspaces:[{path:'/app',name:'app'}],ws:'/app'};
  return {state, byId:id=>state.cards.find(c=>c.id===id),status:c=>c.status,detail:()=>'',tilde:s=>s};
};

test('built-in route owns only Linear, v1 custom plugins retain their view and sources', () => {
  assert.ok(isStation(spec));
  assert.deepEqual(spec.opts.sources,['linear.mine']);
  const chain = resolvePlugins([base,extra({id:'brief',command:'brief',version:'1.0'})]);
  assert.equal(chain.byCommand('brief').view.kind,'dailyBrief');
  assert.equal(chain.byCommand('brief').opts.sources.length,3);
  assert.equal(resolvePlugins([base,extra({view:{kind:'dailyBrief'}})]).byKey('w').view.kind,'dailyBrief');
  assert.ok(isStation(resolvePlugins([base,extra({keys:{open:'<Space>v'}})]).byKey('v')));
  assert.ok(!isStation(resolvePlugins([base,extra({opts:{sources:['file.team']}})]).byKey('w')));
  assert.equal(resolvePlugins([base,extra({view:{kind:'linearPipeline'}})]).issues.length,1);
});

test('projection restores only started sessions, preserves distinct CLIs and does not duplicate archived cards', () => {
  const h=host(), pair=launch();
  pair.check.startedAt=0;
  projectRuns(h.state,sessionPairs([pair]));
  assert.deepEqual(h.state.cards.map(c=>c.agent),['codex']);
  assert.equal(pairs(h.state.cards,sessionPairs([pair])).length,0);
  pair.check.startedAt=2;
  const runs=sessionPairs([pair]);
  const bindings=projectRuns(h.state,runs);
  assert.deepEqual(h.state.cards.map(c=>c.agent),['codex','grok']);
  assert.deepEqual(h.state.cards.map(c=>c.startedAt),[1,2]);
  assert.equal(pairs(h.state.cards,runs)[0].to.id,pair.check.card);
  for (const c of h.state.cards) assert.equal(policy(bindings.get(c.id),c).strict,true);
  assert.match(flowBadge(bindings.get('second')),/验收/);
  h.state.archive.push(h.state.cards.pop());
  projectRuns(h.state,runs);
  assert.equal(h.state.cards.length,1);
  assert.ok(policy(bindings.get('first'),{...h.state.cards[0],cwd:'/elsewhere'}).blocked);
});

test('a delegation is one strict ordinary session with no acceptance or ghost edge', () => {
  const h = host();
  const {check, ...direct} = launch();
  direct.work.agent = 'gemini';
  const runs = sessionPairs([], [direct]);
  assert.equal(runs[0].roles.length, 1);
  assert.equal(runs[0].review, false);
  const bindings = projectRuns(h.state,runs);
  assert.deepEqual(h.state.cards.map(c=>c.agent), ['gemini']);
  assert.equal(policy(bindings.get('first'),h.state.cards[0]).strict,true);
  assert.match(flowBadge(bindings.get('first')),/跟进/);
  assert.equal(pairs(h.state.cards,runs).length,0);
  h.state.archive.push(h.state.cards.pop());
  projectRuns(h.state,runs);
  assert.equal(h.state.cards.length,0);
  direct.work.startedAt = 0;
  assert.deepEqual(sessionPairs([], [direct]),[]);
});

const loop = (overrides={}) => ({...launch(),flow:{
  stage:'waiting', round:1, maxRounds:3, role:'work', reports:[], ticket:'1234567890abcdef', ...overrides,
}});

test('all compatible Agent combinations keep exactly two original cards and direct the next handoff', () => {
  const installed = [...builtinAgents,'opencode','mimo','copilot','cursor-agent','devin','qwen','gemini','kimi','zcode','crush','dsh'];
  for (const work of installed) for (const check of installed) {
    const h=host(), pair=loop();
    pair.work.agent=work;
    pair.check.agent=check;
    for (const [role,round,stage,reverse] of [
      ['work',1,'waiting',false],['check',1,'waiting',false],['work',2,'queued',true],
      ['work',2,'waiting',true],['check',2,'waiting',false],['check',2,'passed',false],
    ]) {
      Object.assign(pair.flow,{role,round,stage});
      const runs=sessionPairs([pair]);
      projectRuns(h.state,runs);
      assert.equal(runs[0].reverse,reverse);
      assert.equal(runs[0].edgeTone,stage === 'passed' ? 'good' : 'live');
      assert.ok(runs[0].relation.startsWith(round + '/3'));
      assert.deepEqual(h.state.cards.map(c=>[c.id,c.agent]),[['first',work],['second',check]]);
      assert.equal(pairs(h.state.cards,runs).length,1);
    }
  }
});

test('the arrow identifies the terminal needing a first prompt', () => {
  const pair = loop({role:'work', note:'首条提示', recovery:{role:'check',text:'check.sh wait'}});
  assert.equal(sessionPairs([pair])[0].relation, '1/3 · 等待验收接入');
});

test('an idle card cannot turn a relay alert into a passing edge', () => {
  for (const stage of ['exhausted','blocked','missing','uncertain'])
    assert.equal(sessionPairs([loop({stage})])[0].edgeTone,'alert');
  assert.equal(sessionPairs([loop({stage:'stopped'})])[0].edgeTone,'dim');
  assert.equal(sessionPairs([launch()])[0].relation,'监听');
});
