import './fixtures/zh-CN.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/language.js';
import { matches, resolveChoice, sessionIndex } from '../src/session-switcher.js';

function setup() {
  const project = '/home/one/shop', other = '/home/two/shop';
  const card = (id, status, props = {}) => ({ id, title:'订单校验', ws:project, agent:'codex', status, ...props });
  const state = {
    workspaces:[{ path:project, name:'shop' }, { path:other, name:'shop' }],
    cards:[
      card('a','idle', { branch:'hotfix/Auth', sid:'a1', draft:'secret-draft', preview:['screen-only'] }),
      card('b','waiting'), card('c','starting',{ws:other, agent:'pi'}),
      card('d','working',{stationRun:'run'}), card('e','blocked'), card('f','error'),
      card('x','exited'), card('y','exited'), card('s','saved',{stationRun:'planned'}),
      card('n','idle',{kind:'note'}), card('md','waiting',{kind:'markdown'}),
    ],
    archive:[card('old','saved',{ws:other}), card('live','waiting',{agent:'droid'})],
  };
  const host = {
    current:()=> 'a', tilde:path=>path.replace('/home','~'), statusOf:c=>c.status,
    snaps:new Map([['x',{exitCode:0}],['y',{exitCode:9}],['a',{screen:'not-indexed'}]]),
    details:new Map([['b','等你回答']]),
  };
  return { state, host };
}

test('strip counts all projects, keeps live archived agents and ignores non-session cards', () => {
  const {state,host} = setup();
  const compact = sessionIndex(state,host,false);
  const {counts,rows} = sessionIndex(state,host,true);
  assert.deepEqual(compact, {counts, rows:[]});
  assert.deepEqual(counts, {all:11,pending:5,running:2,unread:0,archived:2});
  assert.deepEqual(matches(rows,'pending','').map(x=>x.id), ['b','e','f','y','live']);
  assert.deepEqual(matches(rows,'running','').map(x=>x.id), ['c','d']);
  assert.deepEqual(matches(rows,'archived','').map(x=>x.id), ['live','old']);
  assert.ok(rows.find(r=>r.id==='a').current);
  assert.equal(rows.find(r=>r.id==='s').detail,'未启动');
  assert.ok(rows.slice(0,5).every(row=>row.pending));
  assert.equal(rows.at(-1).id,'old');
});

test('unread replies are searchable across projects and archives without obscuring the live status', () => {
  const {state,host} = setup();
  const completedAt = Date.now() - 185000;
  Object.assign(state.cards[0], {completedAt, readThrough: completedAt});
  state.cards[1].completedAt = state.archive[0].completedAt = completedAt;
  const get = () => sessionIndex(state,host,true);
  assert.deepEqual(sessionIndex(state,host,false).counts, {all:11,pending:5,running:2,unread:2,archived:2});
  const rows = matches(get().rows,'unread','');
  assert.deepEqual(rows.map(r=>r.id), ['b','old']);
  assert.equal(rows[0].detail,'等你回答');
  assert.equal(rows[0].reply, '未读 · 3 分钟前');
  assert.deepEqual(matches(get().rows,'all','未读').map(r=>r.id), ['b','old']);
  assert.equal(matches(get().rows,'unread','已收起')[0].id,'old');
  state.cards[1].readThrough = Date.now();
  assert.equal(resolveChoice(matches(get().rows,'unread',''),rows[0]),undefined);
});

test('pending Codex questions are searchable in both scopes without indexing the question text', () => {
  const { state, host } = setup();
  host.snaps.set('d', { pendingQuestions: 2, screen: 'sensitive-question' });
  const { rows } = sessionIndex(state, host, true);
  for (const scope of ['pending', 'running']) {
    const [row] = matches(rows, scope, '待答 进行中');
    assert.equal(row.id, 'd');
    assert.equal(row.detail, '待答 2 · 执行中');
    assert.equal(row.rank, 0);
  }
  assert.deepEqual(matches(rows, 'all', 'sensitive-question'), []);
});

test('switching language keeps the same pending session and updates the question count', t => {
  const { state, host } = setup();
  const snap = { pendingQuestions: 1 };
  host.snaps.set('d', snap);
  const detail = () => sessionIndex(state, host, true).rows.find(row => row.id === 'd').detail;
  t.after(() => setLanguage('zh-CN'));
  setLanguage('en');
  assert.equal(detail(), '1 question · Working');
  snap.pendingQuestions = 3;
  assert.equal(detail(), '3 questions · Working');
  setLanguage('zh-CN');
  assert.equal(detail(), '待答 3 · 执行中');
});

test('a retry remains a running session and can be found by its live detail', () => {
  const { state, host } = setup();
  host.details.set('d', '正在重连 · 第 3 次');
  const { rows } = sessionIndex(state, host, true);
  const [retry] = matches(rows, 'running', '重连');
  assert.equal(retry.id, 'd');
  assert.equal(retry.detail, '正在重连 · 第 3 次');
  assert.equal(retry.pending, false);
});

test('search combines metadata and status, never searching drafts, preview or terminal text', () => {
  const {state,host} = setup();
  const {rows} = sessionIndex(state,host,true);
  const ids = (q,filter='all')=>matches(rows,filter,q).map(x=>x.id);
  assert.deepEqual(ids('   HotFIX  订单  CoDeX  '),['a']);
  assert.deepEqual(ids('＃２ 校验 等你回答'),['b']);
  assert.deepEqual(ids('~/two/shop PI 进行中'),['c']);
  assert.deepEqual(ids('Droid 等待回应'),['live']);
  assert.deepEqual(ids('/home/two shop','archived'),['old']);
  for (const word of ['secret-draft','screen-only','not-indexed']) assert.deepEqual(ids(word),[]);
  assert.equal(rows.find(r=>r.id==='b').project,'~/one/shop');
  assert.equal(state.cards[1].title,'订单校验');
});

test('a live refresh follows the selected identity, never a result index or replacement session', () => {
  const {state,host} = setup();
  const get = () => sessionIndex(state,host,true).rows;
  const choice = get().find(r=>r.id==='a');
  host.snaps.set('a',{activity:900});
  state.cards[0].status='waiting';
  assert.equal(resolveChoice(get(),choice).id,'a');
  const waiting = matches(get(),'pending','');
  assert.equal(waiting[0].id,'a');
  state.cards[0].status='done';
  assert.equal(resolveChoice(matches(get(),'pending',''),choice),undefined);
  for (const replacement of [{id:'z'},{sid:'a2'},{agent:'pi'},{ws:'/another'},{archived:true}]) {
    assert.equal(resolveChoice([{...choice,...replacement}],choice),undefined);
  }
  assert.equal(resolveChoice([],choice),undefined);
});

test('empty canvas, unconfigured and stale project references have no navigation targets', () => {
  const {state,host} = setup();
  state.workspaces = [];
  const empty = sessionIndex(state,host,true);
  assert.deepEqual(empty,{counts:{all:0,pending:0,running:0,unread:0,archived:0},rows:[]});
  assert.deepEqual(matches([], 'all', '  '),[]);
});
