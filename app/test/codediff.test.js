import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolvePlugins } from '../src/plugins/registry.js';
import { deriveFields } from '../src/plugins/panels.js';
import { branchLabel, fileState, groups, locations, parsePatch, parseReview, rows, undoStage, visibleName } from '../src/plugins/codediff/model.js';
import { bar, code, fileRow, footer, locationNote, stagedList } from '../src/plugins/codediff/render.js';
import { act } from '../src/plugins/codediff/operations.js';

const builtin = file => ({file, builtin:true, content:readFileSync(new URL('../plugins/'+file,import.meta.url),'utf8')});
const manifests = [builtin('work-station.json'),builtin('codediff.json')];
const local = obj => ({file:'local.json', content:JSON.stringify(obj)});

test('Codediff is a built-in, can be disabled and honors personal bindings without granting a new Git view', () => {
  const catalog = resolvePlugins(manifests);
  assert.deepEqual(catalog.issues,[]);
  assert.equal(catalog.byCommand('diff'),catalog.byKey('g'));
  assert.equal(catalog.byKey('g').view.kind,'codeDiff');
  assert.doesNotMatch(deriveFields({registry:catalog}),/codediff@/);
  const disabled=resolvePlugins(manifests,{codediff:false});
  assert.equal(disabled.byKey('g'),undefined);
  assert.equal(disabled.byCommand('diff'),undefined);
  const override={extends:'codediff@0.1',command:'changes',keys:{open:'<Space>z'}};
  const custom = resolvePlugins([local(override),...manifests]);
  assert.deepEqual(custom.issues,[]);
  assert.equal(custom.byKey('g'),undefined);
  assert.equal(custom.byCommand('changes'),custom.byKey('z'));
  const base=JSON.parse(manifests[1].content);
  for (const bad of [
    {...base,id:'mine',command:'mine',keys:{}},
    {...override,id:'derived',version:'1.0'},
    {...override,view:{kind:'taskList'}},
    {...override,keys:{open:'<Space>w'}},
    {...override,keys:{open:'<Space>d'}},
    {extends:'work-station@0.1',view:{kind:'codeDiff'}},
    {extends:'work-station@0.1',command:'diff'},
  ]) {
    const reg=resolvePlugins([...manifests,local(bad)]);
    assert.equal(reg.issues.length,1,JSON.stringify(bad));
    assert.equal(reg.byKey('g').id,'codediff');
    assert.equal(reg.byKey('w').id,'work-station');
  }
});

test('workspace always includes other sessions, untracked and staged paths while committed changes stay in the session scope', () => {
  const status={files:{
    'other.txt':{index:'M',related:false},
    'a10.md':{index:'M',work:'M',related:true},
    'a2.md':{work:'?',related:true},
    'b.md':{committed:true,related:true},
    'other-2.txt':{work:'D',related:false},
  }};
  const {work,session,staged}=groups(status);
  const paths = fs=>fs.map(f=>f.path);
  assert.deepEqual(paths(work).slice(0,2),['a2.md','a10.md']);
  assert.equal(work.length,4);
  assert.deepEqual(paths(session),['a2.md','a10.md','b.md']);
  assert.deepEqual(paths(staged),['a10.md','other.txt']);
  assert.equal(undoStage(staged[0],'work'),false);
  assert.equal(undoStage(staged[0],'staged'),true);
  assert.equal(undoStage(staged[1],'work'),true);
  assert.equal(groups({...status,private:true}).session.length,5);
  assert.doesNotMatch(fileRow(staged[1],'work',false,0,true),/本会话/);
  assert.match(stagedList(staged,false),/other\.txt/);
});

const sample = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -2,3 +2,4 @@ test\n keep\n-x = "🐈";\n+x = "🐕";\n+extra\n end\n@@ -17 +18 @@\n-last\n+done\n\\ No newline at end of file\n';

test('unified and two-column diffs preserve hunk positions, unequal runs, Unicode and EOF markers', () => {
  const p = parsePatch(sample);
  assert.equal(p.hunks.length,2);
  assert.deepEqual([p.plus,p.minus],[3,2]);
  const split=rows(p.hunks[0].lines,true);
  assert.deepEqual(split[1][1].parts,['x = "','🐕','";']);
  assert.equal(split[2][0],undefined);
  assert.equal(split[2][1].next,4);
  assert.equal(split[3][0].old,4);
  assert.equal(split[3][1].next,5);
  assert.deepEqual(rows(p.hunks[0].lines,false).flat().map(r=>r.sign),[' ','-','+','+',' ']);
  assert.equal(p.hunks[1].lines.at(-1).noEol,true);
  assert.match(code({kind:'work'},p,true,{}),/文件末尾无换行/);
});

test('both layers of partial edits have independent counts and globally navigable hunk numbers', () => {
  const patch={kind:'partial',text:sample,hunks:true,cached:{kind:'staged',text:'@@ -1 +1 @@\n-before\n+after\n',hunks:true}};
  const f={index:'M',work:'M',path:'demo.txt'};
  const view=parseReview(patch);
  assert.deepEqual(view.layers.map(d=>d.hunks.length),[2,1]);
  const html=code(patch,view,true,f);
  assert.deepEqual([...html.matchAll(/data-hunk="(\d+)"/g)].map(x=>x[1]),['0','1','2']);
  assert.match(html,/未暂存.*暂存区 → 工作树/s);
  assert.match(html,/已暂存.*HEAD → 暂存区/s);
  assert.match(footer(f,'work',patch,view,{base:''}),/暂存改块/);
  assert.match(footer(f,'staged',patch.cached,view,{base:''}),/撤出改块/);
  assert.doesNotMatch(footer(f,'session',patch,view,{base:''}),/data-cd="stage"/);
});

test('filenames and source text render literally, including control characters in a file name', () => {
  const path = 'x\t<em>\u202e/"<img src=x>.js';
  const f={index:'R',path,old:'<script>test</script>'};
  assert.equal(visibleName(path),'x\\u0009<em>\\u202e/"<img src=x>.js');
  const source = '@@ -0,0 +1 @@\n+<img src=x> & </code><script>\n';
  const html=code({kind:'work'},parsePatch(source),false,f)+stagedList([f],false)+fileRow(f,'work',false,0,true);
  assert.doesNotMatch(html,/<img|<script>|<em>/);
  assert.match(html,/&lt;img src=x&gt;/);
  assert.match(html,/&amp;/);
});

test('special and oversized diffs show an explanation without exposing a hunk operation', () => {
  const large = parsePatch('x\n'.repeat(6001));
  assert.equal(large.tooLong,true);
  const f={work:'M'};
  for(const [data,kind,msg] of [
    [large,'work',/6,000/],
    [parsePatch('Binary files a/a and b/a differ\n'),'work',/二进制/],
    [parsePatch(''),'protected',/已隐藏/],
    [parsePatch(''),'submodule',/子模块/],
  ]) {
    assert.match(code({kind},data,false,f),msg);
    assert.doesNotMatch(footer(f,'work',{kind},data,{base:''}),/data-cd="hunk"/);
  }
});

test('worktrees retain their paths while the branch picker deduplicates local heads and searches across fields', () => {
  const entries=[
    {name:'main',root:'/me/atlas',head:'e87295da'},
    {name:'feat/Search',root:'/me/目录 A',head:'f83d963a'},
    {name:'feat/Search',root:'/me/目录 B',head:'f83d963a'},
    {name:'',root:'/me/detached',head:'0aa7e825cdb'},
    {name:'unborn',root:'/me/new',head:''},
    {name:'free',root:null,head:'e87295da'},
  ];
  assert.deepEqual(locations(entries,true),entries.slice(0,5));
  assert.deepEqual(locations(entries,false),[entries[0],entries[1],entries[5]]);
  assert.deepEqual(locations(entries,false,' SEARCH 目录 b f83D '),[entries[2]]);
  assert.deepEqual(locations(entries,true,'free'),[]);
  assert.equal(branchLabel('',entries[3].head),'HEAD · 0aa7e825');
});

test('comparison files are separate from staged and session files, and branch labels render literally', () => {
  const s={branch:'feat/<u>&\u202e',head:'e87295da',base:'0aa7e825',root:null,readOnly:true,
    location:{key:'a',current:false,trees:3},comparison:{count:2},files:{'src/new':{change:'R',old:'src/old'}}};
  const sets=groups(s);
  assert.deepEqual([sets.work.length,sets.session.length,sets.staged.length,sets.compare.length],[0,0,0,1]);
  assert.equal(fileState(sets.compare[0],'compare'),'R');
  const html=bar(s,sets,'compare',p=>p)+locationNote(s,p=>p);
  assert.match(html,/工作树 3/);
  assert.match(html,/data-scope="compare" aria-pressed="true"/);
  assert.match(html,/data-scope="work"[^>]+disabled/);
  assert.match(html,/仅已提交 · 未检出/);
  assert.match(html,/2 个提交/);
  assert.doesNotMatch(html,/<u>|\u202e/);
  assert.match(html,/&lt;u&gt;&amp;\\u202e/);
});

test('foreign and committed reviews disable write controls and reject write keys before invoking Git', async () => {
  const status={readOnly:true,base:'abc',head:'def'};
  const notices=[];
  const view={status,h:{notice:s=>notices.push(s)},rpc:()=>assert.fail('unexpected Git request')};
  for(const scope of ['work','staged','compare']){
    const html=footer({index:'M',work:'M'},scope,{kind:scope,hunks:true},parsePatch(sample),status);
    assert.doesNotMatch(html,/data-cd="(stage|hunk)"/);
    if(scope==='compare')assert.match(html,/abc → def/);
  }
  for(const action of ['stage','hunk','commit','push','pull'])await act(view,action);
  assert.equal(notices.length,5);
  assert.ok(notices.every(s=>s.includes('审阅')&&s.includes('Esc')));
});
