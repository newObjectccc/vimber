import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { parseSync } from 'vite';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const parse = path => parseSync(path, source(path)).program;
const slots = text => text.match(/\{\d+\}/g)?.sort() ?? [];

function checkCalls(node, messages, path) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'CallExpression' && node.callee.name === 'tr') {
    const [key, ...values] = node.arguments;
    // bindShell reads the literal from the marked HTML element below.
    if (path === 'src/shell.js' && key.name === 'key') return;
    assert.equal(key.type, 'Literal', path + ' needs a literal English message');
    const text = key.value;
    assert.ok(messages.has(text), path + ' has no translation for ' + text);
    const indices = slots(text).map(slot => Number(slot.slice(1, -1)));
    assert.equal(values.length, Math.max(-1, ...indices) + 1, path + ' supplies the wrong values for ' + text);
  }
  for (const child of Object.values(node)) checkCalls(child, messages, path);
}

for (const dir of ['src', 'src/mobile', 'pocket/src']) {
  test(dir + ' has matching English and Simplified Chinese messages and substitutions', () => {
    const messages = new Set();
    const catalog = parse(dir + '/zh-CN.js').body.find(item => item.type === 'ExportDefaultDeclaration');
    for (const {key, value} of catalog.declaration.properties) {
      const text = key.value;
      assert.ok(text && value.value?.trim(), 'Empty label for ' + text);
      assert.doesNotMatch(text, /\p{Script=Han}/u);
      assert.ok(!messages.has(text), 'Duplicate message ' + text);
      assert.deepEqual(slots(text), slots(value.value), 'Mismatched placeholders for ' + text);
      messages.add(text);
    }
    const files = readdirSync(new URL('../' + dir, import.meta.url), { recursive: true });
    for (const name of files) {
      if (!/\.jsx?$/.test(name) || name === 'zh-CN.js') continue;
      if (dir === 'src' && name.startsWith('mobile/')) continue;
      const path = dir + '/' + name;
      checkCalls(parse(path), messages, path);
    }
    if (dir === 'src') {
      for (const [tag, field, content] of source('index.html').matchAll(/<[^>]*data-label="([^"]+)"[^>]*>([^<]*)/g)) {
        const text = field === 'text' ? content : tag.match(new RegExp(' ' + field + '="([^"]*)"'))?.[1];
        assert.ok(messages.has(text), 'Missing shell translation for ' + tag);
      }
    }
  });
}
