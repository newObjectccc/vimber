import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { themeVars } from '../src/config.js';
import { prefixGuide } from '../src/keys.js';
import { resolvePlugins, isHostCommand, hostCommands } from '../src/plugins/registry.js';
import { createMenuSync, menuEntries, MANAGE } from '../src/plugins/menu.js';
import { deriveFields } from '../src/plugins/panels.js';

const read = file => readFileSync(new URL('../plugins/' + file, import.meta.url), 'utf8');
const builtin = {file:'builtin',builtin:true,content:read('work-station.json')};
const focus = {file:'focus',content:read('examples/focus.json')};
const patch = value => ({file:'local',content:JSON.stringify({extends:'work-station@0.1',...value})});
const registry = (...files) => resolvePlugins([builtin,...files]);

test('native navigation follows resolved personal bindings and only contains presentation data', () => {
  const child = patch({id:'quiet',version:'1.0',command:'quiet',view:{title:'周末 & 旅行'}});
  const reg = registry(focus,child,patch({view:{title:'我的今天'},command:'now',keys:{open:'<Space>v'}}));
  assert.deepEqual(reg.issues,[]);
  assert.deepEqual(menuEntries(reg),[
    {id:'work-station',title:'我的今天',command:'now',key:'v'},
    {id:'focus',title:'My Focus',command:'focus',key:'i'},
    {id:'quiet',title:'周末 & 旅行',command:'quiet',key:null},
  ]);
  assert.equal(reg.byKey('v'),reg.byCommand('now'));
  assert.deepEqual(menuEntries(resolvePlugins([builtin,focus],{focus:false})),menuEntries(registry()));
  assert.deepEqual(menuEntries(registry(patch({enabled:false}))),[]);
});

test('the wizard uses author defaults, reserves disabled bindings, and separates inherited and manual sources', () => {
  const bare = patch({id:'bare',version:'1.0',command:'bare',view:{title:'Bare'}});
  const manual = patch({id:'manual',version:'1.0',command:'manual',opts:{sources:[]}});
  const reg = resolvePlugins([builtin,focus,bare,manual,patch({opts:{sources:['file.local']},view:{icon:'layers'}})],{focus:false});
  assert.deepEqual(reg.issues,[]);
  const author = reg.baseByRef('work-station@0.1');
  assert.deepEqual(author.opts.sources,['linear.mine','outlook.flagged','feishu.my_tasks']);
  assert.equal(reg.byCommand('bare').view.icon,author.view.icon);
  assert.deepEqual(reg.byCommand('bare').opts.sources,author.opts.sources);
  assert.deepEqual(reg.byCommand('manual').opts.sources,[]);
  assert.deepEqual(reg.byKey('w').opts.sources,['file.local']);
  assert.equal(reg.baseByRef('focus@1.0'),undefined);
  const form = deriveFields({registry:reg});
  assert.match(form,/value="focus-2"/);
  assert.match(form,/value="v"/);
  assert.doesNotMatch(form,/value="focus@1.0"/);
});

test('reserved commands and leader shortcuts stay aligned with the manifest schema and prefix guide', () => {
  const props = JSON.parse(read('manifest.schema.json')).properties;
  const commands = props.command.not.enum;
  assert.deepEqual(new Set(commands),hostCommands);
  for (const command of ['mobile','mcp','showall','hideall','only','fork','origin','set','plugins','group','draftedit','mdpath','link']) {
    assert.ok(commands.includes(command),command);
  }
  for (const command of commands) {
    assert.ok(isHostCommand(command));
    assert.equal(registry(patch({command})).issues.length,1,command);
  }
  const re = new RegExp(props.keys.properties.open.oneOf[1].pattern);
  const hints = prefixGuide({toks:[' '],mode:'normal',pane:'canvas'}).rows;
  for (const [key] of hints) assert.ok(!re.test('<Space>'+key),key);
  for (const key of 'abcdefghijklmnopqrstuvwxyzP') {
    const open = '<Space>'+key;
    const reg = registry(patch({keys:{open}}));
    assert.equal(!reg.issues.length,re.test(open),key);
  }
  for (const view of [{title:'A\u0085B'},{title:'A\u2028B'},{title:'🌤'.repeat(19)},{theme:'light'},{opacity:0},{css:'*{}'}]) {
    const reg = registry(patch({view}));
    assert.equal(reg.issues.length,1);
    assert.equal(menuEntries(reg)[0].title,'Work Station');
  }
});

test('menu writes serialize and skip identical frames, including a delayed earlier registry', async () => {
  const sent = [], old = registry(), recent = registry(focus);
  const ready = Promise.withResolvers();
  let writes = 0;
  const sync = createMenuSync(async args => {
    assert.equal(++writes,1);
    sent.push(args);
    if (sent.length===1) await ready.promise;
    writes--;
  },err=>assert.equal(err,''));
  const first = sync(old,null,true);
  await Promise.resolve();
  sync(old,'work-station',true);
  sync(recent,MANAGE,false);
  sync(recent,'focus',true);
  assert.equal(sent.length,1);
  ready.resolve();
  await first;
  assert.deepEqual(sent,[
    {entries:menuEntries(old),active:null,enabled:true},
    {entries:menuEntries(recent),active:'focus',enabled:true},
  ]);
  await sync(recent,'focus',true);
  assert.equal(sent.length,2);
  await sync(recent,MANAGE,false);
  assert.deepEqual(sent[2],{entries:null,active:MANAGE,enabled:false});
  await sync(recent,MANAGE,false,true);
  assert.deepEqual(sent[3],sent[2]);
});

test('menu failure is isolated and a reload or forced refresh resends all items', async () => {
  const sent = [], errors = [], reg = registry();
  const sync = createMenuSync(async args => {
    sent.push(args);
    if (sent.length===1) throw Error('not ready');
  },msg=>errors.push(msg));
  await sync(reg,null,true);
  await sync(reg,null,true,true);
  assert.deepEqual(errors,['Error: not ready','']);
  assert.deepEqual(sent.map(s=>s.entries),[menuEntries(reg),menuEntries(reg)]);
});

test('theme vars resolve missing light accents, fill contrast and selection independently of view kind', () => {
  const dark = themeVars({background:'#171524',color6:'#fffafa',color4:'#ffddee',color1:'#530e33',cursor:'#ffffff',selection_background:'#101010'});
  assert.equal(dark['--scheme'],'dark');
  assert.equal(dark['--orange'],'#ffddee');
  assert.equal(dark['--on-blue'],'#000');
  assert.equal(dark['--on-red'],'#fff');
  assert.equal(dark['--caret'],'#ffffff');
  assert.equal(dark['--on-caret'],'#000');
  assert.equal(themeVars({foreground:'#232323'})['--on-caret'],'#fff');
  assert.equal(dark['--selection'],'#101010');
  assert.equal(dark['--on-selection'],'#fff');
  const light = themeVars({background:'#fafafa',color6:'#06448d'});
  assert.equal(light['--scheme'],'light');
  assert.equal(light['--on-blue'],'#fff');
  for (const key of ['--fg','--red','--green','--yellow','--magenta','--orange','--blue','--workspace-tone']) assert.ok(light[key]);
  assert.equal(light['--selection'],undefined);
  assert.deepEqual(themeVars({}),{});
});
