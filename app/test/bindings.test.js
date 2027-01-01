import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../src/bindings/catalog.js';
import { display, notation, sequence, eventStroke, ariaKeys } from '../src/bindings/notation.js';
import { compile, keyFile, mapTemplate, parseMaps, resolve, suggestions } from '../src/bindings/map.js';
import { createBindings, keymap, guideLabels } from '../src/bindings/runtime.js';
import { KEYS, appearanceFile, appearancePositions, defaultValue, effectiveValue, settings, TEMPLATE, parseConfig, parseValue, readConfigChange } from '../src/config.js';

const lines = (body,file=keyFile) => body.split('\n').map((text,i) => ({file,line:i+1,text,included:false}));
const agents = [{id:'codex',key:'x'},{id:'claude',key:'c'},{id:'extra',key:''}];
const plugins = [{id:'work-station',view:{title:'工作台'},keys:{open:'<Space>w'}}];
const rows = catalog(agents,plugins);
const build = (text = '') => compile(rows,parseMaps(lines(text)));
const lookup = (map,text,scope='canvas') => resolve(map,scope,sequence(text));

test('saved conversations are separate from terminal scrollback and can be remapped', () => {
  const map = build();
  const key = eventStroke({ key:'U', code:'KeyU', metaKey:true, shiftKey:true });
  assert.equal(resolve(map,'agent',[key]).row.id,'terminal.conversation');
  assert.equal(lookup(map,'<D-u>','agent').row.id,'terminal.history');
  assert.equal(lookup(map,'<D-u>','tool').row.id,'terminal.history');
  for (const scope of ['canvas','read','tool','config','external']) assert.ok(!resolve(map,scope,[key]));
  const changed = build('map terminal.conversation <D-S-j>');
  assert.deepEqual(changed.errors,[]);
  assert.equal(lookup(changed,'<D-S-j>','agent').row.id,'terminal.conversation');
  assert.ok(!resolve(changed,'agent',[key]));
});

test('MCP opens from canvas and sidebar without replacing the minimap or agent keys', () => {
  const map = build();
  for (const scope of ['canvas','side']) {
    assert.equal(lookup(map,'<Space>M',scope).row.id,'menu.mcp');
    assert.equal(lookup(map,'<Space>m',scope).row.id,'menu.mini');
  }
  assert.ok(!lookup(map,'<Space>M','agent'));
  assert.equal(lookup(build('map menu.mcp <Leader>q'),'<Space>q').row.id,'menu.mcp');
});

test('unread motions accept counts and remaps on the canvas and sidebar, leaving undo and typing alone', () => {
  const map = build();
  for (const scope of ['canvas','side']) {
    assert.equal(lookup(map,']u',scope).row.id,'project.unread');
    assert.equal(lookup(map,'[u',scope).row.id,'project.lastUnread');
    assert.equal(lookup(map,']d',scope).row.id,'project.done');
    assert.deepEqual(lookup(map,'3]u',scope).count,['3']);
  }
  assert.equal(lookup(map,'u').row.id,'canvas.undo');
  for (const scope of ['agent','read','editor','finder']) assert.ok(!lookup(map,']u',scope));
  const changed = build('map project.unread ]r\nmap project.lastUnread [r');
  assert.deepEqual(changed.errors,[]);
  assert.deepEqual(lookup(changed,']r').send,[']','u']);
  assert.deepEqual(lookup(changed,'[r','side').send,['[','u']);
});

test('the editable key file exhaustively lists actual actions and round-trips their defaults', () => {
  const source = mapTemplate(rows);
  const parsed = parseMaps(lines(source));
  assert.equal(parsed.inputs.size,0);
  assert.deepEqual(parsed.errors,[]);
  assert.equal(parsed.positions.size,rows.length+1);
  assert.equal(new Set(rows.map(r => r.id)).size,rows.length);
  const all = build(source.replace(/^# (?=map(?:leader)? )/gm,''));
  assert.deepEqual(all.errors,[]);
  assert.equal(all.inputs.size,rows.length+1);
  for (const row of all.rows) {
    assert.ok(parsed.positions.has(row.id),row.id);
    assert.deepEqual(row.keys,row.defaults,row.id);
    for (const key of row.keys) {
      assert.deepEqual(sequence(key.map(notation).join('')),key,row.id);
      for (const scope of row.scopes) {
        for (let n=1; n<key.length; n++)
          assert.ok(resolve(all,scope,key.slice(0,n))?.wait, row.id + ' prefix in ' + scope);
        const result = resolve(all,scope,key);
        if (row.arg) assert.equal(result?.arg,row.arg,row.id);
        else assert.equal(result?.row?.id,row.id,row.id + ' in ' + scope);
      }
    }
  }
});

test('help search keeps text input separate from navigation and supports remapped shortcuts', () => {
  const map = build();
  for (const [scope, item, action] of [
    ['help','/','help.search'], ['help','<D-f>','help.search'], ['help','n','help.match'],
    ['help','N','help.previousMatch'], ['help','q','popup.close'], ['helpFind','<D-/>','app.help'],
    ['helpFind','<C-n>','helpFind.down'], ['helpFind','<Up>','helpFind.up'], ['helpFind','<CR>','helpFind.locate'],
    ['helpFind','<Esc>','helpFind.cancel'], ['helpFind','<D-f>','helpFind.select'], ['read','/','read.search'],
  ]) assert.equal(lookup(map,item,scope)?.row.id,action);
  for (const key of ['q','n','N','j','k','?','/',':','<Space>','<D-k>']) {
    assert.ok(!lookup(map,key,'helpFind'),key);
  }
  const changed = build('map help.search f\nmap helpFind.down <C-j>');
  assert.deepEqual(changed.errors,[]);
  assert.equal(lookup(changed,'f','help').row.id,'help.search');
  assert.equal(lookup(changed,'<C-j>','helpFind').row.id,'helpFind.down');
  assert.ok(!lookup(changed,'/','help'));
  assert.ok(build('map helpFind.down j').errors.length);
});

test('Vim notation normalizes modifier order, physical Option keys, aliases, and printable Shift keys', () => {
  for (const [text,expected] of [
    ['<C-w>H',['C-w','H']], ['<Cmd-Shift-T>',['D-S-t']],['<S-D-CR>',['D-S-Enter']],
    ['<S-Tab>',['S-Tab']], ['<C-\\><C-n>',['C-\\','C-n']],['<C-[>',['Escape']],
    ['<A-/>',['A-/']],['<Space><lt><gt><Hash>',[' ','<','>','#']],['<D-?>',['D-S-/']],
    ['<s-1>',['!']],['<D-->',['D--']], ['<F12>',['F12']], ['<Return>',['Enter']],
  ]) {
    const actual = sequence(text);
    assert.deepEqual(actual,expected);
    assert.deepEqual(sequence(actual.map(notation).join('')),actual,text);
  }
  assert.equal(eventStroke({key:'Dead',code:'KeyE',altKey:true}),'A-e');
  assert.equal(eventStroke({key:'?',code:'Slash',metaKey:true,shiftKey:true}),'D-S-/');
  assert.equal(eventStroke({key:'{',code:'BracketLeft',shiftKey:true}),'{');
  assert.equal(eventStroke({key:'Escape',isComposing:true}),null);
  assert.equal(eventStroke({key:'y',keyCode:229}),null);
  assert.equal(display(sequence('<Leader>,')),'Space ,');
  assert.equal(ariaKeys(['D-k']),'Meta+k');
  assert.equal(ariaKeys(['g','x']),null);
  for (const text of ['','<','<INVALID>','<C-C-d>','<M->','123456789']) assert.throws(() => sequence(text),text);
});

test('same-scope duplicates, shadowed prefixes, implicit counters, input theft and bad names are rejected', () => {
  for (const item of ['map canvas.down k','map canvas.down g','map canvas.down kx','map canvas.up k k',
    'map canvas.down 3a','map canvas.down <Esc>','mapleader g','mapleader <Leader>',
    'map canvas.missing f','map canvas.up','map canvas.up <Unknown>',
    'map terminal.history j','map finder.locate x','map app.help <D-q>',
    'map editor.send <D-u>a','map confirm.yes <CR>','map canvas.up K\nmap canvas.up a']) {
    const m = build('# header\n' + item);
    assert.ok(m.errors.length,item);
    assert.ok(m.errors.every(s => s.includes('keymaps.conf 第 ')), item + ' ' + m.errors[0]);
  }
  assert.equal(build('map canvas.down <Down> j\nmap canvas.up none').errors.length,0);
  assert.equal(build('map canvas.up <Down>\nmap side.up <Down>').errors.length,0);
});

test('changing leader, exchanging motions, counts, operator objects, named registers and macro arguments', () => {
  const m = build(['mapleader ,','map canvas.up j','map canvas.down k <Down>','map canvas.draft <Leader>j',
    'map canvas.copyGroup yb','map canvas.archive none','map canvas.mark U','map canvas.record Q',
    'map canvas.play !','map canvas.register ;','map canvas.paste P'].join('\n'));
  assert.deepEqual(m.errors,[]);
  assert.equal(lookup(m,'<Space>,')?.row,undefined);
  assert.equal(lookup(m,',,').row.id,'menu.config');
  assert.equal(lookup(m,',j').row.id,'canvas.draft');
  assert.equal(lookup(m,'j').row.id,'canvas.up');
  assert.equal(lookup(m,'j','read').row.id,'read.down');
  assert.equal(lookup(m,'j','side').row.id,'side.down');
  assert.equal(lookup(m,'dd'),null);
  assert.deepEqual(lookup(m,'23<Down>').count,['2','3']);
  assert.deepEqual(lookup(m,'23<Down>').send,['j']);
  assert.deepEqual(lookup(m,'3;ayb').send,['"','a','y','i','g']);
  assert.deepEqual(lookup(m,';+P').send,['"','+','p']);
  assert.equal(lookup(m,';agg'),null);
  assert.deepEqual(lookup(m,'Uj').send,['m','j']);
  assert.deepEqual(lookup(m,'Qq').send,['q','q']);
  assert.deepEqual(resolve(m,'canvas',['Q'],true).send,['q']);
  assert.deepEqual(lookup(m,'!!').send,['@','@']);
  const next = Object.fromEntries(suggestions(lookup(m,','),[',']).rows);
  assert.match(next.j,/草稿/);
  assert.equal(next.w,'打开 工作台');
  assert.equal(lookup(m,'x','picker').row.agent,'codex');
  assert.equal(lookup(m,',w','inbox').row.plugin,'work-station');
});

test('a minimal user file gets only missing defaults with exact edit targets', () => {
  const r = createBindings();
  for (const body of ['', 'map canvas.down <Down>\n', '# mapleader ,\n']) {
    r.update(lines(body),agents,plugins);
    const suffix = r.supplement();
    assert.equal(suffix.includes('# mapleader '),!body.includes('mapleader'));
    assert.equal(suffix.includes('# map canvas.down '),!body.includes('canvas.down'));
    for (const id of ['mapleader','canvas.down','agent.codex','plugin.work-station']) {
      const {row,extraRow} = r.editorTarget(id);
      assert.equal(row || extraRow,1 + (row ? body : suffix).split('\n').findIndex(s => s.includes(id + ' ')));
      assert.equal(!!row,body.includes(id));
    }
    r.update(lines(body + suffix),agents,plugins);
    assert.equal(r.supplement(),'');
    assert.deepEqual(r.errors,[]);
  }
});

test('bindings reload atomically and support disabled, optional and later-installed actions', () => {
  const r = createBindings();
  const before = mapTemplate(catalog());
  const body = before + 'map canvas.down <Down>\nmap agent.extra <F8>\nmap plugin.work-station <Leader>j\n';
  r.update(lines(body),[],[]);
  assert.deepEqual(r.errors,[]);
  assert.equal(keymap.label('canvas.down'),'↓');
  assert.equal(r.supplement(),'');
  r.update(lines(body),agents,plugins);
  assert.deepEqual(r.errors,[]);
  assert.equal(lookup(keymap,'<F8>','picker').row.agent,'extra');
  assert.equal(lookup(keymap,'<Space>j').row.plugin,'work-station');
  assert.match(r.supplement(),/agent.codex/);
  const added = r.editorTarget('agent.codex');
  assert.equal(added.row,undefined);
  assert.match(added.extra.split('\n')[added.extraRow - 1],/^# map agent\.codex/);
  const current = r.editorTarget('canvas.down');
  assert.equal(current.row,parseMaps(lines(body)).positions.get('canvas.down'));
  assert.equal(current.extraRow,undefined);
  assert.doesNotMatch(r.supplement(),/canvas.down|plugin.work-station/);
  assert.ok(r.supplement().split('\n').every(s => !s || s.startsWith('#')));
  r.update(lines(body + 'map canvas.up <Down>'),agents,plugins);
  assert.match(r.errors[0],/重复/);
  assert.equal(keymap.label('canvas.down'),'↓');
  assert.equal(keymap.label('canvas.up'),'k');
  assert.deepEqual(guideLabels('canvas',[['hjkl','移动']]),[['h ↓ k l','移动']]);
  assert.deepEqual(guideLabels('tool',[['hjkl','浏览']]),[['hjkl','浏览']]);
  r.update(lines(before),agents,plugins);
  assert.equal(keymap.label('canvas.down'),'j');
  assert.equal(r.errors.length,0);
  assert.equal(parseMaps(lines(body).map(l => ({...l,included:true}))).inputs.size,0);
});

test('scope transitions and Escape cancel pending prefixes without swallowing text, counts or IME', () => {
  const r = createBindings();
  r.update(lines('map canvas.draft gc\nmap read.down J\nmap app.find <D-f>'),agents,plugins);
  const press = (s,key,extra={}) => r.accept(s,{key,...extra});
  assert.ok(press('canvas','g').wait);
  assert.ok(press('canvas','Escape').cancel);
  assert.ok(press('canvas','g').wait);
  assert.equal(press('editor','c').unbound,'c');
  assert.equal(press('agent','g').unbound,'g');
  assert.equal(press('agent','f',{metaKey:true}).row.id,'app.find');
  assert.equal(press('agent','k',{metaKey:true}).unbound,'D-k');
  assert.equal(press('confirm','y',{keyCode:229}),null);
  assert.equal(press('canvas','a',{isComposing:true}),null);
  assert.equal(press('canvas','Process',{keyCode:229,code:'KeyJ'}).row.id,'canvas.down');
  assert.ok(press('canvas','　').wait);
  assert.equal(press('canvas','，').row.id,'menu.config');
  assert.ok(press('side',' ').wait);
  assert.equal(press('side','Process',{keyCode:229,code:'Comma'}).row.id,'menu.config');
  assert.equal(press('settings','，').unbound,'，');
  assert.equal(press('agent','Process',{keyCode:229,code:'Comma'}),null);
  assert.ok(press('canvas','g').wait);
  assert.ok(press('canvas','d').cancel);
  assert.equal(press('canvas','c').wait,true);
  r.cancel();
  for (let i=0;i<50;i++) press('canvas','2');
  assert.equal(r.pending.buffer.length,3);
  assert.equal(press('canvas','k').count.join(''),'222');
  assert.ok(press('agent','\\',{ctrlKey:true}).wait);
  assert.ok(press('agent','n',{ctrlKey:true}).row.id === 'terminal.back');
});

test('appearance enumerates every setting with editable values, precise opacity and reliable provenance', () => {
  const base = lines(TEMPLATE,appearanceFile);
  const positions = appearancePositions(base);
  assert.deepEqual(settings.map(s => s.id).sort(),Object.keys(KEYS).sort());
  assert.equal(positions.size,settings.length);
  for (const field of settings) {
    const line = base[positions.get(field.id) - 1];
    assert.ok(line.text.includes('默认 ' + defaultValue(field)),line.text);
    assert.equal(parseConfig([{...line,text:line.text.slice(2)}]).errors.length,0);
  }
  for (let i=0;i<=100;i++) {
    const value=(i/100).toFixed(2);
    assert.equal(parseValue('background_opacity',value).value,i/100);
    assert.equal(parseConfig(lines('transparent ' + value,appearanceFile)).values.background_opacity,i/100);
  }
  for (const bad of ['-0.01','1.01','0.5.2','','NaN']) assert.ok(parseValue('background_opacity',bad).error);
  const src={};
  const {values,errors} = parseConfig([...lines('opacity 0.6\nfont_size 22\nblur 4','config'),
    ...lines('background_opacity 0.43\nbackground_blur auto\nfont_size auto',appearanceFile)],{},src);
  assert.deepEqual(errors,[]);
  assert.deepEqual(values,{background_opacity:.43});
  assert.equal(src.background_opacity.file,appearanceFile);
  assert.equal(effectiveValue(settings.find(x=>x.id==='font_size'),values),'终端 13 / 只读 14 px');
});

test('Codediff and Work Station keep separate shortcuts across leader changes and plugin toggles', () => {
  const installed = [
    {...plugins[0],view:{kind:'linearPipeline',title:'Work Station'}},
    {id:'codediff',view:{kind:'codeDiff',title:'Codediff'},keys:{open:'<Space>g'}},
  ];
  const all = catalog(agents,installed);
  const defaults = compile(all);
  assert.deepEqual(defaults.errors,[]);
  for (const scope of ['canvas','side','read','agent','tool'])
    assert.equal(lookup(defaults,'<D-S-g>',scope)?.row?.id,'app.codediff');
  assert.equal(lookup(defaults,'g','actions')?.row?.id,'actions.codediff');
  assert.equal(lookup(defaults,'<Space>w')?.row?.id,'plugin.work-station');
  assert.equal(lookup(defaults,'<Space>g')?.row?.id,'plugin.codediff');
  for (const scope of ['linearEditor','gitDialog','pluginSearch']) {
    for (const key of ['g','<Space>','<D-CR>','<D-S-g>'])
      assert.ok(!lookup(defaults,key,scope),scope + ' should handle ' + key + ' locally');
  }
  assert.equal(lookup(defaults,'<D-/>','linearEditor')?.row?.id,'app.help');
  assert.equal(lookup(defaults,'<D-;>','linearEditor')?.row?.id,'app.back');
  assert.ok(compile(all,parseMaps(lines('map app.codediff <D-k>'))).errors.length);

  const r = createBindings();
  const custom = lines('mapleader ,\nmap app.codediff <D-S-y>\nmap actions.codediff z');
  r.update(custom,agents,installed);
  assert.deepEqual(r.errors,[]);
  assert.equal(lookup(keymap,',g')?.row?.id,'plugin.codediff');
  assert.equal(lookup(keymap,',w')?.row?.id,'plugin.work-station');
  assert.equal(lookup(keymap,'<D-S-y>','read')?.row?.id,'app.codediff');
  assert.ok(!lookup(keymap,'<D-S-g>','read'));
  assert.equal(lookup(keymap,'z','actions')?.row?.id,'actions.codediff');
  assert.deepEqual(guideLabels('canvas',[['Space g','代码改动']]),[[',g','代码改动']]);
  r.update(custom,agents,installed.slice(0,1));
  assert.deepEqual(r.errors,[]);
  assert.ok(!lookup(keymap,'<D-S-y>','read'));
  assert.ok(!lookup(keymap,'z','actions'));
  r.update(custom,agents,installed);
  assert.equal(lookup(keymap,'<D-S-y>','read')?.row?.id,'app.codediff');
  r.update([],agents,plugins);
});

test('a transient empty or partial Neovim write never replaces the last good keymap', async () => {
  const r = createBindings();
  let raw = '';
  const poll = async (...reads) => {
    const result = await readConfigChange(() => {
      assert.ok(reads.length, 'unexpected config read');
      return reads.shift();
    },raw);
    assert.equal(reads.length,0);
    if (result) {
      raw = result.raw;
      r.update(result.lines,agents,plugins);
    }
  };
  const custom = lines('mapleader ,\nmap canvas.down <Down>');
  const invalid = [...custom,{...lines('map canvas.up <Down>')[0],line:3}];
  await poll(custom);
  await poll(custom);
  await poll([],invalid,invalid);
  assert.match(r.errors[0],/重复/);
  assert.equal(keymap.leader,',');
  assert.equal(keymap.label('canvas.down'),'↓');
  await poll(custom.slice(0,1),custom,custom);
  assert.deepEqual(r.errors,[]);
  await poll([],custom.slice(0,1),invalid);
  assert.equal(raw,JSON.stringify(custom));
  await poll([],custom);
  assert.equal(keymap.label('canvas.down'),'↓');
  await poll([],[]);
  assert.equal(keymap.leader,' ');
  assert.equal(keymap.label('canvas.down'),'j');
});

test('sidebar paging is independent of canvas and reader shortcuts', () => {
  const map = build('map side.halfDown <PageDown>\nmap side.halfUp <PageUp>');
  assert.deepEqual(map.errors, []);
  assert.equal(lookup(map, '<PageDown>', 'side').row.id, 'side.halfDown');
  assert.equal(lookup(map, '<PageUp>', 'side').row.id, 'side.halfUp');
  assert.equal(lookup(map, '<C-d>', 'canvas').row.id, 'canvas.halfDown');
  assert.equal(lookup(map, '<C-u>', 'read').row.id, 'read.halfUp');
});
