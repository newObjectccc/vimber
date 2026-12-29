import { tr } from '../i18n.js';
import { keymap } from '../bindings/runtime.js';
import { compile } from '../bindings/map.js';
import { catalog as keyCatalog } from '../bindings/catalog.js';

// Compile the same user mappings as the live dispatcher, including mappings
// for plugins that have never been installed or are currently disabled.
export function checkedShortcut(p, active, agents, bindings = keymap) {
  const plugins = [...active.filter(item => item.id !== p.id), p];
  const preview = compile(keyCatalog(agents, plugins), bindings);
  if (preview.errors.length) throw Error(`${tr('Plugin shortcut unavailable ·')} ` + preview.errors[0]);
  return preview.label('plugin.' + p.id, true, '');
}
