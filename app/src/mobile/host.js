import { asItem, builtinAgents } from '../agent-status.js';
import { link } from './link.js';
import { conversationTag, validHostKey } from './wire.js';

const ready = new Set(['idle', 'done', 'interrupted', 'error']);
const same = (a, b) => a && b && a.sid === b.sid && a.startedAt === b.startedAt && a.agent === b.agent && a.cwd === (b.cwd || b.ws);

// The device names only an opaque card ID. Resolve scope, path, launch identity,
// agent, approval and conversation revision again on every request on the Mac.
export function sharedCards(context, device) {
  const { state } = context;
  if (!state.workspaces.some(w => w.path === device.scope)) return [];
  return state.cards.filter(c => c.ws === device.scope && (c.cwd || c.ws) === device.scope &&
    !c.stationRun && !c.archivedAt && !c.planned && !c.kind &&
    builtinAgents.includes(c.agent) && c.sid && c.startedAt);
}

export function host(context, config, changed, dial = link) {
  const { state, snaps, rt } = context;
  const invoke = (name, args) => context.invoke(name, args);
  const statusOf = card => context.statusOf(card);
  const connections = new Map(), busy = new Set(), sent = new Map();
  const tags = new WeakMap();
  function tag(card) {
    const old = tags.get(card);
    if (old?.sid === card.sid && old.agent === card.agent) return old.tag;
    const tag = conversationTag(card);
    tags.set(card, { sid: card.sid, agent: card.agent, tag });
    return tag;
  }
  let approvals = [], hasBroker = false, checking = false, warning = '';
  const cards = session => sharedCards(context, session.device);
  const find = (session, id) => cards(session).find(c => c.id === id);
  const attached = card => rt.view?.id === card.id || rt.view?.card?.id === card.id;
  const online = session => connections.get(session.device.room) === session && session.conn?.status === 'online';
  const post = (session, data) => { if (online(session)) session.conn.post(data); };
  const action = (session, card) => {
    const snap = snaps.get(card.id);
    if (!session.device.reply) return '此设备只有查看权限';
    if (attached(card)) return 'Mac 正在使用这个终端，请先返回画布';
    if (!snap?.exists || snap.dead) return '请在 Mac 上接回此会话';
    if (snap.warning || (snap.sid && snap.sid !== card.sid)) return '请先在 Mac 上核对会话';
    const status = statusOf(card);
    if (status === 'waiting') return '此请求需要在 Mac 上处理';
    if (card.agent === 'grok' && (status === 'error' || status === 'interrupted'))
      return '请先在 Mac 上核对 Grok 输入，完成一轮对话后可继续回复';
    if (!ready.has(status)) return '等待本轮回复完成';
    if (busy.has(card.id)) return '正在提交';
    return '';
  };
  const permission = (s, card) => s.device.approve && !attached(card)
    ? approvals.find(p => p.id === card.id) : undefined;

  function publish(session) {
    if (!online(session)) return;
    const scope = session.device.scope;
    const workspace = state.workspaces.find(w => w.path === scope)?.name || '项目未打开';
    const list = cards(session).map(card => {
      const snap = snaps.get(card.id);
      const request = permission(session, card);
      return { id: card.id, tag: tag(card), title: String(card.title || card.agent).slice(0, 120), agent: card.agent,
        status: request ? 'waiting' : statusOf(card), branch: String(card.branch || '').slice(0, 80),
        at: Math.max(snap?.activity || 0, snap?.eventAt || 0, card.startedAt),
        reason: action(session, card), approval: !!request };
    }).sort((a, b) => b.at - a.at);
    const view = JSON.stringify({ type: 'list', name: config.name, workspace,
      permissions: { reply: session.device.reply, approve: session.device.approve },
      cards: list.slice(0, 180), total: list.length });
    if (view !== session.lastList) {
      post(session, JSON.parse(view));
      session.lastList = view;
    }
  }

  function selected(s, selection) {
    const card = selection && find(s, selection.id);
    return online(s) && selection === s.selection && same(selection, card) ? card : null;
  }

  async function sync(s) {
    if (!online(s)) return;
    publish(s);
    const selection = s.selection;
    if (!selection || s.reading) return;
    const card = selected(s, selection);
    if (!card) {
      s.selection = null;
      post(s, { type: 'removed', id: selection.id });
      return;
    }
    const request = permission(s, card) || null;
    if (s.approval !== JSON.stringify(request)) {
      post(s, { type: 'approval', id: card.id, request });
      s.approval = JSON.stringify(request);
    }
    const snap = snaps.get(card.id);
    const fingerprint = [snap?.eventAt, snap?.activity, statusOf(card)].join('/');
    if (selection.fingerprint === fingerprint && selection.next > Date.now()) return;
    s.reading = true;
    try {
      const data = await invoke('pocket_history', { item: asItem(card), known: selection.revision || null });
      if (!selected(s, selection)) return;
      selection.fingerprint = fingerprint;
      selection.next = Date.now() + (statusOf(card) === 'working' ? 950 : 4500);
      if (data) {
        post(s, { type: 'history', id: card.id, ...data });
        selection.revision = data.revision;
        selection.problem = null;
      }
    } catch {
      if (!selected(s, selection)) return;
      selection.revision = null;
      selection.next = Date.now() + 3500;
      selection.fingerprint = fingerprint;
      if (!selection.problem) post(s, { type: 'unavailable', id: card.id });
      selection.problem = true;
    } finally {
      s.reading = false;
    }
  }

  async function dispatch(s, message) {
    if (!online(s) || !message || typeof message !== 'object') return;
    const { type, id, op } = message;
    if (type === 'select') {
      const card = find(s, id);
      s.selection = card && (!message.tag || message.tag === tag(card)) ? asItem(card) : null;
      s.approval = undefined;
      if (id && !s.selection) post(s, { type: 'removed', id });
      else await sync(s);
      return;
    }
    if (!validHostKey(op) || !['reply', 'decide'].includes(type)) return;
    const ack = result => post(s, { type: 'result', op, id, ...result });
    if (s.seen.has(op)) return ack({ error: '请求已处理，请核对会话', uncertain: true });
    s.seen.add(op);
    if (s.seen.size > 256) s.seen.delete(s.seen.values().next().value);
    const card = selected(s, s.selection);
    if (!card || card.id !== id) return ack({ error: '请重新打开当前会话' });
    if (busy.has(id)) return ack({ error: '另一台设备正在操作，请稍候' });
    let args, command;
    if (type === 'reply') {
      const reason = action(s, card);
      if (reason) return ack({ error: reason });
      if (!s.selection.revision || message.revision !== s.selection.revision ||
          sent.get(id) === message.revision || typeof message.text !== 'string' || !message.text.trim()) {
        return ack({ error: '对话已变化或尚未同步，请核对后再发送' });
      }
      args = { item: asItem(card), revision: message.revision, text: message.text };
      command = 'pocket_reply';
    } else {
      const request = permission(s, card);
      if (!request || request.token !== message.token || typeof message.allow !== 'boolean') {
        return ack({ error: '此请求已处理或已过期' });
      }
      args = { item: asItem(card), token: request.token, allow: message.allow };
      approvals = approvals.filter(p => p !== request);
      command = 'pocket_decide';
    }
    busy.add(id);
    try {
      await invoke(command, args);
      if (type === 'reply') sent.set(id, args.revision);
      ack({ ok: true });
    } catch (err) {
      if (err?.uncertain && type === 'reply') sent.set(id, args.revision);
      const text = String(err?.message ?? err);
      ack({ error: /\/|\\/.test(text) ? '请在 Mac 端核对原会话' : text.slice(0, 140), uncertain: !!err?.uncertain });
    } finally {
      busy.delete(id);
      if (s.selection) s.selection.next = 0;
      context.refresh().then(tick).catch(() => {});
    }
  }

  async function tick() {
    if (checking) return;
    checking = true;
    try {
      const active = [...connections.values()].filter(online);
      const allowed = new Map();
      for (const s of active) {
        if (!s.device.approve) continue;
        for (const card of cards(s)) if (card.agent === 'claude' && !attached(card)) allowed.set(card.id, asItem(card));
      }
      if (hasBroker || allowed.size) {
        try {
          approvals = await invoke('pocket_requests', { items: [...allowed.values()] });
          hasBroker = !!allowed.size;
          if (warning) { warning = ''; changed(); }
        } catch {
          approvals = [];
          warning = '移动审批不可用，请在 Mac 上处理';
          changed();
        }
      }
      await Promise.allSettled(active.map(sync));
    } finally { checking = false; }
  }

  function add(device) {
    if (connections.has(device.room)) return;
    const s = { device, seen: new Set(), selection: null };
    connections.set(device.room, s);
    s.conn = dial({ ...device, relay: config.relay, hostKey: config.hostKey, local: context.local,
      onState: status => {
        s.selection = null;
        s.lastList = '';
        if (status === 'online') publish(s);
        changed();
      },
      onMessage: message => dispatch(s, message).catch(() => s.conn.reconnect()),
    });
  }
  function remove(device) {
    const s = connections.get(device.room);
    if (!s) return;
    try { post(s, { type: 'revoked' }); } catch { /* offline */ }
    connections.delete(device.room);
    s.conn.stop();
    tick();
  }

  for (const device of config.devices) add(device);
  return { add, remove, tick, connections, get warning() { return warning; } };
}
