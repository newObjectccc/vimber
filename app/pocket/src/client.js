import { link } from '../../src/mobile/link.js';
import { endpoint, mobileRequest, newId, readInvitation, validHostKey } from '../../src/mobile/wire.js';

export const blank = () => ({
  stage: 'start', network: 'closed', name: '', workspace: '', cards: [], total: 0,
  id: null, messages: [], revision: null, request: null, partial: false,
  pending: null, problem: '', notice: null, drafts: {}, issues: {}, previews: {}, outgoing: {},
  permissions: {}, error: '', demo: false,
});
const latestUser = messages => {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].user) return messages[i].text.trim();
};
const uncertain = '未收到 Mac 回执，可能已经提交。请核对最新对话，避免重复操作。';
export function createClient({ vault, local = false, socket, deviceName, update }) {
  const submittedAt = new Map();
  let state = blank(), paired, conn, expiry, timeout, generation = 0;
  const change = delta => {
    state = { ...state, ...delta };
    update?.(state);
  };
  const replace = delta => change({ ...blank(), ...delta });
  function close() {
    ++generation;
    clearTimeout(expiry);
    clearTimeout(timeout);
    conn?.stop();
    conn = undefined;
  }

  async function remove(revoked = false) {
    close();
    paired = null;
    submittedAt.clear();
    replace({ stage: 'loading' });
    try {
      await vault.save(null);
      replace({ error: revoked ? 'Mac 已撤销访问，请重新扫码配对。' : '' });
    } catch {
      replace({ stage: 'locked', error: '未能移除配对信息。请解锁此设备后重试。' });
    }
  }

  function finish(msg) {
    const p = state.pending;
    if (!p || msg.op !== p.op || msg.id !== p.id) return;
    clearTimeout(timeout);
    const issues = { ...state.issues }, outgoing = { ...state.outgoing }, drafts = { ...state.drafts };
    if (msg.ok) {
      delete issues[p.id];
      if (p.type === 'reply') {
        if (drafts[p.id]?.trim() === p.text) delete drafts[p.id];
        if (state.id === p.id && (state.revision === p.revision || latestUser(state.messages) !== p.text)) {
          submittedAt.set(p.id, p.revision);
          outgoing[p.id] = p.text;
        }
      }
    } else {
      issues[p.id] = { message: msg.error || uncertain, uncertain: !!msg.uncertain };
    }
    change({ pending: null, issues, drafts, outgoing, ...(p.type === 'decide' && state.id === p.id && state.request?.token === p.token ? { request: null } : {}) });
    if (msg.ok && p.type === 'decide') change({ notice: { id: p.id, text: p.allow ? '已提交本次允许' : '已提交拒绝' } });
  }
  const lost = () => {
    if (state.pending) finish({ ...state.pending, error: uncertain, uncertain: true });
  };

  function subscribe(id) {
    try { conn.post({ type: 'select', id, tag: state.cards.find(c => c.id === id)?.tag }); }
    catch { conn.reconnect(); }
  }

  function select(id) {
    if (id && !state.cards.some(c => c.id === id)) return;
    change({ id, messages: [], partial: false, problem: '', revision: null, request: null, notice: null });
    if (state.network === 'online') subscribe(id);
  }

  function message(msg) {
    if (msg?.type === 'revoked') return void remove(true);
    if (msg?.type === 'result') return finish(msg);
    if (msg?.type === 'list') {
      const { cards, name, workspace, total, permissions } = msg;
      const old = new Map(state.cards.map(c => [c.id, c]));
      const live = new Set(cards.filter(c => old.get(c.id)?.tag === c.tag).map(c => c.id));
      // A Mac may archive, replace, or unshare a conversation while offline.
      // Never reuse a stale preview, draft or pending action in a replacement.
      const retained = values => Object.fromEntries(Object.entries(values).filter(([id]) => live.has(id)));
      const cleared = {};
      for (const key of ['previews', 'drafts', 'issues', 'outgoing']) cleared[key] = retained(state[key]);
      for (const id of submittedAt.keys()) if (!live.has(id)) submittedAt.delete(id);
      if (state.pending && !live.has(state.pending.id)) {
        clearTimeout(timeout);
        cleared.pending = null;
      }
      const changed = cards.find(c => c.id !== state.id && live.has(c.id) && old.get(c.id)?.status !== c.status &&
        (c.status === 'waiting' || (old.get(c.id)?.status === 'working' && ['done', 'error'].includes(c.status))));
      const notice = changed ? { id: changed.id, text: changed.title + (changed.status === 'waiting' ? ' 等待处理' :
        changed.status === 'done' ? ' 已完成回复' : ' 请求失败') } : live.has(state.notice?.id) ? state.notice : null;
      change({ cards, name, workspace, total, permissions, notice, ...cleared });
      if (state.id && !live.has(state.id)) select(null);
      return;
    }
    if (!msg || !state.id || msg.id !== state.id) return;
    if (msg.type === 'history') {
      const { messages, revision, partial } = msg;
      const previews = { ...state.previews }, outgoing = { ...state.outgoing };
      if (messages.length) previews[state.id] = messages.at(-1).text.replace(/\s+/g, ' ').slice(0, 90);
      if (outgoing[msg.id] && submittedAt.get(msg.id) !== revision && latestUser(messages) === outgoing[msg.id]) {
        delete outgoing[msg.id];
        submittedAt.delete(msg.id);
      }
      change({ messages, revision, partial, problem: '', previews, outgoing });
    } else if (msg.type === 'approval') change({ request: msg.request });
    else if (msg.type === 'unavailable') change({ problem: '暂时无法读取原会话，请在 Mac 上接回后重试。', revision: null });
    else if (msg.type === 'removed') select(null);
  }

  function connect(device) {
    close();
    const gen = generation;
    paired = device;
    change({ stage: 'sessions', network: 'connecting', request: null, revision: null, error: '', code: '' });
    conn = link({ ...device, local, socket,
      onState(status) {
        if (gen !== generation) return;
        if (status === 'online') {
          change({ network: status, error: '' });
          if (state.id) subscribe(state.id);
        } else {
          lost();
          change({ network: status, request: null, revision: null });
        }
      },
      onMessage: msg => { if (gen === generation) message(msg); },
      onError: () => { if (gen === generation) change({ error: '连接验证失败，请在 Mac 上检查设备授权。' }); },
    });
  }

  function cancel(error = '') {
    close();
    replace({ error });
  }
  async function start() {
    close();
    replace({ stage: 'loading' });
    const gen = generation;
    try {
      const raw = await vault.load();
      if (gen !== generation) return;
      if (!raw) return replace({});
      const info = JSON.parse(raw);
      if (!validHostKey(info.room) || !validHostKey(info.secret) || endpoint(info.relay, local) !== info.relay) throw Error();
      connect({ room: info.room, relay: info.relay, secret: info.secret });
    } catch {
      if (gen === generation) replace({ stage: 'locked', error: '无法读取配对信息，请先解锁设备。' });
    }
  }
  function pair(text) {
    if (paired || state.stage === 'saving') return;
    close();
    const gen = generation;
    try {
      const offer = readInvitation(text.trim(), local);
      const match = mobileRequest(offer, deviceName);
      replace({ stage: 'pairing', code: match.code, until: offer.until, relayName: new URL(offer.relay).host, network: 'connecting' });
      expiry = setTimeout(() => cancel('配对码已过期，请在 Mac 上重新生成。'), Math.max(1, offer.until - Date.now()));
      conn = link({ room: offer.room, relay: offer.relay, local, socket,
        onState(status) {
          if (gen !== generation) return;
          change({ network: status });
          if (status === 'online') conn.post(match.request());
        },
        async onMessage(packet) {
          if (gen !== generation || state.stage !== 'pairing') return;
          let result;
          try { result = match.receive(packet); }
          catch (err) { return cancel(err.message); }
          close();
          change({ stage: 'saving' });
          try {
            await vault.save(JSON.stringify(result));
            connect(result);
          } catch { cancel('无法保存配对，请在 Mac 上撤销此设备后重新扫码。'); }
        },
        onError: () => { if (gen === generation) cancel('配对校验失败，请重新扫码。'); },
      });
    } catch (err) { cancel(err.message); }
  }

  function submit(body) {
    const { id, pending, revision, network, issues, request } = state;
    const card = state.cards.find(c => c.id === id);
    if (!card || pending || network !== 'online' || issues[id]?.uncertain) return false;
    if (body.type === 'reply' && (!state.permissions.reply || !revision || !body.text?.trim() || card.reason || request || state.outgoing[id])) return false;
    if (body.type === 'decide' && (!state.permissions.approve || !request || body.token !== request.token || typeof body.allow !== 'boolean')) return false;
    const packet = { id, op: newId(), revision, ...body };
    change({ pending: packet, issues: { ...issues, [id]: null } });
    try { conn.post(packet); }
    catch { lost(); return false; }
    timeout = setTimeout(lost, 18000);
    return true;
  }

  return {
    get state() { return state; }, start, close, pair, cancel, remove, select,
    draft(text) { if (state.id) change({ drafts: { ...state.drafts, [state.id]: text } }); },
    send() { return submit({ type: 'reply', text: state.drafts[state.id]?.trim() }); },
    decide(token, allow) { return submit({ type: 'decide', token, allow }); },
    refresh() { if (state.network === 'online' && state.id) select(state.id); else conn?.reconnect(); },
    retry() { conn?.reconnect(); },
    acknowledge() { submittedAt.delete(state.id); change({ issues: { ...state.issues, [state.id]: null }, outgoing: { ...state.outgoing, [state.id]: null } }); },
    dismiss() { change({ notice: null, error: '' }); },
  };
}
