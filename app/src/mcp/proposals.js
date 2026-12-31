import { applyPlan } from './apply.js';
import {
  fail,
  Fault,
  getWorkspace,
  hash,
  limits,
  pageNext,
  revision,
  safeError,
  slicePage,
  success,
} from './guards.js';
import { planChanges } from './plan.js';

// Persist only compact, scoped receipts. Approval bodies and file contents
// live in memory. A desktop restart expires them instead of replaying them.
export function publicReceipt({ profile, connection, agent, fingerprint, ...visible }) {
  return visible;
}
export function receiptNext(record) {
  switch (record.status) {
    case 'pending':
      return 'Not executed. Ask the user to review in Vimber :mcp. If the host blocks withdrawal, check get_proposal and ask the user to reject the pending proposal there. Do not resubmit.';
    case 'applying':
      return 'Approval is being processed. Check get_proposal again. Do not submit another action.';
    case 'applied':
      return record.delivery === 'draft_only'
        ? 'Saved, not started. The user may review and send the draft in Vimber.'
        : record.delivery
          ? 'Submitted to the CLI. Use get_session or get_progress. Do not assume completion.'
          : 'Read get_canvas to see the latest state before proposing more changes.';
    case 'staged':
      return 'Card saved but not sent. Review the draft in Vimber. Do not create a duplicate card.';
    case 'uncertain':
      return 'Do not retry. Ask the user to verify the original terminal, files and canvas first.';
    case 'rejected':
    case 'cancelled':
      return 'No change was applied. Respect the decision. Do not automatically resubmit.';
    default:
      return new Fault(record.reason || 'EXPIRED').next;
  }
}
function receipt(record) {
  return success(publicReceipt(record), receiptNext(record));
}

export class Proposals {
  constructor(ctx, records, changed) {
    this.ctx = ctx;
    this.changed = changed;
    this.plans = new Map();
    this.records = records.map((r) => {
      if (!r || typeof r.proposalId !== 'string' || typeof r.profile !== 'string' || !Array.isArray(r.effects))
        fail('SAVE_FAILED');
      if (r.status === 'applying')
        return { ...r, status: 'uncertain', reason: 'INTERRUPTED', completedAt: Date.now() };
      if (r.status === 'pending') return { ...r, status: 'expired', reason: 'EXPIRED', completedAt: Date.now() };
      return r;
    });
    this.writing = false;
    this.saving = Promise.resolve();
  }
  get pending() {
    return this.records.filter((r) => r.status === 'pending');
  }
  owned(grant) {
    return this.records.filter((r) => r.profile === grant.id && r.connection === grant.connection);
  }
  expire() {
    if (this.writing) return;
    const now = Date.now();
    const revisions = new Map();
    let stale = false;
    for (const r of this.pending) {
      const plan = this.plans.get(r.proposalId);
      let reason;
      if (r.expiresAt <= now || !plan) reason = 'EXPIRED';
      else {
        try {
          // Hidden or replaced projects invalidate the original review.
          // Re-showing a project must never re-arm a stale send.
          const w = getWorkspace(this.ctx, plan.grant, r.workspaceId);
          if (w.path !== plan.workspace) fail('ACCESS_DENIED');
          if (!revisions.has(w)) revisions.set(w, revision(this.ctx, w));
          if (revisions.get(w) !== plan.revision) reason = 'CANVAS_CHANGED';
        } catch (e) {
          reason = safeError(e).code;
        }
      }
      if (!reason) continue;
      Object.assign(r, { status: reason === 'EXPIRED' ? 'expired' : 'failed', reason, completedAt: now });
      this.plans.delete(r.proposalId);
      stale = true;
    }
    // Stale bodies have already been discarded. Any pending receipt left
    // on disk also expires on startup, even when the journal is unavailable.
    if (stale) this.save().catch(() => {});
  }
  async locked(fn) {
    if (this.writing) fail('DESKTOP_BUSY');
    this.expire();
    this.writing = true;
    try {
      return await fn();
    } finally {
      this.writing = false;
      this.changed();
    }
  }
  async save(records = this.records) {
    // A background expiry must never overwrite a later approval checkpoint.
    const snapshot = structuredClone(records);
    const saving = this.saving.then(() => this.ctx.invoke('mcp_receipts', { records: snapshot }));
    this.saving = saving.catch(() => {});
    try {
      await saving;
    } catch {
      fail('SAVE_FAILED');
    }
  }
  async submit(grant, name, args, authorize) {
    return this.locked(async () => {
      const fingerprint = hash([name, args]);
      const existing = this.owned(grant).find((r) => r.requestId === args.requestId);
      if (existing) {
        if (existing.fingerprint !== fingerprint) fail('REQUEST_ID_CONFLICT');
        return receipt(existing);
      }
      if (this.pending.length >= 24 || this.pending.filter((r) => r.profile === grant.id).length >= limits.pending)
        fail('QUEUE_FULL');
      const w = getWorkspace(this.ctx, grant, args.workspaceId);
      const plan = await planChanges(this.ctx, grant, w, name, args);
      authorize();
      getWorkspace(this.ctx, grant, args.workspaceId);
      const createdAt = Date.now();
      const record = {
        proposalId: crypto.randomUUID(),
        requestId: args.requestId,
        workspaceId: w.mcpId,
        profile: grant.id,
        ...(grant.connection && { connection: grant.connection, agent: grant.agent }),
        tool: name,
        fingerprint,
        status: 'pending',
        createdAt,
        expiresAt: createdAt + limits.expiresSeconds * 1000,
        effects: plan.effects,
      };
      const next = [record, ...this.records];
      if (next.length > limits.retainedReceipts)
        next.splice(
          next.findLastIndex((r) => r.status !== 'pending'),
          1
        );
      await this.save(next);
      authorize();
      this.records = next;
      this.plans.set(record.proposalId, { ...plan, grant });
      return receipt(record);
    });
  }
  find(grant, id) {
    const r = this.owned(grant).find((r) => r.proposalId === id);
    if (!r) fail('PROPOSAL_UNAVAILABLE');
    return r;
  }
  read(grant, name, args) {
    this.expire();
    if (name === 'get_proposal') return receipt(this.find(grant, args.proposalId));
    const data = slicePage(
      this.owned(grant)
        .filter((r) => !args.requestId || args.requestId === r.requestId)
        .map(publicReceipt),
      args,
      'proposals'
    );
    if (args.requestId && !data.total)
      return success(
        data,
        'No retained receipt. The request may still be in flight or the record may have been evicted. Verify the target in Vimber. Do not automatically resubmit.'
      );
    return success(data, pageNext(data, 'Read get_proposal for next steps. A pending proposal has not run.'));
  }
  async decline(grant, id, status = 'cancelled') {
    return this.locked(async () => {
      const r = this.find(grant, id);
      if (r.status === status) return receipt(r);
      if (r.status !== 'pending') fail('PROPOSAL_FINAL');
      const next = { ...r, status, completedAt: Date.now() };
      await this.save(this.records.map((item) => (item === r ? next : item)));
      Object.assign(r, next);
      this.plans.delete(id);
      return receipt(r);
    });
  }
  revoke(profile, connection) {
    for (const r of this.pending) {
      if (profile && r.profile !== profile) continue;
      if (connection && r.connection !== connection) continue;
      Object.assign(r, { status: 'cancelled', completedAt: Date.now() });
      this.plans.delete(r.proposalId);
    }
  }
  async approve(grant, id, authorize) {
    return this.locked(async () => {
      const record = this.find(grant, id);
      const plan = this.plans.get(id);
      if (record.status !== 'pending' || !plan) fail('PROPOSAL_FINAL');
      authorize();
      const active = { ...record, status: 'applying' };
      await this.save(this.records.map((r) => (r === record ? active : r)));
      Object.assign(record, active);
      this.changed();
      try {
        const result = await this.ctx.approval(() => applyPlan(this.ctx, grant, record, plan, authorize));
        Object.assign(record, result);
      } catch (e) {
        const fault = safeError(e);
        Object.assign(record, {
          status: fault.code === 'EXPIRED' ? 'expired' : fault.code === 'INTERNAL_ERROR' ? 'uncertain' : 'failed',
          reason: fault.code,
        });
      }
      record.completedAt = Date.now();
      this.plans.delete(id);
      try {
        await this.save();
      } catch {
        // The durable entry remains "applying", which restores as uncertain.
        record.status = 'uncertain';
        record.reason = 'SAVE_FAILED';
      }
      return receipt(record);
    });
  }
}
