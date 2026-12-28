// Only host-authored modules are bundled here. One driver may implement a
// whole class of installed plugins, but only one surface is mounted at once.
const modules = import.meta.glob('./*/driver.js', { eager: true, import: 'default' });

export function createDrivers(host) {
  const drivers = new Map();
  for (const { kind, panel, create, editorScope, dialogScope } of Object.values(modules)) {
    if (!kind || !panel || drivers.has(kind)) throw Error('重复或无效的插件视图 ' + kind);
    drivers.set(kind, { panel, editorScope, dialogScope, ...create(host) });
  }
  return drivers;
}
