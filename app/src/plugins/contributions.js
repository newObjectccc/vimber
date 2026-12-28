// Compatibility slots for signed drivers. Keep these data-only so the
// manifest checker and keymap compiler never load a driver's code.
// The stable v1 inheritance contract is the brief. Only the uncustomized
// signed entry uses the paired-session implementation.
export const station = {
  id: 'work-station', kind: 'linearPipeline', panel: 'linear', title: 'Work Station',
  editorScope: 'linearEditor', icon:'sunrise',
  description:'整理 Linear 任务，安排两个 Agent 分别执行和验收。',
  transform(entry, override) {
    if (override?.view?.kind || ['sources', 'workflow', 'sessions', 'briefPrompt']
      .some(k => Object.hasOwn(override?.opts || {}, k))) return;
    entry.view = { ...entry.view, kind: this.kind };
    entry.opts = { ...entry.opts, sources: ['linear.mine'] };
  },
};

// The repository service is provided by the application. A manifest can
// customize its entry but can never give another plugin access to Git.
export const review = {
  id: 'codediff', kind: 'codeDiff', panel: 'codediff', title: 'Codediff',
  reserved: true, dialogScope: 'gitDialog', icon:'diff',
  description:'审阅会话改动，管理分支和工作树，按需暂存或提交。',
  session: {
    command: 'codediff', label: '查看代码改动', hint: '代码改动', icon: 'diff',
    key: 'g', shortcut: '<D-S-g>', display: '⇧⌘G',
  },
};

export const slots = [station, review];
export const slotFor = id => slots.find(d => d.id === id);
export const pluginEditors = slots.map(d => d.editorScope).filter(Boolean);
export const reservedViews = slots.filter(d => d.reserved);
export const canDerive = p => p.api === 1 && !p.parent && !reservedViews.some(d => d.kind === p.view.kind);

export function resolveBuiltin(entry, override) {
  for (const def of reservedViews) {
    if ((entry.view.kind === def.kind) !== (entry.builtin && entry.id === def.id))
      throw new Error(def.kind + ' 仅供官方插件 ' + def.title + ' 使用');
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
