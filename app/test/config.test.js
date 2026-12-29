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

test('older generated appearance files get one commented width example on edit, custom files remain untouched', () => {
  const target = text => {
    const lines = file(text, false, appearanceFile);
    return appearanceTarget(lines, appearancePositions(lines), 'sidebar_width');
  };
  const old = TEMPLATE.replace(/^# sidebar_width .*\n/m, '');
  const { extra, extraRow } = target(old);
  assert.match(extra.split('\n')[extraRow - 1], /^# sidebar_width 250 /);
  const updated = old + extra;
  assert.equal(parseConfig(file(updated, false, appearanceFile)).values.sidebar_width, undefined);
  assert.ok(target(updated).row);
  for (const body of [updated, TEMPLATE, old + 'sidebar_width 305', '', 'font_size 18', '# custom file']) {
    assert.equal(target(body).extra, undefined);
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
