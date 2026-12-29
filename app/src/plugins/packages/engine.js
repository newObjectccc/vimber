import { tr } from '../../i18n.js';
// This module runs only in a disposable Worker (or in the Node test runner).
// Never install a host function on the guest global. The only boundary is JSON.
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import { QuickJSFFI } from '@jitl/quickjs-singlefile-mjs-release-sync/ffi';
import loader from '@jitl/quickjs-singlefile-mjs-release-sync/emscripten-module';
import { byteLength, BUNDLE_BYTES } from './manifest.js';

const variant = { type: 'sync', importFFI: async () => QuickJSFFI, importModuleLoader: async () => loader };
const adapter = () => `(function (input) {
  const ctx = JSON.parse(input);
  const ui = render(ctx);
  if (!Array.isArray(ui)) throw ${JSON.stringify(tr('render(ctx) must return an array of UI elements'))};
  return JSON.stringify({ ui, storage: ctx.storage });
})`;

// Only JSON crosses the boundary. A source requests one read or emits one
// batch per turn. It cannot see native handles, callbacks, credentials or DOM.
const sourceAdapter = () => `(function () {
  let iter;
  return function (input) {
    const event = JSON.parse(input);
    if (event.start) iter = sync(event.data);
    if (!iter || typeof iter.next !== 'function') throw ${JSON.stringify(tr('Source must define function* sync(ctx)'))};
    const step = iter.next(event.start ? undefined : event.data);
    if (typeof step.done !== 'boolean') throw ${JSON.stringify(tr('Invalid source step'))};
    return JSON.stringify(step.done ? { done:true } : step.value);
  };
})()`;

export const SOURCE_BYTES = 8 * 1024 * 1024;
export async function startGuest(code, compileOnly = false, source = false) {
  const module = await newQuickJSWASMModuleFromVariant(variant);
  const vm = module.newContext();
  vm.runtime.setMemoryLimit((source ? 96 : 16) * 1024 * 1024);
  vm.runtime.setMaxStackSize(384 * 1024);
  let deadline, render;
  vm.runtime.setInterruptHandler(() => performance.now() >= deadline);

  function checked(result, error) {
    if (!result.error) return result.value;
    // Avoid invoking getters, proxies or toJSON on a guest exception.
    const guest = result.error;
    const description = vm.typeof(guest) === 'string' ? vm.getString(guest).slice(0, 180) : '';
    guest.dispose();
    if (performance.now() >= deadline) throw Error(tr('Plugin timed out and was stopped'));
    throw Error(description || error);
  }

  function close() {
    if (render?.alive) render.dispose();
    if (vm.alive) vm.dispose();
  }

  try {
    deadline = performance.now() + 200;
    const script = vm.evalCode(code, 'main.js', { type: 'global', strict:true, compileOnly });
    checked(script, compileOnly ? tr('Couldn’t compile main.js. Check script syntax. Existing plugin unchanged.') : tr('Can’t run main.js. Check syntax and memory use.')).dispose();
    if (compileOnly) { close(); return; }
    const present = checked(vm.evalCode(source ? 'typeof sync' : 'typeof render'), tr('Can’t parse plugin entry'));
    try {
      if (vm.getString(present) !== 'function') throw Error(source ? tr('Source must define function* sync(ctx)') : tr('main.js must define render(ctx)'));
    } finally { present.dispose(); }
    render = checked(vm.evalCode(source ? sourceAdapter() : adapter()), tr('Can’t initialize plugin entry'));
  } catch (error) {
    close();
    throw error;
  }

  return {
    send(input) {
      deadline = performance.now() + (source ? 1200 : 150);
      const arg = vm.newString(input);
      let result;
      try {
        result = checked(vm.callFunction(render, vm.undefined, arg), source ? tr('Source read failed. Check inputs and sync(ctx).') : tr('Plugin event failed. Check render(ctx).'));
        if (vm.typeof(result) !== 'string') throw Error(tr('Invalid plugin result'));
        const output = vm.getString(result);
        if (source && byteLength(output) > SOURCE_BYTES) throw Error(tr('A single source result cannot exceed 8 MiB'));
        if (!source && byteLength(output) > BUNDLE_BYTES) throw Error(tr('UI and preferences cannot exceed 256 KB combined'));
        return output;
      } finally {
        result?.dispose();
        arg.dispose();
      }
    },
    close,
  };
}
