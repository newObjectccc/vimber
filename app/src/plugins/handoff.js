import { tr } from '../i18n.js';
import { choices, plan, sameVersion, inbox } from './inbox.js';

// Preview against an exact, already running session. A missing identity,
// pending draft or interactive prompt always falls back to a saved draft.
function available(h,p) {
  const card = h.host.byId(p.card);
  if (!card || !p.sid || card.sid !== p.sid || card.ws !== p.workspace || (card.cwd || null) !== p.expectedCwd ||
      card.agent !== p.agent || !card.startedAt || card.planned || card.kind || card.deliveryPending ||
      card.draft || !['idle','done'].includes(h.status(card)) || h.session(card).blocked || h.host.inputBusy(card)) return;
  return card;
}

export function validProposal(h, proposal) {
  if (!proposal || h.panel !== 'handoff' || h.demo || proposal.form !== h.form || h.form.adjusting) return false;
  const p = proposal.plan;
  if (!p || p.plugin !== h.spec.id || p.items[0].id !== h.selected) return false;
  const rows = inbox(h.data,h.spec).pending;
  if (p.items.some(ref => !rows.some(row => sameVersion(row.item,ref)))) return false;
  if (!h.state.workspaces.some(w => w.path === p.workspace)) return false;
  if (p.card && !choices(h.state,h.data,p.workspace).some(c => c.id === p.card)) return false;
  return JSON.stringify(plan(h.spec,h.form,h.state,h.data)) === JSON.stringify(p);
}

export async function previewProposal(h) {
  const f = h.form;
  h.proposal = null;
  if (h.demo || f.adjusting || h.panel !== 'handoff' || !f.workspace) return;
  if (f.target === 'new' && !f.agent) return;
  const proposal = { form:f };
  try {
    const p = plan(h.spec,f,h.state,h.data);
    proposal.plan = structuredClone(p);
    const { prompt, manual } = await h.rpc('preview',{plan:p});
    proposal.prompt = prompt;
    if (!p.card && p.agent === 'codex' && !p.auto && !f.manualOnly) {
      // This read-only probe avoids offering an impossible action for a
      // plain folder. Check the Git baseline again when asking for consent.
      try {
        const base = await h.rpc('preflight',{workspace:p.workspace,id:p.id,isolated:true});
        proposal.quick = !!(base?.worktree && base.targetBranch && base.base);
      } catch { proposal.quick = false; }
    } else if (manual) proposal.reason = tr('This text resembles a terminal confirmation prompt. Send it manually in the session.');
    else if (p.card && validProposal(h,proposal)) {
      const card = await h.host.refreshSessions() && available(h,p);
      if (card) {
        const target = { id:card.id, agent:p.agent, sid:p.sid, cwd:p.expectedCwd || p.workspace, text:prompt, fresh:false };
        try {
          const token = await h.host.invoke('review_delivery',{target});
          if (token) proposal.delivery = { target, token };
        } catch (error) { proposal.reason = String(error); }
      }
    }
  } catch (error) { proposal.error = String(error); }
  if (h.form !== f || h.panel !== 'handoff' || h.demo) return;
  h.proposal = proposal;
  h.paint();
}

// This is only reached by the explicitly labelled send button. Bind the
// workflow first so even an interrupted submit can be recovered on canvas.
export async function sendProposal(h,proposal,run) {
  const { plan:p, delivery } = proposal;
  if (!delivery || run.phase !== 'draft' || run.id !== p.id || !run.attached ||
      run.card !== p.card || run.sid !== p.sid || run.agent !== p.agent || run.workspace !== p.workspace ||
      (run.worktree || null) !== p.expectedCwd || !await h.host.refreshSessions()) throw new Error(tr('Session changed. Draft kept. Check it manually.'));
  const card = available(h,p);
  if (!card || h.bindings.get(card.id)?.run.id !== run.id ||
      await h.rpc('prompt',{id:run.id,review:false}) !== delivery.target.text) {
    throw new Error(tr('Target or content changed. Draft kept. Nothing sent.'));
  }
  if (available(h,p) !== card) throw new Error(tr('Session status changed. Nothing sent.'));
  card.deliveryPending = true;
  try { await h.host.flush(); }
  catch (error) { delete card.deliveryPending; throw error; }
  // A transport error or failed workflow receipt is ambiguous. Keep the
  // durable pending flag until the user inspects the terminal. Never retry.
  try {
    const receipt = await h.host.invoke('deliver_draft',delivery);
    if (receipt?.launched !== false || receipt.sid !== p.sid) throw new Error(tr('Incomplete receipt. Check the original session.'));
  } catch (error) {
    if (error?.uncertain === false) {
      delete card.deliveryPending;
      await h.host.flush();
    }
    throw new Error(error?.message || String(error));
  }
  card.prompted = true;
  await h.rpc('action',{action:{id:run.id, seq:run.seq, kind:'sent'}});
  delete card.deliveryPending;
  await h.host.flush();
}
