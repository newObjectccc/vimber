import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'vite';

test('desktop builds expose the same commands apart from the native test driver', () => {
  const rust = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const handlers = [...rust.matchAll(/tauri::generate_handler!\[([^\]]+)\]/g)]
    .map(([, list]) => list.split(',').map(name => name.trim()).filter(Boolean).sort());
  assert.equal(handlers.length, 2);
  const driver = new Set(['e2e_log','e2e_snapshot','plugin_menu::e2e_plugin_menu']);
  const [testBuild, production] = handlers;
  assert.deepEqual(testBuild.filter(name => !driver.has(name)), production);
  assert.ok(production.includes('refresh_agents') && production.includes('read_consensus'));
});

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
