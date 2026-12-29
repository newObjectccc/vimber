import { tr } from '../i18n.js';
// This module is called only by desktop approval. No RPC can invoke it.
import { toLayout } from '../consensus.js';
import { checkRevision, fail, getDocument, getWorkspace, requireAgent, safeError } from './guards.js';
import { readDocument } from './queries.js';
import { recheckDelivery } from './plan.js';

function setPreview(ctx, meta) {
  ctx.files.set(meta.id, meta);
  const note = ctx.state.cards.find((c) => c.id === meta.id);
  if (note && !meta.error) note.title = meta.title || tr('Untitled shared context');
}

function patch(card, fields) {
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) delete card[key];
    else card[key] = value;
  }
  return card;
}

async function saveLayout(ctx, plan) {
  const { state, edits } = ctx;
  const changes = new Map(plan.changes.map((c) => [c.id, c.patch]));
  const cards = state.cards.map((c) => (changes.has(c.id) ? patch({ ...c }, changes.get(c.id)) : c));
  const groups = plan.groups
    ? [...state.groups.filter((g) => g.ws !== plan.workspace), ...plan.groups]
    : state.groups;
  const next = { ...state, cards: cards.concat(plan.added), groups };
  const previews = await ctx
    .invoke('mcp_commit', { state: toLayout(next), documents: plan.documents })
    .catch((e) => {
      throw safeError(e, 'SAVE_FAILED');
    });
  // A successful native commit precedes publication to the live object graph.
  // Keep original card references held by undo, plugins and session polling.
  ctx.focusWorkspace(plan.workspace);
  const before = edits.begin(state);
  for (const c of state.cards) if (changes.has(c.id)) patch(c, changes.get(c.id));
  state.groups = groups;
  state.cards.push(...plan.added);
  for (const meta of previews) setPreview(ctx, meta);
  if (plan.added.length) state.cur = plan.added[0].id;
  edits.commit(state, 'MCP · ' + plan.effects[0], before, {
    linked:
      plan.documents.length > 0 ||
      plan.changes.some((c) => 'consensus' in c.patch) ||
      plan.added.some((c) => c.consensus?.length),
  });
  ctx.position();
}

const outcome = (plan) => ({
  sessionIds: plan.added.filter((c) => !c.kind).map((c) => c.id),
  consensusIds: plan.added.filter((c) => c.kind === 'markdown').map((c) => c.id),
  ...(plan.aliases && Object.keys(plan.aliases).length && { aliases: plan.aliases }),
});

async function deliver(ctx, plan, result) {
  const { target, token, created } = plan.send;
  const c = ctx.state.cards.find((x) => x.id === target.id);
  const noSend = (reason) => ({ ...result, status: created ? 'staged' : 'failed', delivery: 'not_sent', reason });
  if (!c) return noSend('SESSION_CHANGED');
  c.deliveryPending = true;
  if (!(await ctx.persist())) {
    delete c.deliveryPending;
    return noSend('SAVE_FAILED');
  }
  let status;
  try {
    const sent = await ctx.invoke('deliver_draft', { target, token });
    if (sent.launched) {
      delete c.planned;
      Object.assign(c, { startedAt: sent.startedAt || Date.now(), sid: sent.sid, answeredAt: 0, interruptedAt: 0 });
    }
    c.prompted = true;
    if (created && c.draft === target.text) c.draft = '';
    delete c.deliveryPending;
    ctx.edits.submitted(c.id);
    status = { ...result, status: 'applied', delivery: sent.launched ? 'launched' : 'submitted' };
  } catch (e) {
    if (e?.uncertain === false) {
      delete c.deliveryPending;
      status = noSend('DELIVERY_REFUSED');
    } else {
      ctx.edits.submitted(c.id);
      status = { ...result, status: 'uncertain', delivery: 'check_terminal', reason: 'DELIVERY_UNCERTAIN' };
    }
  }
  if (!(await ctx.persist()))
    return { ...result, status: 'uncertain', delivery: 'check_terminal', reason: 'DELIVERY_UNCERTAIN' };
  return status;
}

export async function applyPlan(ctx, grant, record, plan, authorized) {
  const check = () => {
    authorized();
    const w = getWorkspace(ctx, grant, record.workspaceId);
    if (w.path !== plan.workspace) fail('ACCESS_DENIED');
    checkRevision(ctx, w, plan.revision);
    if (record.expiresAt <= Date.now()) fail('EXPIRED');
    return w;
  };
  const w = check();
  if (plan.replace) {
    const id = plan.replace.note.id;
    getDocument(ctx, grant, w, id);
    if (ctx.files.get(id)?.editing) fail('EDITOR_OPEN');
    const meta = await ctx.invoke('mcp_replace', plan.replace).catch((e) => {
      throw safeError(e, 'DOCUMENT_WRITE_FAILED');
    });
    setPreview(ctx, meta);
    return { status: 'applied', consensusIds: [id] };
  }
  for (const snap of plan.noteSnapshots) {
    const saved = await readDocument(ctx, grant, w, snap.id);
    if (saved.revision !== snap.revision) fail('DOCUMENT_CHANGED');
  }
  for (const card of plan.added) if (!card.kind) requireAgent(ctx, card.agent);
  if (plan.send) await recheckDelivery(ctx, plan);
  check();
  if (plan.fork) {
    const { item, choice, title, position, draft } = plan.fork;
    requireAgent(ctx, choice.targets[0].agent);
    const result = await ctx.invoke('create_forks', { item, choice }).catch(() => fail('FORK_FAILED'));
    const child = result.cards[0];
    if (!child) fail('FORK_FAILED');
    plan.added = [
      {
        ...child,
        ...position,
        title,
        named: true,
        ws: w.path,
        startedAt: 0,
        sid: null,
        planned: true,
        preview: [],
        draft,
      },
    ];
  }
  if (plan.added.length || plan.changes.length) {
    try {
      check();
      await saveLayout(ctx, plan);
    } catch (e) {
      if (plan.fork && !ctx.state.cards.some((c) => c.id === plan.added[0].id))
        await ctx.invoke('forget_fork', { id: plan.added[0].id }).catch(() => {});
      throw e;
    }
  }
  const result = outcome(plan);
  if (plan.send) {
    if (!plan.send.created) result.sessionIds = [plan.send.target.id];
    return deliver(ctx, plan, result);
  }
  return { ...result, status: 'applied', ...(plan.added.some((c) => !c.kind) && { delivery: 'draft_only' }) };
}
