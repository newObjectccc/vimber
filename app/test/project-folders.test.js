import test from 'node:test';
import assert from 'node:assert/strict';
import { pathArg, parentPath, folderChoices, dirsHtml } from '../src/project-folders.js';
import { setLanguage } from '../src/language.js';

test('only add and path commands provide project names, including spaces and shorthand', () => {
  assert.deepEqual(pathArg('add  My Project'), { prefix: 'add  ', path: 'My Project' });
  assert.deepEqual(pathArg('~/项目'), { prefix: '', path: '~/项目' });
  assert.deepEqual(pathArg('/Projects/new'), { prefix: '', path: '/Projects/new' });
  assert.equal(pathArg('new codex /Projects/demo'), null);
  assert.equal(pathArg('address'), null);
  assert.equal(parentPath('~/Projects/fresh/'), '~/Projects/');
  assert.equal(parentPath('fresh'), '~/');
});

test('Enter defaults to the typed new folder only when there are no matches', () => {
  const missing = folderChoices('Project/中文 demo', { items: [], create: true });
  assert.ok(missing.creating);
  assert.equal(missing.target, 'Project/中文 demo');
  assert.match(dirsHtml(missing), /~\/Project\/中文 demo/);
  const similar = folderChoices('app', { items: ['~/apple/', '~/application/'], create: true });
  assert.equal(similar.target, '~/apple/');
  assert.equal(similar.creating, false);
  similar.sel = 2;
  assert.ok(similar.creating);
  assert.equal(similar.target, 'app');
  assert.match(dirsHtml(similar, '⌘J'), /<kbd>⌘J<\/kbd>/);
  assert.doesNotMatch(dirsHtml(similar), /Enter to add/);
});

test('no creation action for an existing path, empty input, empty listing or error', () => {
  for (const d of [
    folderChoices('demo', { items: ['~/demo/'] }),
    folderChoices('~/demo/', { items: [] }),
    folderChoices('~', { items: ['~/demo/'] }),
    folderChoices('', { items: ['~/demo/'] }),
    folderChoices('file', { error: 'Not a directory' }),
  ]) {
    assert.equal(d.creating, false);
    assert.doesNotMatch(dirsHtml(d), /dir-create/);
  }
  const empty = folderChoices('~/demo/', { items: [] });
  assert.equal(empty.target, '~/demo/');
  assert.match(dirsHtml(empty), /Enter to add ~\/demo/);
});

test('folder names and access errors remain text, including in the translated action', () => {
  const d = folderChoices('new <tag>&"', { create: true });
  assert.match(dirsHtml(d), /Create and add/);
  setLanguage('zh-CN');
  try {
    assert.match(dirsHtml(d), /创建并添加/);
    assert.match(dirsHtml(d), /~\/new &lt;tag&gt;&amp;&quot;/);
    const err = dirsHtml(folderChoices('bad', { error: 'Denied <tag>' }));
    assert.match(err, /role="alert">Denied &lt;tag&gt;/);
    assert.doesNotMatch(err, /<tag>/);
  } finally { setLanguage('en'); }
});
