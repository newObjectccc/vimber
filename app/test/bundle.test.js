import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'vite';

// Vite serves separate ES modules in development. An editor chunk importing
// the entry can pass those checks but leave EditorView undefined in WKWebView.
test('the packaged desktop entry and its static dependencies have no import cycles', async () => {
  const result = await build({ build: { write: false }, logLevel: 'error' });
  const chunks = new Map(result.output.filter((c) => c.type === 'chunk').map((c) => [c.fileName, c]));
  const seen = new Set();
  function visit(name, stack) {
    assert.ok(!stack.includes(name), [...stack, name].join(' -> '));
    if (seen.has(name)) return;
    seen.add(name);
    const chunk = chunks.get(name);
    assert.ok(chunk, 'missing packaged dependency ' + name);
    for (const child of chunk.imports) visit(child, [...stack, name]);
  }
  const entries = [...chunks.values()].filter((chunk) => chunk.isEntry);
  assert.ok(entries.length, 'missing application entry');
  for (const chunk of entries) visit(chunk.fileName, []);
});
