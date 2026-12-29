import { tr, localize } from '../i18n.js';
// Compatibility slots for signed drivers. Keep these data-only so the
// manifest checker and keymap compiler never load a driver's code.
// The stable v1 inheritance contract is the brief. Only the uncustomized
// signed entry uses the paired-session implementation.
export let station;
localize(() => {
  station = {
    id: 'work-station', kind: 'linearPipeline', panel: 'linear', title: 'Work Station',
    editorScope: 'linearEditor', icon:'sunrise',
    description:tr('Track Linear issues, monitor sessions and coordinate implementation and review.'),
    transform(entry, override) {
      if (override?.view?.kind || ['sources', 'workflow', 'sessions', 'briefPrompt']
        .some(k => Object.hasOwn(override?.opts || {}, k))) return;
      entry.view = { ...entry.view, kind: this.kind };
      entry.opts = { ...entry.opts, sources: ['linear.mine'] };
    },
  };
});

// The repository service is provided by the application. A manifest can
// customize its entry but can never give another plugin access to Git.
export let review, slots;
localize(() => {
  review = {
    id: 'codediff', kind: 'codeDiff', panel: 'codediff', title: 'Codediff',
    reserved: true, dialogScope: 'gitDialog', icon:'diff',
    description:tr('Review session changes, manage branches and worktrees, and stage or commit selected changes.'),
    session: {
      command: 'codediff', label: tr('View code changes'), hint: tr('Code changes'), icon: 'diff',
      key: 'g', shortcut: '<D-S-g>', display: '⇧⌘G',
    },
  };
  slots = [station, review];
});
export const slotFor = id => slots.find(d => d.id === id);
export let pluginEditors, reservedViews;
localize(() => {
  pluginEditors = slots.map(d => d.editorScope).filter(Boolean);
  reservedViews = slots.filter(d => d.reserved);
});
export const canDerive = p => p.api === 1 && !p.parent && !reservedViews.some(d => d.kind === p.view.kind);

export function resolveBuiltin(entry, override) {
  for (const def of reservedViews) {
    if ((entry.view.kind === def.kind) !== (entry.builtin && entry.id === def.id))
      throw new Error(def.kind + ` ${tr('Reserved for official plugin')} ` + def.title + ` ${tr('only')}`);
  }
  if (entry.builtin) slots.find(d => d.id === entry.id)?.transform?.(entry, override);
}

export function sessionActions(plugins) {
  return slots.flatMap(d => {
    if (!d.session) return [];
    const plugin = plugins.find(p => p.id === d.id && p.view.kind === d.kind);
    return plugin ? [{ ...d.session, title: d.title, plugin }] : [];
  });
}

export const optionalBinding = id => slots.some(d => d.session &&
  (id === 'app.' + d.session.command || id === 'actions.' + d.session.command));
