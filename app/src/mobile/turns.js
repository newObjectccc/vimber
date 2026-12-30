import { tr } from './i18n.js';
import { asItem } from '../agent-status.js';
import { blocked, sharedCards } from './cards.js';
import { access } from './settings.js';
import { canSteer } from './turn-actions.js';

const limit = 5, lifetime = 6 * 60 * 60 * 1000;
const stale = () => tr('The turn changed. Review the latest messages.');
const check = () => tr('Check the session on your Mac first');
const held = () => tr('Queue paused. Review before continuing.');
const unconfirmed = () => tr('Delivery not confirmed. Check the conversation before sending again.');

// The queue belongs to the paired device on the Mac, not the socket, selected
// project, panel or current conversation view. No prompts go into state.json.
export function workingTurns(ctx, { tag, same, busy, sent, post, selected, allowed, uploads, refresh }) {
  const queues = new Map(), stopped = new Map();
  const status = c => ctx.statusOf(c);
  const own = (s, c) => {
    const q = queues.get(c.id);
    return q?.owner === s && same(q.item, c) ? q : null;
  };
  const interrupted = c => {
    const proof = stopped.get(c.id);
    return proof && same(proof.item, c) && proof.at === c.interruptedAt;
  };
  // Only the owner of an explicitly paused queue can override it with a
  // regular reply. Failed, missing and uncertain receipts still block sends.
  const manualReply = (s, c) => !!own(s, c)?.manual && !waiting(c) && !locked(c);
  const locked = c => blocked(ctx, c) || '';
  const live = c => {
    const snap = ctx.snaps.get(c.id);
    return snap?.exists && !snap.dead && !snap.warning && (!snap.sid || snap.sid === c.sid);
  };
  const waiting = c => {
    const snap = ctx.snaps.get(c.id);
    return !allowed(c) || snap?.pendingQuestions || snap?.inputMode ||
      ['PermissionRequest', 'UiPrompt'].includes(snap?.event) || status(c) === 'waiting';
  };
  const ready = (q, c) => live(c) && !locked(c) && !waiting(c) &&
    (['done', 'idle'].includes(status(c)) || status(c) === 'interrupted' && q.resumed);
  function issue(s, c) {
    const snap = ctx.snaps.get(c.id);
    if (!access(s.device).reply || !c.sid || !live(c) || status(c) !== 'working') return check();
    if (waiting(c)) return tr('Handle this request on your Mac');
    if (queues.has(c.id) && !own(s, c)) return tr('Another device has a queue for this session');
    if (interrupted(c) && snap.eventAt <= c.interruptedAt) return tr('Waiting for the session to sync');
    return '';
  }
  function describe(s, c) {
    const q = own(s, c);
    return { ...(q && { queued: q.jobs.length, queuePaused: !!q.reason, manualReply: manualReply(s, c) }),
      ...(status(c) === 'working' && access(s.device).reply && {
        turnIssue: issue(s, c), turnLock: locked(c), steer: canSteer(c.agent),
      }) };
  }
  function publish(s, c) {
    const q = own(s, c), sel = s.selection;
    if (!sel || !same(sel, c) || sel.id !== c.id) return;
    const data = q ? { items: q.jobs.map(j => ({ key: j.key, text: j.text, files: j.files, failed: !!j.failed })),
      reason: q.reason || '', sending: q.sending, checking: !!q.receipt, locked: !!locked(c) } : null;
    const next = JSON.stringify(data);
    if (sel.queue !== next && (sel.queue !== undefined || data)) post(s, { type: 'queue', id: c.id, tag: tag(c), queue: data });
    sel.queue = next;
  }
  function drop(q) {
    if (queues.get(q.item.id) !== q) return;
    queues.delete(q.item.id);
    for (const job of q.jobs) uploads.discard(job.upload);
  }
  function revoke(s, next) {
    for (const q of queues.values()) if (q.owner === s && (!next || !access(next).reply ||
        next.projectRoot !== s.grant.projectRoot || !access(next).upload && q.jobs.some(j => j.files))) drop(q);
  }
  function resolve(q) {
    if (queues.get(q.item.id) !== q || !access(q.owner.grant).reply) return null;
    const device = { ...q.owner.grant, scope: q.scope };
    const c = sharedCards(ctx, device).find(c => c.id === q.item.id);
    return same(q.item, c) && tag(c) === q.tag && (device.upload || !q.jobs.some(j => j.files)) ? c : null;
  }

  function valid(s, c, m) {
    return !!s.selection?.nativeTurn && !!m.turn && m.turn === s.selection?.turn && s.selection.revision && m.tag === tag(c) &&
      m.project === s.project && !issue(s, c) && (m.type !== 'steer' || canSteer(c.agent)) &&
      (m.type === 'queue' || access(s.device).interrupt && !locked(c));
  }
  function receipt(q, m) {
    q.resumed = false;
    q.receipt = { text: m.text, files: !!m.upload, at: Date.now(), steering: m.type === 'steer' };
    q.reason = '';
    q.next = 0;
  }
  async function run(s, c, m) {
    const { type, id, text } = m;
    const turn = s.selection?.nativeTurn;
    const selection = s.selection, q = own(s, c);
    if (m.tag !== tag(c) || !m.project || m.project !== s.project || !access(s.device).reply) throw Error(check());
    if (type === 'unqueue') {
      const i = q?.jobs.findIndex(j => j.key === m.key) ?? -1;
      if (i < 0 || q.sending === m.key) throw Error(stale());
      const [removed] = q.jobs.splice(i, 1);
      uploads.discard(removed.upload);
      if (!q.jobs.length) drop(q);
      return m.recover === true ? { recovered: removed.text } : undefined;
    }
    if (type === 'resumeQueue') {
      if (!q?.reason || q.receipt || !turn || m.turn !== selection.turn || m.key !== q.jobs[0].key ||
          m.revision !== selection.revision || q.jobs.some(j => j.failed) || !live(c) || waiting(c) ||
          !['done', 'idle', 'interrupted', 'working'].includes(status(c))) throw Error(stale());
      q.turn = turn;
      q.manual = false;
      q.resumed = status(c) === 'interrupted';
      q.reason = '';
      q.next = 0;
      return;
    }
    if (!valid(s, c, m)) throw Error(stale());
    if (type === 'steer' && sent.get(id) === selection.revision) throw Error(stale());
    if (typeof text !== 'string' || (type === 'pause' ? text || m.upload : !text.trim() && !m.upload)) throw Error(check());
    if (type === 'queue' && q?.reason) throw Error(held());
    if (type === 'queue' && (q?.jobs.length >= limit || !q && queues.size >= 32)) throw Error(tr('Queue full. Remove a message or wait for a reply.'));
    if (q && (q.receipt || !q.manual && q.turn !== turn) && type !== 'pause') throw Error(stale());
    const item = asItem(c), files = m.upload ? s.upload?.count : 0;
    let upload = uploads.take(s, m);
    try {
      const revision = await ctx.invoke('pocket_turn', { item, turn, intent: type, text, upload });
      const current = () => selected(s, selection) === c && same(item, c) && m.project === s.project &&
        access(s.device).reply && (!upload || access(s.device).upload) && (!q || own(s, c) === q);
      if (type === 'queue') {
        if (!current() || !valid(s, c, m) || !sharedCards(ctx, s.device).includes(c)) throw Error(stale());
        const queue = q || { owner: s, scope: s.device.scope, item, tag: m.tag, turn, jobs: [] };
        queue.jobs.push({ key: m.op, text, files, upload, at: Date.now() });
        queues.set(id, queue);
        upload = null;
        return;
      }

      // Steer sends exactly once in the live editor. A definite "not
      // supported" requires a new, separately confirmed now operation.
      if (type === 'steer') {
        if (revision === null) return { ok: false, needsStop: true,
          error: tr('Can’t add this message to the running task. Queue it or confirm stopping first.') };
        if (!revision) throw Error(stale());
        sent.set(id, revision);
        if (q && !q.reason) receipt(q, m);
        return;
      }
      const continueQueue = q && !q.reason;
      if (q) {
        q.receipt = null;
        q.reason ||= held();
      }
      if (!revision || !same(item, c)) throw Error(stale());
      c.interruptedAt = Date.now();
      stopped.set(id, { item, at: c.interruptedAt });
      if (type === 'pause') {
        if (q && continueQueue) q.manual = true;
        return;
      }
      // A revoked grant, new selection, Mac attachment or a new question
      // during cancellation must never turn into an unreviewed submission.
      if (!current() || !access(s.device).interrupt || !sharedCards(ctx, s.device).includes(c) ||
          !live(c) || locked(c) || waiting(c))
        throw Error(tr('Stopped. Check the session before sending.'));
      try {
        await ctx.invoke('pocket_reply', { item, revision, text, upload });
        sent.set(id, revision);
        if (continueQueue) receipt(q, m);
      } catch (e) {
        if (e?.uncertain) sent.set(id, revision);
        throw e;
      }
    } catch (e) {
      if (q && type !== 'queue' && e?.uncertain) { q.reason = unconfirmed(); q.manual = false; q.receipt = null; }
      throw e;
    } finally { uploads.discard(upload); }
  }

  // Never submit twice from one idle snapshot. A successor may only follow
  // the expected user record, and only after the new turn has settled.
  async function drain(q, c) {
    const { item } = q, id = c.id;
    let submitted = false;
    busy.add(id);
    try {
      const data = await ctx.invoke('pocket_history', { item, known: null, download: false });
      if (resolve(q) !== c || !data?.turn || !data.revision) { q.reason = check(); return; }
      if (q.receipt) {
        if (data.turn === q.turn) {
          // Pi may consume the steering message only at the next model step.
          if (q.receipt.steering && status(c) === 'working') { q.receipt.at = Date.now(); return; }
          if (Date.now() - q.receipt.at > 30000) { q.reason = unconfirmed(); q.receipt = null; }
          return;
        }
        const user = data.messages.findLast(m => m.user);
        if (!user || user.text.trim() !== q.receipt.text || !!user.attachments?.length !== q.receipt.files)
          q.reason = stale();
        q.turn = data.turn;
        q.receipt = null;
        return;
      }
      if (q.turn !== data.turn || sent.get(id) === data.revision) { q.reason = stale(); return; }
      if (!ready(q, c)) return;
      const job = q.jobs[0];
      q.sending = job.key;
      submitted = true;
      publish(q.owner, c);
      try {
        await ctx.invoke('pocket_reply', { item, revision: data.revision, text: job.text, upload: job.upload });
        sent.set(id, data.revision);
        q.jobs.shift();
        if (!q.jobs.length) drop(q);
        else receipt(q, job);
      } catch (err) {
        if (err?.uncertain) sent.set(id, data.revision);
        job.failed = true;
        q.reason = err?.uncertain ? unconfirmed() : tr('Not sent. Check the terminal and recover your draft.');
      } finally {
        q.sending = null;
        uploads.discard(job.upload);
        job.upload = null;
      }
    } catch { q.reason = check(); }
    finally {
      busy.delete(id);
      q.next = Date.now() + 900;
      if (q.owner.selection?.id === id) q.owner.selection.next = 0;
      if (submitted) refresh();
    }
  }

  function pump() {
    for (const [id, proof] of stopped) if (Date.now() - proof.at > lifetime) stopped.delete(id);
    for (const q of queues.values()) {
      const c = resolve(q);
      if (!c) { drop(q); continue; }
      if (busy.has(c.id)) continue;
      for (const j of q.jobs) if (!j.failed && Date.now() - j.at >= lifetime) {
        uploads.discard(j.upload);
        j.upload = null;
        j.failed = true;
        q.manual = false;
        q.reason = tr('Queue expired. Recover your draft to send it again.');
      }
      if (q.reason || q.next > Date.now()) continue;
      if (!live(c) || ['error', 'blocked', 'exited', 'saved'].includes(status(c))) {
        q.reason = held();
        q.receipt = null;
        continue;
      }
      if (!q.receipt) {
        if (status(c) === 'interrupted' && !q.resumed) { q.reason = held(); continue; }
        if (!ready(q, c)) continue;
      }
      void drain(q, c);
    }
  }

  return { describe, publish, valid, run, pump, revoke, interrupted, manualReply, has: c => queues.has(c.id) };
}
