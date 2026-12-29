import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { helpResults } from '../src/help.js';

const groups = [
  ['画布与项目栏', [['⌘K', '搜索会话'], ['Space d  :md', '创建共识 Markdown'], ['Ctrl+R', '重新检测']]],
  ['命令与外观', [[':resume [all]  :restart', '接回会话 / 重启'], ['⌃n', '下一条']]],
  ['插件与工作台', [[':diff <Space>g', 'Codediff'], ['来自插件的说明']]],
];

test('help filters by section, shortcut and description across columns, keeping the original order', () => {
  const result = helpResults(groups, ' 会话  ', true);
  assert.equal(result.count, 2);
  assert.equal(result.body.match(/ data-hit/g).length, 2);
  assert.ok(result.body.indexOf('⌘K') < result.body.indexOf(':resume'));
  assert.doesNotMatch(result.body, /插件|共识/);
  const combined = helpResults(groups, '  画布   :MD  共识 ', true);
  assert.equal(combined.count, 1);
  assert.match(combined.body, /<mark>画布<\/mark>与项目栏/);
  assert.match(combined.body, /<mark>:md<\/mark>/);
  assert.match(combined.body, /创建<mark>共识<\/mark>/);
  assert.equal(helpResults(groups, '插件与工作台', true).count, 2);
  assert.equal(helpResults(groups, 'CODEDIFF', true).count, 1);
  assert.equal(helpResults(groups, '命令 共识', true).count, 0);
});

test('help recognises written modifier keys and preserves the displayed spelling', () => {
  for (const [query, visible] of [['Cmd+k','⌘K'],['command+K','⌘K'],['⌃r','Ctrl+R'],['Ctrl+n','⌃n'],[':RESUME',':resume']]) {
    const { body, count } = helpResults(groups, query, true);
    assert.equal(count, 1, query);
    assert.ok(body.includes('<mark>' + visible + '</mark>'), query);
  }
});

test('Space sequences stay together and combined Mac modifiers can be entered in either order', () => {
  const shortcuts = [['快捷键', [['Space d', 'Markdown'], ['<Space>D / <Space>p', '复制会话配置'],
    ['<Space>g', 'Codediff'], ['⇧⌘G', '代码改动'], ['⌘⇧,', '主题']]]];
  for (const [query, visible] of [['space d','Space d'],['Space D','&lt;Space&gt;D'],['Space+g','&lt;Space&gt;g'],['<Space>d','Space d'],
    ['快捷键 Space g','&lt;Space&gt;g'],['cmd+shift+g','⇧⌘G'],['Shift+Cmd+,','⌘⇧,']]) {
    const { count, body } = helpResults(shortcuts, query, true);
    assert.equal(count, 1, query);
    assert.ok(body.includes('<mark>' + visible + '</mark>'), query);
  }
});

test('full help highlights only matching rows, an empty query restores the entire list', () => {
  const full = helpResults(groups, '  ', true);
  assert.equal(full.count, 0);
  assert.equal(full.body.match(/<tr>/g).length, 7);
  assert.doesNotMatch(full.body, /<mark>|data-hit/);
  const located = helpResults(groups, '命令 会话', false);
  assert.equal(located.count, 1);
  assert.equal(located.body.match(/<tr/g).length, 7);
  assert.match(located.body, /搜索会话/);
  assert.match(located.body, /接回<mark>会话<\/mark>/);
  assert.match(helpResults(groups, '不存在', true).body, /没有匹配/);
});

test('overlapping search terms leave the original text intact', () => {
  const text = '创建共识 Markdown';
  for (const query of ['创建共 建共识', '共识 共识', 'Mark markdown', '共识 创建共识']) {
    const { body, count } = helpResults([['画布', [[text]]]],query,true);
    assert.equal(count, 1);
    assert.equal(body.replace(/<[^>]+>/g, ''), '画布' + text);
  }
});

test('help treats punctuation literally and escapes section, key and plugin content even when marked', () => {
  const special = [['<a>&', [['[.*?](\\) $^+{|}', '<img src="test">']]]];
  for (const query of ['[.*?](\\)', '$^+{|}', '<img', '<a>', '&', '"']) {
    const { body, count } = helpResults(special, query, true);
    assert.equal(count, 1, query);
    assert.doesNotMatch(body, /<img|<a>|"test"/);
    assert.match(body, /<mark>/);
    assert.match(body, /&amp;/);
  }
  assert.equal(helpResults(groups, '.*', true).count, 0);
});
