import { targetFor } from '../registry.js';

// Serialise autosaves per document. A stale reply must not mark newer text
// as saved or accidentally redirect it after a keyboard selection change.
export class Draft {
  constructor(target, doc, initial, save) {
    this.target = target;
    this.doc = doc;
    this.body = this.saved = initial.body;
    this.revision = initial.revision;
    this.save = save;
    this.error = '';
  }
  get dirty() { return this.body !== this.saved; }
  set(body) {
    this.body = body;
    this.error = '';
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush().catch(() => {}), 350);
    this.notify?.();
  }
  flush() {
    clearTimeout(this.timer);
    if (this.pending) return this.pending;
    if (!this.dirty) return Promise.resolve();
    this.error = '';
    this.pending = this.drain().finally(() => {
      this.pending = null;
      this.notify?.();
    });
    this.notify?.();
    return this.pending;
  }
  async drain() {
    while (this.dirty) {
      const body = this.body;
      try {
        const result = await this.save({ target: this.target, doc: this.doc, body, expected: this.revision });
        this.saved = body;
        this.revision = result.revision;
      } catch (error) {
        this.error = error?.message || String(error);
        throw error;
      }
    }
  }
}

export function draftTarget(row, state, spec) {
  if (!row || row.removed) return;
  const choice = state.linearProjects?.[row.id];
  const current = state.workspaces.find(ws => ws.path === state.ws)?.path;
  const path = choice ? state.workspaces.find(ws => ws.path === choice)?.path :
    targetFor(spec, row.item.project, state.workspaces, current).path;
  if (path) return { issue: row.id, workspace: path };
}

export function plan(id, row, target, docs, agents) {
  if (!row || row.removed || !docs || target?.issue !== row.id || !agents.work || !agents.check)
    throw new Error('请确认 Issue、项目和两个 Agent。');
  for (const doc of [docs.consensus, docs.acceptance]) {
    if (!doc.body.trim() || doc.dirty || doc.pending || doc.target.issue !== row.id || doc.target.workspace !== target.workspace)
      throw new Error('请先保存两份 Markdown。');
  }
  return {
    id, item: { id: row.id, version: row.item.version }, workspace: target.workspace,
    executor: agents.work, reviewer: agents.check,
    consensus: docs.consensus.revision, acceptance: docs.acceptance.revision,
  };
}
