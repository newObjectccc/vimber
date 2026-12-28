// Ordinary API v2 panels share the host's isolated renderer. Signed drivers
// arrive separately and can never be pulled in by a bundler glob.
import panelDriver from './packages/driver.js';

export function createDrivers(host) {
  const drivers = new Map();
  for (const { kind, panel, create, editorScope, dialogScope } of [panelDriver]) {
    if (!kind || !panel || drivers.has(kind)) throw Error('重复或无效的插件视图 ' + kind);
    drivers.set(kind, { panel, editorScope, dialogScope, ...create(host) });
  }
  return drivers;
}
