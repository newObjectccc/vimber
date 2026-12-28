// Trusted integration metadata only. Keep this module usable by Node, the
// keymap compiler and the offline manifest checker without loading DOM or CSS.
import { contribution as review } from './codediff/contribution.js';
import { contribution as station } from './linear/contribution.js';

const builtins = [station, review];
export const pluginEditors = builtins.map(d => d.editorScope).filter(Boolean);
export const reservedViews = builtins.filter(d => d.reserved);
export const canDerive = p => p.api === 1 && !p.parent && !reservedViews.some(d => d.kind === p.view.kind);

export function resolveBuiltin(entry, override) {
  for (const def of reservedViews) {
    if ((entry.view.kind === def.kind) !== (entry.builtin && entry.id === def.id))
      throw new Error(def.kind + ' 仅供内置 ' + def.title + ' 使用');
  }
  if (entry.builtin) builtins.find(d => d.id === entry.id)?.transform?.(entry, override);
}

export function sessionActions(plugins) {
  return builtins.flatMap(d => {
    if (!d.session) return [];
    const plugin = plugins.find(p => p.id === d.id && p.view.kind === d.kind);
    return plugin ? [{ ...d.session, title: d.title, plugin }] : [];
  });
}

export const optionalBinding = id => builtins.some(d => d.session &&
  (id === 'app.' + d.session.command || id === 'actions.' + d.session.command));
