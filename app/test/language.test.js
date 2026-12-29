import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { language, normalizeLanguage, setLanguage, translator } from '../src/language.js';
import { sessionLabels } from '../src/agent-status.js';
import { filterBar } from '../src/sidebar-filters.js';
import { cardTitles, interpolate } from '../src/canvas.js';
import { toLayout, fromLayout } from '../src/consensus.js';
import { chooseLanguage, restoreLanguage, feedback } from '../pocket/src/i18n.js';
import { sourceInfo, verifySource } from '../src/plugins/sources/runtime.js';
import { resolvePlugins } from '../src/plugins/registry.js';
import { packageEntry, panelManifest } from '../src/plugins/packages/manifest.js';
import { POINT, manifest } from '../plugins/source-sdk/protocol.js';
import { startGuest } from '../src/plugins/packages/engine.js';

test('defaults to English for both new and legacy layouts, with or without a supported preference', () => {
  assert.equal(language, 'en');
  for (const v of [undefined, null, '', 'zh', 'fr', 'zh-TW', {}, false, 'en'])
    assert.equal(normalizeLanguage(v), 'en');
  const old = {cards:[{id:'s', title:'设置', draft:'中文 {0}', agent:'codex', ws:'/中文'}], archive:[]};
  assert.equal(normalizeLanguage(fromLayout(old).language), 'en');
  assert.deepEqual(fromLayout(toLayout({...old,language:'zh-CN'})), {...old,language:'zh-CN'});
  const card = old.cards[0];
  for (const template of ['{{项目}} / {{标题}} · {{agent}}','{{project}} / {{title}} · {{agent}}'])
    assert.equal(interpolate(template, card), '/中文 / 设置 · codex');
});

test('only untitled session placeholders are translated across releases', () => {
  const c = {agent:'codex', title:'新会话 · codex', named:false};
  const named = {...c, named:true};
  assert.equal(cardTitles([c,named])(c),'New session · codex');
  assert.equal(cardTitles([c,named])(named),'新会话 · codex');
  assert.equal(c.title,'新会话 · codex');
  setLanguage('zh-CN');
  assert.equal(cardTitles([c,named])(named),'#2 新会话 · codex');
  setLanguage('en');
});

test('updates live status and sidebar labels, with one pass over message placeholders', () => {
  const t = translator({'From {0}: {1}':'{1} 来自 {0}'});
  const bar = () => filterBar({status:'waiting', filtered:true});
  assert.match(bar(), /Sessions only/);
  assert.match(bar(), /Awaiting input/);
  assert.equal(setLanguage('zh-CN'), true);
  assert.equal(setLanguage('zh-CN'), false);
  assert.equal(t('From {0}: {1}', '设置 {1}', '$& {0}'), '$& {0} 来自 设置 {1}');
  assert.equal(t('Missing {0}', 'title'), 'Missing title');
  assert.equal(t('constructor'), 'constructor');
  assert.equal(sessionLabels.done, '本轮结束');
  assert.match(bar(), /只看会话/);
  assert.match(bar(), /等待回应/);
  setLanguage('en');
  assert.equal(sessionLabels.done, 'Turn complete');
  assert.match(bar(), /Sessions only/);
});

test('Pocket persists its own preference and handles a peer in the other language', () => {
  const store = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{
      getItem:k => store.get(k), setItem:(k,v) => store.set(k,v),
    }});
    restoreLanguage();
    assert.equal(language, 'en');
    assert.equal(feedback('中继离线'), 'Relay offline');
    assert.equal(feedback('无法打开文件夹，请检查 Mac 上的目录或访问权限'),
      'Can’t open the folder. Check the folder and access permissions on your Mac.');
    assert.equal(feedback('请先在 Mac 退出这张卡片的 nvim'), 'Close nvim on this card on your Mac first');
    assert.equal(chooseLanguage('zh-CN'), true);
    setLanguage('en');
    restoreLanguage();
    assert.equal(language, 'zh-CN');
    assert.equal(feedback('Relay offline'), '中继离线');
    assert.equal(feedback('Send 1 to 20 nonempty attachments totaling up to 256 MiB'),
      '一次可发送 1 至 20 个非空附件，合计最多 256 MiB');
    assert.equal(feedback('新建会话 · {user title}'), '新建会话 · {user title}');
    Object.defineProperty(globalThis, 'localStorage', {configurable:true, get(){ throw Error('denied'); }});
    assert.equal(chooseLanguage('zh-CN'), false);
    restoreLanguage();
    assert.equal(language, 'en');
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
    setLanguage('en');
  }
});

test('panel translation fields are display-only and are resolved without rewriting the package', () => {
  const m = JSON.parse(readFileSync(new URL('../plugins/examples/session-timeline/plugin.json',import.meta.url)));
  const panel = resolvePlugins([packageEntry('timeline.vimber',{manifest:m})]).byCommand('timeline');
  assert.equal(panel.view.title,'Session timeline');
  setLanguage('zh-CN');
  assert.equal(panel.view.title,'会话时间线');
  assert.equal(panel.description,m.locales['zh-CN'].description);
  assert.equal(panel.spec.view.title,'Session timeline');
  setLanguage('en');
  assert.equal(panel.description,m.description);
  for (const patch of [{title:'\u202e'}, {permissions:['storage']}, {command:'language'}])
    assert.throws(()=>panelManifest({...m,locales:{'zh-CN':{...m.locales['zh-CN'],...patch}}}));
  assert.throws(()=>panelManifest({...m,command:'language'}));
});

const pkg = id => verifySource(readFileSync(new URL('../plugins/sources/'+id+'.vimber',import.meta.url),'utf8'),id);
test('signed source labels follow the language without invalidating subscriptions', () => {
  const host = {enabled:true,pack:{version:'1.5.0',extensionPoints:{[POINT]:1}}};
  for (const id of ['source-feishu','source-linear','source-outlook']) {
    const {manifest:m} = pkg(id);
    const info = sourceInfo({id,enabled:true,manifest:m,revision:'r'},host);
    assert.equal(info.active, true);
    assert.equal(info.name, m.name);
    assert.equal(info.noun, m.contributes[POINT].noun);
    assert.equal(info.description, m.description);
    setLanguage('zh-CN');
    assert.equal(info.name, m.locales['zh-CN'].name);
    assert.equal(info.noun, m.locales['zh-CN'].noun);
    assert.equal(info.description, m.locales['zh-CN'].description);
    assert.equal(info.revision, 'r');
    setLanguage('en');
    assert.equal(info.description, m.description);
  }
  const {locales,...old} = pkg('source-feishu').manifest;
  old.name = '飞书';
  old.description = locales['zh-CN'].description;
  old.contributes[POINT].noun = '任务';
  const legacy = sourceInfo({id:old.id,manifest:old,revision:'a'},host);
  assert.equal(legacy.name,'Feishu');
  assert.equal(legacy.noun,'Tasks');
  setLanguage('zh-CN');
  assert.equal(legacy.name, '飞书');
  setLanguage('en');
});

test('localized names cannot impersonate a pinned provider or change input permissions', () => {
  const m = {api:1,id:'source-home',name:'Home',version:'1.0.0',description:'Local',
    dependencies:{'work-station':'^1.4.0'},contributes:{[POINT]:{api:1,input:'snapshot',noun:'Note',capabilities:[]}}};
  const labels = {name:'我的',description:'本地记录',noun:'记录'};
  const check = patch => manifest({...m, locales:{'zh-CN':{...labels,...patch}}});
  assert.ok(check({}));
  for (const name of ['Linear','outlook','FEISHU','飞书','\u202e','',null]) assert.throws(()=>check({name}));
  for (const patch of [{input:'linear.mcp'}, {noun:'X'.repeat(11)}, {description:'a\nb'}])
    assert.throws(()=>check(patch));
  assert.throws(()=>manifest({...m,locales:{fr:labels}}));
});

test('the packaged Linear adapter uses the requested language in the real JS sandbox', async () => {
  for (const [locale, pattern] of [['en',/permissions/], ['zh-CN',/授权/]]) {
    const guest = await startGuest(pkg('source-linear').code,false,true);
    try { assert.throws(()=>guest.send(JSON.stringify({start:true,data:{tools:[],language:locale}})),pattern); }
    finally { guest.close(); }
  }
});
