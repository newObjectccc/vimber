import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolvePlugins } from '../src/plugins/registry.js';
import { deriveFields } from '../src/plugins/panels.js';
const builtin = file => ({file, builtin:true, content:readFileSync(new URL('../plugins/'+file,import.meta.url),'utf8')});
const manifests = [builtin('work-station.json'),builtin('codediff.json')];
const local = obj => ({file:'local.json', content:JSON.stringify(obj)});

test('A signed Codediff entry is reserved, can be disabled and honors personal bindings without granting a new Git view', () => {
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
