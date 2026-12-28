import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolvePlugins } from '../src/plugins/registry.js';
import { sessionPairs } from '../src/plugins/linear/projection.js';
import { policy, projectRuns, pairs, flowBadge } from '../src/plugins/canvas.js';
import { isStation, watch, mark, changes, ranked, acknowledge, nextStep, runInfo } from '../src/plugins/linear/activity.js';
import { Draft, draftTarget, plan } from '../src/plugins/linear/drafts.js';
import { guide, keyboard } from '../src/plugins/linear/keys.js';
import { markdown } from '../src/plugins/linear/markdown.js';
import { foldersAt, parentPath } from '../src/plugins/linear/folders.js';
import { page, editorPage } from '../src/plugins/linear/view.js';

const base = {file:'work-station.json', builtin:true,
  content:readFileSync(new URL('../plugins/work-station.json',import.meta.url),'utf8')};
const extra = patch => ({file:'mine.json',content:JSON.stringify({extends:'work-station@0.1',...patch})});
const spec = resolvePlugins([base]).byKey('w');
const feed = {source:'linear.mine', account:'team/u', connected:true, at:1};
const item = {id:'ref', version:'one', code:'APP-1', project:'APP', title:'光标丢失', body:'打开搜索\n取消时保留焦点',
  priority:2,stage:'进行中',due:'2026-12-29',comments:0,source:feed.source,account:feed.account};
const row = {id:item.id,item,launches:[],updates:[]};
const data = (items, launches=[]) => ({items, feeds:[feed], hidden:[], launches});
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

test('initial import is quiet, keeps only the connected account, ignores timestamps and repeated snapshots', () => {
  const state={};
  let rows=watch(data([item,{...item,account:'other',id:'no'},{...item,source:'manual',id:'never'}]),state);
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].updates,[]);
  const untouched={...item,version:'two',updated:'2026-12-20'};
  rows=watch(data([untouched,{...item,id:'new'}]),state);
  assert.deepEqual(rows.map(r=>r.updates),[[],['新分给我']]);
  acknowledge(state,rows[1]);
  assert.deepEqual(watch(data([untouched,rows[1].item]),state).map(r=>r.updates),[[],[]]);
  const next={...feed,account:'team/another'};
  assert.deepEqual(watch({...data([]),feeds:[next]},state),[]);
});

test('focused deltas include changed lines, priority, due date, stage and comments without persisting the body', () => {
  const previous=mark(item);
  assert.doesNotMatch(JSON.stringify(previous),/取消时保留焦点/);
  const update={...item,priority:1,due:'',stage:'需确认',body:'打开搜索\n现在支持 Esc',commentId:'c',comments:2,lastComment:'新要求'};
  assert.deepEqual(changes(previous,update),['优先级 高 → 紧急','截止日 2026-12-29 → 已移除','进行中 → 需确认','需求有变 · 现在支持 Esc','2 条新评论']);
  assert.deepEqual(changes(mark(update),{...update,lastComment:'补充'}),['评论已更新']);
  assert.deepEqual(changes(mark(update),update),[]);
});

test('a vanished issue can be acknowledged and keeps its session history without guessing why it left', () => {
  const state={};
  watch(data([item]),state);
  const pair=launch();
  const [removed]=watch(data([],[pair]),state);
  assert.ok(removed.removed);
  assert.equal(removed.updates.length,1);
  acknowledge(state,removed);
  const [history]=watch({feeds:[],hidden:[],items:[],launches:[pair]},state);
  assert.equal(history.launches[0],pair);
  assert.deepEqual(history.updates,[]);
  assert.equal(draftTarget(history,host().state,spec),undefined);
  assert.equal(nextStep(history,null,pair),'result');
  assert.deepEqual(watch(data([]),state),[]);
});

test('queue prioritizes agent blocks, then relevant changes, and never infers acceptance from a final reply', () => {
  const h=host(), pair=launch();
  projectRuns(h.state,sessionPairs([pair]));
  const [work, check]=h.state.cards;
  work.status='done'; check.status='waiting';
  const rows=[{...row,id:'urgent',item:{...item,priority:1}}, {...row,id:'delta',updates:['有变']},{...row,launches:[pair]}];
  assert.deepEqual(ranked(rows,h).map(r=>r.id),[row.id,'delta','urgent']);
  assert.equal(runInfo(pair,h).alert,true);
  check.status='done';
  assert.equal(runInfo(pair,h).text,'验收有回复');
  assert.equal(ranked(rows,h,' app-1 ').length,3);
  assert.equal(ranked(rows,h,'不存在').length,0);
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

test('a missing CLI session ID exposes a labelled pane preview without inferring another response', () => {
  const h=host(), pair=launch();
  const selected={...row,launches:[pair]};
  projectRuns(h.state,sessionPairs([pair]));
  h.state.cards[1].preview=['\x1b[31m等待授权 <input>\x1b[0m'];
  h.sessionWarning=c=>c.id==='second'?'尚未取得会话 ID':'';
  const html=page({h:{spec},feed,host:h,row:selected,rows:[selected],filtered:[selected],launch:pair,replies:new Map()});
  assert.match(html,/终端片段 · 尚未取得会话 ID/);
  assert.match(html,/等待授权 &lt;input&gt;/);
  assert.doesNotMatch(html,/\x1b|<input>|已验收/);
  assert.equal(runInfo(pair,h).alert,true);
});

test('a removed or ambiguous project mapping must not silently send work to a different checkout', () => {
  const state=host().state;
  const target={workspace:'/app',issue:row.id};
  assert.deepEqual(draftTarget(row,state,spec),target);
  state.workspaces.push({path:'/elsewhere',name:'app'});
  const mapped={opts:{workspaceByProject:{APP:'app'}}};
  assert.equal(draftTarget(row,state,mapped),undefined);
  state.linearProjects={ref:'/elsewhere'};
  assert.equal(draftTarget(row,state,mapped).workspace,'/elsewhere');
  state.workspaces.pop();
  assert.equal(draftTarget(row,state,spec),undefined);
});

test('autosaves coalesce newer typing after a pending save using its exact revision', async () => {
  const target={workspace:'/app',issue:row.id};
  const saves=[];
  const barrier=Promise.withResolvers();
  const draft=new Draft(target,'consensus',{body:'',revision:'empty'},async args=>{
    saves.push(args);
    if(saves.length===1) await barrier.promise;
    return {revision:args.body};
  });
  draft.set('甲');
  const a=draft.flush();
  draft.set('乙');draft.set('丙');
  assert.equal(draft.flush(),a);
  assert.equal(saves.length,1);
  barrier.resolve();
  await a;
  assert.deepEqual(saves.map(v=>[v.body,v.expected]),[['甲','empty'],['丙','甲']]);
  assert.ok(!draft.pending && !draft.dirty);
  assert.equal(draft.saved,'丙');
});

test('failed write keeps the text and prevents dispatch until the same document is saved successfully',async()=>{
  const target={workspace:'/app',issue:row.id};
  let fail=true;
  const save=async ({body})=>{
    if (fail) throw new Error('disk full');
    return {revision:body+'-saved'};
  };
  const docs={consensus:new Draft(target,'consensus',{body:'共识',revision:'c'},save),
    acceptance:new Draft(target,'acceptance',{body:'',revision:'blank'},save)};
  const agents={work:'codex',check:'grok'};
  assert.equal(nextStep(row,docs),'acceptance');
  docs.acceptance.set('用例');
  await assert.rejects(docs.acceptance.flush(),/disk full/);
  assert.equal(docs.acceptance.body,'用例');
  assert.throws(()=>plan('id',row,target,docs,agents));
  fail=false; await docs.acceptance.flush();
  assert.equal(nextStep(row,docs),'launch');
  assert.throws(()=>plan('id',row,{...target,workspace:'/other'},docs,agents));
  assert.deepEqual(plan('id',row,target,docs,agents),{id:'id',item:{id:row.id,version:'one'},executor:'codex',reviewer:'grok',
    workspace:'/app',consensus:'c',acceptance:'用例-saved'});
});

test('IME, key repeat, modal selection and editing cannot accidentally start a pair', () => {
  const calls=[], s={action:op=>calls.push(op),row,step:'launch',rows:[row],feed,h:{dialog:{open:false}}};
  const press=(key,props={})=>keyboard(s,{key,target:{},preventDefault(){},...props});
  const meta={metaKey:true};
  for (const option of ['repeat','isComposing','defaultPrevented','shiftKey','ctrlKey','altKey'])
    press('Enter',{...meta,[option]:true});
  press('Enter',{...meta,keyCode:229});
  assert.deepEqual(calls,[]);
  s.picking=true;press('Enter',meta);
  s.picking=false; s.searching=true;press('Enter',meta);
  s.searching=false; s.edit={doc:'consensus'}; s.mode='normal'; press('Enter',meta);press('q');
  assert.ok(guide(s).keys.some(([k])=>k===':w'));
  s.edit=null; press('Enter');press('Enter',meta);
  s.launch=launch(); press('Enter',meta);
  s.launch.check.startedAt=0; press('Enter',meta);
  assert.deepEqual(calls,['ignore','located','ready','launch','listener']);
});

test('one keyboard-first invitation, escaped Issue data, useful Markdown excerpts and no automatic pass label', () => {
  const s={h:{spec},host:host(),rows:[],replies:new Map()};
  const first=page(s);
  assert.match(first,/授权 Linear/);
  assert.doesNotMatch(first,/API Key|Outlook|飞书|今日|示例|粘贴/);
  const unsafe={...row,item:{...item,title:'<img src=x>',body:'<script>bad',lastComment:'<b>remote</b>'}};
  Object.assign(s,{feed,rows:[unsafe],filtered:[unsafe],row:unsafe,docs:{consensus:{body:'## 目标\n保留焦点'},
    acceptance:{body:'# 用例\n- [ ] 测试 Esc'}},agents:{work:'codex',check:'grok'},step:'launch',target:{workspace:'/app'}});
  const html=page(s);
  assert.match(html,/ls-content ls-ready/);
  assert.match(html,/data-op="expand"/);
  assert.doesNotMatch(page({...s,expanded:true}),/ls-content ls-ready/);
  assert.doesNotMatch(page({...s,row:{...unsafe,updates:['评论已更新']}}),/ls-content ls-ready/);
  assert.match(html,/保留焦点/);
  assert.match(html,/测试 Esc/);
  assert.doesNotMatch(html,/<img |<script>|<b>remote/);
  s.edit={item:unsafe.item,doc:'acceptance'};s.hasReference=true;
  assert.doesNotMatch(editorPage(s,'acceptance'),/<img |<script>|<b>remote/);
  s.launch=launch();s.row.launches=[s.launch];
  projectRuns(s.host.state,sessionPairs([s.launch]));
  s.replies.set('second',{text:'受阻，缺少权限'});
  const report=page(s);
  assert.match(report,/受阻，缺少权限/);
  assert.doesNotMatch(report,/已验收|验收通过/);
});

test('folder suggestions follow :add ranking, drill into exact matches and distinguish an empty directory', async () => {
  const replies = {
    '': ['~/Workspace/'], '~': ['~/Workspace/'], '~/W': ['~/Workspace/', '~/workflow/'],
    '~/Workspace': ['~/Workspace/','~/Workspace-old/'], '~/Workspace/': ['~/Workspace/目录 A/'],
    '~/Workspace/目录 A/': [], '/': ['/tmp/'], 'a': ['~/a/'], '~/a/':['~/a/b/'],
  };
  const invoke = async (cmd, {input}) => {
    if (cmd === 'complete_dir') return replies[input] || [];
    assert.equal(cmd,'resolve_dir');
    if (!Object.hasOwn(replies,input)) throw new Error('目录不存在');
    return input;
  };
  for (const input of ['', '~']) assert.deepEqual(await foldersAt(input,invoke), {head:'~/',partial:'',items:replies['']});
  assert.deepEqual(await foldersAt('~/W',invoke),{head:'~/',partial:'W',items:replies['~/W']});
  assert.deepEqual(await foldersAt('~/Workspace',invoke),{head:'~/Workspace/',partial:'',items:replies['~/Workspace/']});
  assert.deepEqual(await foldersAt('a',invoke),{head:'~/a/',partial:'',items:replies['~/a/']});
  assert.deepEqual((await foldersAt('~/Workspace/目录 A/',invoke)).items,[]);
  assert.deepEqual((await foldersAt('~/Workspace/不存在',invoke)).items,[]);
  await assert.rejects(foldersAt('~/不存在/',invoke),/目录不存在/);
  assert.equal(parentPath('~/Workspace/目录 A/'),'~/Workspace/');
  assert.equal(parentPath('~/Workspace'),'~/');
  assert.equal(parentPath('~/'),'~/');
  assert.equal(parentPath('/tmp/'),'/');
  assert.equal(parentPath('/'),'/');
  const keys = guide({h:{dialog:{open:true,querySelector:()=>true}}}).keys.map(([k])=>k);
  for (const key of ['Tab','⌃w','Enter','⌘↵','Esc']) assert.ok(keys.includes(key));
});

const attachment = (src,title='反馈.png') =>
  '<linear-image quality="preview">' + JSON.stringify({type:'image',attrs:{src,title}}) + '</linear-image>';
const upload = 'https://uploads.linear.app/synthetic/a?signature=short-lived';

test('Linear Markdown renders common blocks, literal code and read-only tasks without interpreting raw HTML', () => {
  const body = ['## 背景', '', '1. **输入** `路径`', '   * 这是 *子项*', '', '> 引用', '', '---', '',
    '- [x] 已完成', '- [ ] 待完成', '', '| 操作 | 结果 |','| --- | --- |','| Tab | 补全 |','',
    '```js', '<linear-image>literal</linear-image>', '```', '', '<button data-op="launch">边界</button>'].join('\n');
  const html = markdown(body);
  for (const mark of ['<h2>背景</h2>','<ol>','<ul>','<strong>输入</strong>','<em>子项</em>','<code>路径</code>',
    '<blockquote>','<hr>','<table>','<pre><code class="language-js">','&lt;linear-image&gt;literal',
    '☑','☐','&lt;button']) assert.ok(html.includes(mark),mark);
  assert.doesNotMatch(html,/<button|<input|<linear-image/);
  assert.match(markdown('[指引](https://example.invalid/guide)'),/data-op="copy-link"/);
  assert.doesNotMatch(markdown('[指引](https://example.invalid/guide)', {reference:true}),/<button|<a /);
  assert.doesNotMatch(markdown('[本机](file:///test) [跳转](javascript:foo) <script>x<\/script>'),/<script|<a |<button/);
});

test('only Linear-hosted HTTPS attachments can load, and malformed/clipped images never print their payload', () => {
  const body = attachment(upload, '"<tag>') + '\n\n### 后续';
  const html = markdown(body);
  assert.match(html,/<img src="https:\/\/uploads\.linear\.app\//);
  assert.match(html,/alt="&quot;&lt;tag&gt;"/);
  assert.match(html,/referrerpolicy="no-referrer"/);
  assert.match(html,/<h3>后续/);
  assert.match(markdown('![预览]('+upload+')'),/<img /);
  const sized = attachment(upload).replace('"attrs":{','"attrs":{"width":1697,"height":634,');
  assert.match(markdown(sized),/width="1697" height="634"/);
  assert.doesNotMatch(markdown(sized.replace('1697','-1')),/<img [^>]*(?:width|height)=/);
  assert.doesNotMatch(html.replace(/<img[^>]*>/g,''),/linear-image|signature=|attrs|<tag>/);
  for (const url of ['https://example.invalid/x','https://uploads.linear.app.invalid/a','http://uploads.linear.app/x',
    'https://uploads.linear.app:8000/x','https://user@uploads.linear.app/x','file:///tmp/a','data:image/png;base64,AAAA']) {
    assert.doesNotMatch(markdown(attachment(url)),/<img |data-url|attrs|linear-image/);
  }
  for (const input of [body.slice(0,body.indexOf('</linear-image>')), '<linear-image>bad</linear-image>', '![图]('+upload]) {
    assert.doesNotMatch(markdown(input),/signature=|attrs|linear-image|short-lived/);
  }
  for (const options of [{compact:true},{local:true}]) assert.doesNotMatch(markdown(body,options),/<img |signature=/);
});

test('a rotating upload signature is quiet but replacing the image or editing text is visible', () => {
  const original = {...item,body:attachment(upload),lastComment:'![图]('+upload+')',commentId:'a'};
  const seen = mark(original);
  const refreshed = {...original,body:original.body.replace('short-lived','next'),lastComment:original.lastComment.replace('short-lived','next')};
  assert.deepEqual(changes(seen,refreshed),[]);
  assert.match(original.body,/short-lived/);
  assert.doesNotMatch(JSON.stringify(seen),/uploads|short-lived/);
  const replaced = {...refreshed,body:attachment(upload.replace('synthetic/a','synthetic/b'))};
  assert.deepEqual(changes(seen,replaced),['需求图片已更新']);
  assert.deepEqual(changes(seen,{...refreshed,body:refreshed.body + '\n\n* **新增** `Tab` 补全'}),['需求有变 · 新增 Tab 补全']);
  assert.ok(changes(mark({...item,body:'https://example.invalid/api?a=1'}),{...item,body:'https://example.invalid/api?a=2'}).length);
});

test('old local marks for signed uploads migrate without clearing unrelated unread updates', () => {
  const original = {...item,body:attachment(upload),lastComment:'![图]('+upload+')',commentId:'a'};
  // Earlier versions hashed the full signed URLs in the original source.
  const legacy = text => {
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = (Math.imul(hash,31) + text.charCodeAt(i)) | 0;
    return hash + '/' + text.length;
  };
  const seen = {...mark(original),body:legacy(original.body),lines:[legacy(original.body)],
    reply:legacy(original.lastComment),priority:3};
  const state = {linearWatch:{account:feed.account,seen:{[original.id]:seen}}};
  const rotated = {...original, body:original.body.replace('short-lived','new'),lastComment:original.lastComment.replace('short-lived','new')};
  const [cached] = watch(data([original]),state);
  assert.deepEqual(cached.updates,['优先级 中 → 高']);
  assert.deepEqual(watch(data([rotated]),state)[0].updates,cached.updates);
  assert.deepEqual(watch(data([{...rotated,body:'**补充验收步骤** '+rotated.body}]),state)[0].updates,
    ['优先级 中 → 高','需求有变 · 补充验收步骤']);
});

test('detail previews stay light, expand from the keyboard and invalidate after source edits', () => {
  const issue = {...item,body:'## 项目目标\n\n'+attachment(upload),lastComment:attachment(upload)};
  const s = {h:{spec,dialog:{open:false}},host:host(),feed,rows:[row],filtered:[row],
    row:{...row,item:issue}, agents:{work:'codex',check:'grok'},step:'project'};
  assert.match(page(s),/ls-md ls-body compact/);
  assert.doesNotMatch(page(s),/<img |signature=/);
  assert.ok(guide(s).keys.some(([k,label]) => k==='l' && label==='展开详情'));
  s.expanded = true;
  const html = page(s);
  assert.equal(html.match(/<img /g)?.length,2);
  assert.match(html,/<h2>项目目标<\/h2>/);
  assert.ok(guide(s).keys.some(([k,label]) => k==='l' && label==='收起详情'));
  issue.body = '## 已更新';
  assert.match(page(s),/<h2>已更新<\/h2>/);
  assert.doesNotMatch(page(s),/<h2>项目目标/);
});
