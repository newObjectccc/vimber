// This module runs only in a disposable Worker (or in the Node test runner).
// Never install a host function on the guest global. The only boundary is JSON.
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import { QuickJSFFI } from '@jitl/quickjs-singlefile-mjs-release-sync/ffi';
import loader from '@jitl/quickjs-singlefile-mjs-release-sync/emscripten-module';
import { byteLength, BUNDLE_BYTES } from './manifest.js';

const variant = { type: 'sync', importFFI: async () => QuickJSFFI, importModuleLoader: async () => loader };
const adapter = `(function (input) {
  const ctx = JSON.parse(input);
  const ui = render(ctx);
  if (!Array.isArray(ui)) throw "render(ctx) 应返回界面数组";
  return JSON.stringify({ ui, storage: ctx.storage });
})`;

// Only JSON crosses the boundary. A source requests one read or emits one
// batch per turn. It cannot see native handles, callbacks, credentials or DOM.
const sourceAdapter = `(function () {
  let iter;
  return function (input) {
    const event = JSON.parse(input);
    if (event.start) iter = sync(event.data);
    if (!iter || typeof iter.next !== 'function') throw '来源需要 function* sync(ctx)';
    const step = iter.next(event.start ? undefined : event.data);
    if (typeof step.done !== 'boolean') throw '来源返回的步骤无效';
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
    if (performance.now() >= deadline) throw Error('插件运行超时，已停止');
    throw Error(description || error);
  }

  function close() {
    if (render?.alive) render.dispose();
    if (vm.alive) vm.dispose();
  }

  try {
    deadline = performance.now() + 200;
    const script = vm.evalCode(code, 'main.js', { type: 'global', strict:true, compileOnly });
    checked(script, compileOnly ? 'main.js 编译失败，请检查脚本语法。原有插件未更改。' : '无法执行 main.js，请检查语法与内存使用').dispose();
    if (compileOnly) { close(); return; }
    const present = checked(vm.evalCode(source ? 'typeof sync' : 'typeof render'), '无法解析插件入口');
    try {
      if (vm.getString(present) !== 'function') throw Error(source ? '来源需要定义 function* sync(ctx)' : 'main.js 需要定义 render(ctx)');
    } finally { present.dispose(); }
    render = checked(vm.evalCode(source ? sourceAdapter : adapter), '初始化插件入口失败');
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
        result = checked(vm.callFunction(render, vm.undefined, arg), source ? '来源读取失败，请检查输入数据和 sync(ctx)' : '插件处理事件失败，请检查 render(ctx)');
        if (vm.typeof(result) !== 'string') throw Error('插件返回值无效');
        const output = vm.getString(result);
        if (source && byteLength(output) > SOURCE_BYTES) throw Error('来源单次返回不能超过 8 MiB');
        if (!source && byteLength(output) > BUNDLE_BYTES) throw Error('界面与偏好总计不能超过 256 KB');
        return output;
      } finally {
        result?.dispose();
        arg.dispose();
      }
    },
    close,
  };
}
