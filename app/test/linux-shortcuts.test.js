import assert from 'node:assert/strict';
import test from 'node:test';

// Node's platform can also be Linux. Only the desktop webview should opt in.
globalThis.window = { navigator: { platform:'Linux x86_64', userAgent:'AppleWebKit' } };
const { commandAlias, keyLabel, linuxDesktop } = await import('../src/platform.js');
const { createBindings, keyHint } = await import('../src/bindings/runtime.js');
const { keyFile } = await import('../src/bindings/map.js');
const { ariaKeys } = await import('../src/bindings/notation.js');
const { setupPrompt } = await import('../src/welcome.js');
delete globalThis.window;

const alias = (key, extra = {}) => ({ key, ctrlKey:true, altKey:true, ...extra });
function bindings(...maps) {
  const b = createBindings();
  b.update(maps.map((text,i) => ({file:keyFile, line:i+1, text, included:false})),[],[]);
  assert.deepEqual(b.errors,[]);
  return b;
}

test('Linux and WSLg use Ctrl+Alt for desktop shortcuts and keep ordinary Ctrl for the terminal', () => {
  assert.equal(linuxDesktop,true);
  const b = bindings();
  assert.equal(b.accept('canvas',alias('k')).row.id,'app.find');
  assert.equal(b.accept('agent',alias(';')).row.id,'app.back');
  assert.equal(b.accept('agent',{key:'c',ctrlKey:true}).unbound,'C-c');
  assert.equal(b.accept('agent',{key:'k',ctrlKey:true}).unbound,'C-k');
  assert.equal(b.accept('agent',alias('k',{isComposing:true})),null);
  assert.equal(commandAlias(alias('v',{keyCode:229})),false);
  assert.equal(b.accept('agent',alias('k',{getModifierState:m => m === 'AltGraph'})).unbound,'C-A-k');
  assert.equal(keyHint('app.back','⌘;'),'Ctrl+Alt+;');
  assert.equal(keyLabel('⇧⌘G'),'Ctrl+Alt+Shift+G');
  assert.equal(ariaKeys(['D-k']),'Control+Alt+k');
  assert.equal(ariaKeys(['C-c']),'Control+c');
});

test('Linux honors explicit Ctrl+Alt mappings before aliases and updates aliases after remapping', () => {
  const b = bindings('map canvas.down <C-A-k>');
  assert.equal(b.accept('canvas',alias('k')).row.id,'canvas.down');
  assert.equal(b.accept('agent',alias('k')).row.id,'app.find');
  const moved = bindings('map app.find <D-f>');
  assert.equal(moved.accept('canvas',alias('f')).row.id,'app.find');
  assert.equal(moved.accept('agent',alias('k')).unbound,'C-A-k');
  assert.equal(keyHint('app.find','⌘K'),'Ctrl+Alt+f');
});

test('Linux handles desktop shortcuts in the middle of a canvas key sequence', () => {
  const b = bindings();
  assert.ok(b.accept('canvas',{key:'g'}).wait);
  assert.equal(b.accept('canvas',alias('k')).row?.id,'app.find');
});

test('onboarding keeps the agent and tmux in the same distribution', () => {
  assert.match(setupPrompt(false,false),/Linux or WSLg/);
  assert.match(setupPrompt(false,true),/tmux 3\.2/);
  assert.doesNotMatch(setupPrompt(true,false),/brew|Mac|tmux 3\.2/);
});
