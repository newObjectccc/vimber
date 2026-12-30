import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATE, appearanceFile, appearancePositions, appearanceTarget, settings, fontChain, parseConfig, parseValue, themeVars, windowColor } from '../src/config.js';

const file = (text, included = false, name = 'config') =>
  text.split('\n').map((t, i) => ({ file: name, line: i + 1, text: t, included }));

test('the untouched template changes nothing', () => {
  assert.deepEqual(parseConfig(file(TEMPLATE)), { values: {}, errors: [] });
  const enabled = TEMPLATE.replace(/^# (?=[a-z0-9_]+ )/gm, '').replace(/^include .*$/gm, '');
  const { values, errors } = parseConfig(file(enabled));
  assert.deepEqual(errors, []);
  assert.equal(values.background_opacity, .5);
  assert.equal(values.background_blur, undefined); // auto uses the native system material
  assert.equal(values.font_family, 'Sarasa Mono SC');
  assert.equal(values.background, '#000000');
});

test('sidebar_width accepts whole pixels, keeps the prior valid width and respects file precedence', () => {
  const row = settings.find(s => s.id === 'sidebar_width');
  assert.equal(row.value, '250');
  assert.equal(row.section, '窗口');
  assert.equal(settings.find(s => s.id === 'font_size').section, '字体');
  assert.equal(settings.find(s => s.id === 'selection_background').section, '配色');
  assert.equal(settings.find(s => s.id === 'color0').section, '终端调色板');
  for (const n of [200, 250, 321, 480]) assert.deepEqual(parseValue(row.id, String(n)), { value: n });
  for (const bad of ['199', '481', '0', '-8', '201.5', 'hello', '320px', '']) {
    const {values, errors} = parseConfig(file('sidebar_width ' + bad, false, appearanceFile), {sidebar_width: 301});
    assert.equal(values.sidebar_width, 301);
    assert.match(errors[0], /appearance\.conf.*sidebar_width.*200.*480/);
  }
  assert.equal(parseConfig([...file('sidebar_width 260'),
    ...file('sidebar_width 320 # wider', false, appearanceFile)]).values.sidebar_width, 320);
});

test('gpu_acceleration is on unless a file or :set turns it off', () => {
  const row = settings.find(s => s.id === 'gpu_acceleration');
  assert.deepEqual([row.value, row.section, row.aliases], ['on', '窗口', ['gpu']]);
  for (const value of ['on', 'off']) assert.deepEqual(parseValue(row.id, value), { value });
  for (const bad of ['auto', 'yes', '1', 'OFF', '']) {
    const { values, errors } = parseConfig(file('gpu_acceleration ' + bad, false, appearanceFile), { gpu_acceleration: 'off' });
    assert.equal(values.gpu_acceleration, 'off');
    assert.match(errors[0], /appearance\.conf.*gpu_acceleration.*on.*off/);
  }
  assert.equal(parseConfig([...file('gpu_acceleration on'),
    ...file('gpu off # integrated graphics', false, appearanceFile)]).values.gpu_acceleration, 'off');
});

test('older generated appearance files get a commented example of each newer setting on edit, custom files remain untouched', () => {
  const target = (text, id) => {
    const lines = file(text, false, appearanceFile);
    return appearanceTarget(lines, appearancePositions(lines), id);
  };
  const without = (...ids) => ids.reduce((text, id) => text.replace(new RegExp(`^# ${id} .*\\n`, 'm'), ''), TEMPLATE);
  const samples = { sidebar_width: /^# sidebar_width 250 /, gpu_acceleration: /^# gpu_acceleration on / };
  for (const missing of [['sidebar_width'], ['gpu_acceleration'], ['sidebar_width', 'gpu_acceleration']]) {
    const old = without(...missing);
    for (const id of missing) {
      const { extra, extraRow } = target(old, id);
      assert.match(extra.split('\n')[extraRow - 1], samples[id]);
      const updated = old + extra;
      assert.deepEqual(parseConfig(file(updated, false, appearanceFile)).values, {});
      for (const key of missing) {
        assert.ok(target(updated, key).row);
        assert.equal(updated.match(new RegExp(`^# ${key} `, 'gm')).length, 1);
      }
      assert.equal(target(updated, id).extra, undefined);
    }
    assert.equal(target(old, 'font_size').extraRow, undefined);
    assert.ok(target(old, 'font_size').row);
  }
  for (const body of [TEMPLATE, without('sidebar_width') + 'sidebar_width 305', '', 'font_size 18', '# custom file']) {
    for (const id of Object.keys(samples)) assert.equal(target(body, id).extra, undefined);
  }
});

test('kitty syntax: comments, colors, fonts, aliases', () => {
  const { values, errors } = parseConfig(file([
    'opacity 0.8 # see-through',
    'foreground #FCF',
    'font_family family="Sarasa Term SC Nerd" style=Regular',
    'window_padding_width 0',
  ].join('\n')));
  assert.deepEqual(errors, []);
  assert.deepEqual(values, { background_opacity: .8, foreground: '#ffccff', font_family: 'Sarasa Term SC Nerd', window_padding_width: 0 });
});

test('a bad line says where it is and keeps the previous value', () => {
  const { values, errors } = parseConfig(file('font_size huge\nbackground_opacity 2\nnope 1'), { font_size: 15 });
  assert.deepEqual(values, { font_size: 15 });
  assert.equal(errors.length, 3);
  assert.match(errors[0], /^config 第 1 行：font_size /);
  assert.match(errors[2], /第 3 行：nope 未知设置/);
  assert.ok(parseValue('constructor', 'x').error);
  assert.ok(parseValue('font_family', 'a";}body{').error);
});

test('included themes skip settings we do not have; later lines win', () => {
  const { values, errors } = parseConfig([
    ...file('color1 #ff6188\nactive_tab_foreground #000000\ncursor none\nbackground #2d2a2e', true, 'Monokai.conf'),
    ...file('background #000000'),
    { file: 'config', line: 3, text: 'include gone.conf', included: false, error: '读不到 gone.conf' },
  ]);
  assert.deepEqual(values, { color1: '#ff6188', background: '#000000' });
  assert.deepEqual(errors, ['config 第 3 行：读不到 gone.conf']);
});

test('theme only overrides what it sets', () => {
  assert.deepEqual(themeVars({ font_size: 13 }), {});
  assert.equal(windowColor({}, .5), 'rgba(0,0,0,0.5)');
  assert.equal(windowColor({ background: '#102030' }, 1), 'rgba(16,32,48,1)');
  const vars = themeVars({ background: '#202020', color6: '#00ffff' });
  assert.equal(vars['--panel'], '32,32,32');
  assert.equal(vars['--blue'], '#00ffff');
  assert.equal(vars['--agent-tint'], undefined);
  assert.equal(themeVars({ background: '#ffffff', foreground: '#222222' })['--agent-tint'], '38%');
  assert.ok(!('--fg' in vars) && !('--red' in vars));
  assert.equal(themeVars({ background: '#ffffff', foreground: '#000000', color3: '#d2b67b' })['--yellow'], 'rgb(126,109,74)');
});

test('naming the Sarasa build keeps the chain that avoids the slow font', () => {
  assert.equal(fontChain('Sarasa Term SC Nerd', 'base'), 'base');
  assert.equal(fontChain(undefined, 'base'), 'base');
  assert.equal(fontChain('Menlo', 'base'), '"Menlo",base');
});
