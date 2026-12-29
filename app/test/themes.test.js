import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTINS, CLASSIC, activeTheme, appearance, catalogFor, editorTheme, findTheme,
  localThemes, matchesTheme, preferences, withoutColors } from '../src/themes/model.js';
import { themeVars, windowColor } from '../src/config.js';
import { PALETTE, ansiToHtml, setColors } from '../src/ansi.js';
import { prefixGuide } from '../src/keys.js';
import { isHostCommand } from '../src/plugins/registry.js';

const catalog = catalogFor({});
const colorKeys = ['background', 'foreground', 'cursor', 'cursor_text_color', 'selection_background',
  ...Array.from({length:16}, (_, i) => 'color' + i)];
function luminance(css) {
  const rgb = css.startsWith('#') ? css.slice(1).replace(/^(\w)(\w)(\w)$/, '$1$1$2$2$3$3')
    .match(/../g).map(x => parseInt(x,16)) : css.match(/\d+/g).map(Number);
  return rgb.reduce((v, channel, i) => {
    const n = channel / 255;
    return v + [0.2126,0.7152,0.0722][i] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  }, 0);
}
function contrast(a, b) {
  const pair = [luminance(a), luminance(b)].sort((x,y) => x - y);
  return (pair[1] + .05) / (pair[0] + .05);
}

test('the built-in schemes have complete ANSI palettes, readable status colors and independent fill text', () => {
  assert.equal(new Set(BUILTINS.map(t => t.id)).size, 12);
  for (const t of BUILTINS) {
    const v = appearance({}, {}, t), vars = themeVars(v);
    assert.ok(contrast(v.background, vars['--old']) >= 4.5);
    for (const key of colorKeys) assert.match(v[key], /^#[\da-f]{6}$/, t.id + ' ' + key);
    assert.equal(vars['--scheme'], t.mode);
    assert.ok(contrast(v.background, v.foreground) >= 4.5, t.id + ' foreground');
    assert.ok(contrast(v.background, vars['--dim']) >= 4.5, t.id + ' secondary');
    for (const key of ['red','green','yellow','orange','magenta','blue']) {
      const fill = vars['--' + key];
      assert.ok(contrast(v.background, fill) >= 4.5, t.id + ' ' + key);
      assert.ok(contrast(fill, vars['--on-' + key]) >= 4.5, t.id + ' on ' + key);
    }
    assert.ok(contrast(v.selection_background, vars['--on-selection']) >= 4.5);
    assert.ok(contrast(v.cursor, vars['--on-caret']) >= 4.5, t.id + ' block cursor');
    setColors(v);
    assert.deepEqual(PALETTE, colorKeys.slice(5).map(key => v[key]));
    assert.ok(ansiToHtml('\x1b[34mtest').includes(v.color4));
    assert.ok(ansiToHtml('\x1b[96mtest').includes(v.color14));
  }
  setColors({});
});

test('Neovim names, Latin and Chinese filters, and the original template shortcut coexist', () => {
  for (const t of BUILTINS) assert.equal(findTheme(catalog, t.id), t);
  assert.equal(findTheme(catalog,'tokyonight').id, 'tokyonight-moon');
  assert.equal(findTheme(catalog,'CATPPUCCIN Mocha').id, 'catppuccin-mocha');
  assert.equal(findTheme(catalog,'gruvbox').id,'gruvbox-dark');
  assert.equal(findTheme(catalog,'__proto__'), undefined);
  assert.ok(matchesTheme(findTheme(catalog,'catppuccin-frappe'), 'frappe'));
  assert.ok(matchesTheme(findTheme(catalog,'tokyonight-day'), '浅色'));
  assert.ok(isHostCommand('colorscheme') && isHostCommand('colo'));
  for (const hasCards of [false,true]) {
    const keys = new Map(prefixGuide({toks:[' ']}, { hasCards,hasWorkspace:hasCards }).rows);
    assert.equal(keys.get('C'), '主题');
    assert.equal(keys.get('t'), '透明度');
    if (hasCards) assert.equal(keys.get('T'), '模板');
  }
});

test('a fixed selection only replaces colors, with reversible config and :set layers', () => {
  const settings = { window_padding_width:0, background_blur:12, background_opacity:0, font_family:'Menlo',
    font_size:17, motion:'off' };
  const config = { ...settings, background:'#333333', color4:'#123456' };
  const overrides = { color6:'#003344', background_opacity:.32, motion:'auto' };
  const options = catalogFor(config);
  const original = activeTheme(undefined,options,'light');
  assert.equal(original.id,'config');
  assert.deepEqual(appearance(config,overrides,original),{ ...config, ...overrides });
  const preview = appearance(config, overrides, findTheme(options,'tokyonight-moon'), true);
  assert.equal(preview.color4, '#82aaff');
  assert.equal(preview.color6, '#86e1fc');
  assert.deepEqual(withoutColors(preview),{...settings,background_opacity:.32,motion:'auto',roles:preview.roles});
  assert.equal(windowColor(preview,preview.background_opacity),'rgba(34,36,54,0.32)');
  assert.equal(appearance(config,overrides,original).color6,'#003344');
  assert.deepEqual(appearance(config,{},CLASSIC),settings);
  assert.equal(activeTheme({},catalog,'light'),CLASSIC);
});

test('system mode keeps two independent choices, opts in only for new known editors', () => {
  const saved = {system:true, dark:'everforest-dark',light:'gruvbox-light',fixed:'classic'};
  assert.equal(activeTheme(saved,catalog,'dark').id, 'everforest-dark');
  assert.equal(activeTheme(saved,catalog,'light').id, 'gruvbox-light');
  assert.equal(editorTheme(saved,catalog,'light'),null);
  assert.equal(editorTheme({...saved,nvim:true},catalog,'dark'),'everforest-dark');
  assert.equal(editorTheme({...saved,nvim:true,system:false},catalog,'light'),null);
  const bad = {fixed:'file:gone',system:'no',nvim:1,dark:'gruvbox-light',light:'constructor'};
  assert.deepEqual(preferences(bad,catalog),preferences(null,catalog));
});

test('local files accept only colors, reject malformed inputs and never supply editor commands', () => {
  const { themes, issues } = localThemes([
    {name:'海风',text:'include ~/other.conf\nbackground #123\nforeground #fff\ncolor6 #fed\nfont_size 68\nmotion off\nbackground_opacity 1'},
    {name:'tokyonight-moon',text:'background #fff\nforeground #333\nnvim tokyonight-moon'},
    {name:'missing',text:null},
    {name:'bad',text:'background #xxx\nforeground #fff'},
    {name:'invisible',text:'background #fff\nforeground #fff'},
  ]);
  assert.equal(issues.length,3);
  assert.equal(themes.length,2);
  const options = catalogFor({}, themes);
  const v = themes[0].values;
  assert.equal(v.background,'#112233');
  assert.equal(v.color6,'#ffeedd');
  assert.equal(themes[1].mode,'light');
  assert.deepEqual(withoutColors(v),{});
  assert.equal(editorTheme({fixed:themes[1].id,nvim:true},options,'light'),null);
  assert.equal(findTheme(options,'tokyonight-moon').nvim,'tokyonight-moon');
});
