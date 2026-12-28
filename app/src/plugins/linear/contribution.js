// The stable v1 inheritance contract is the brief. Only the uncustomized
// built-in entry uses the paired-session implementation.
export const contribution = {
  id: 'work-station', kind: 'linearPipeline', panel: 'linear', title: 'Work Station',
  editorScope: 'linearEditor',
  transform(entry, override) {
    if (override?.view?.kind || ['sources', 'workflow', 'sessions', 'briefPrompt']
      .some(k => Object.hasOwn(override?.opts || {}, k))) return;
    entry.view = { ...entry.view, kind: this.kind };
    entry.opts = { ...entry.opts, sources: ['linear.mine'] };
  },
};
