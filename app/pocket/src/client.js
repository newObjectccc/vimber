import { link } from '../../src/mobile/link.js';
import { endpoint, mobileRequest, newId, readInvitation, validHostKey } from '../../src/mobile/wire.js';
import { NEW, filesIssue, uploadLimits, supportedLimits } from '../../src/mobile/attachments.js';
import { sender } from './transfer.js';
import { downloader } from './download.js';
import { mobileTitle } from '../../src/mobile/title.js';
import { downloadHint, draftIssue } from './view.js';

export const blank = () => ({
  stage: 'start', network: 'closed', name: '', workspace: '', cards: [], total: 0,
  project: null, projects: [], projectRoot: '', switching: false,
  id: null, messages: [], revision: null, request: null, partial: false, stream: '',
  pending: null, problem: '', notice: null, drafts: {}, issues: {}, previews: {}, outgoing: {},
  permissions: {}, error: '', demo: false, agents: [], newAgent: null, features: 1,
  attachments: {}, uploadLimits, transfer: null, download: null, deleteReview: null, archivedTotal: 0,
});
const sentText = (text, files) => text || (files?.length ? '已发送 ' + files.length + ' 个附件' : '');
const latestUser = messages => {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].user)
    return sentText(messages[i].text.trim(), messages[i].attachments);
};
const uncertain = '未收到 Mac 回执，可能已经提交。请核对最新对话，避免重复操作。';
export function createClient({ vault, local = false, socket, deviceName, update, apkStorage }) {
  const parked = new Map();
  let submittedAt = new Map(), projectRequest;
  let state = blank(), paired, conn, expiry, timeout, generation = 0;
  const change = delta => {
    state = { ...state, ...delta };
    update?.(state);
  };
  const replace = delta => change({ ...blank(), ...delta });
  const apk = downloader(apkStorage, msg => conn.post({ ...msg, project: state.project }), download => change({ download }));
  const arm = (ms = 18000) => { clearTimeout(timeout); timeout = setTimeout(lost, ms); };
  const upload = sender(
    msg => conn.post({ ...msg, project: state.project }),
    transfer => { change({ transfer }); arm(35000); },
    packet => {
      if (state.pending !== packet) return;
      const card = state.cards.find(c => c.id === packet.id);
      if (!state.permissions.upload || state.id !== packet.id ||
          (packet.type === 'reply' && (state.revision !== packet.revision || card?.tag !== packet.tag || card.reason))) {
        failUpload('对话已变化，附件未发送，请核对后重试');
        return;
      }
      change({ transfer: null });
      try { conn.post(packet); arm(); } catch { lost(); }
    },
    error => failUpload(error),
    (size, current, total) => conn.waitForChunk(size, current, total),
  );
  function failUpload(error) {
    if (!state.transfer) return;
    upload.cancel();
    finish({ ...state.pending, error });
  }
  function close() {
    endProject({ error: '连接已关闭' });
    apk.cancel();
    upload.cancel();
    ++generation;
    clearTimeout(expiry);
    clearTimeout(timeout);
    conn?.stop();
    conn = undefined;
  }

  async function remove(revoked = false) {
    close();
    paired = null;
    parked.clear();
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
    if (state.transfer) upload.cancel();
    const issues = { ...state.issues }, outgoing = { ...state.outgoing }, drafts = { ...state.drafts };
    const attachments = { ...state.attachments };
    const body = sentText(p.text, attachments[p.id]);
    if (msg.ok) {
      delete issues[p.id];
      if (p.type === 'reply' || p.type === 'create') {
        if (drafts[p.id]?.trim() === p.text) delete drafts[p.id];
        delete attachments[p.id];
      }
      if (p.type === 'reply') {
        if (state.id === p.id && (state.revision === p.revision || latestUser(state.messages) !== body)) {
          submittedAt.set(p.id, p.revision);
          outgoing[p.id] = body;
        }
      }
    } else {
      issues[p.id] = { message: msg.error || uncertain, uncertain: !!msg.uncertain };
    }
    change({ pending: null, transfer: null, issues, drafts, attachments, outgoing,
      deleteReview: msg.ok && p.type === 'prepareDelete' && state.id === p.id ? msg.review : null,
      ...(p.type === 'decide' && state.id === p.id && state.request?.token === p.token ? { request: null } : {}) });
    if (msg.ok && p.type === 'create') {
      if (state.id === NEW) select(msg.created);
      else change({ notice: { id: msg.created, text: '新会话已创建' } });
    }
    if (msg.ok && ['archive', 'restore', 'delete'].includes(p.type)) {
      if (state.id === p.id && p.type !== 'restore') select(null);
      const label = { archive: '已收起，可从「已收起」恢复', restore: '已恢复到画布', delete: '已删除卡片，CLI 历史已保留' };
      change({ notice: { text: msg.warning || label[p.type] } });
    }
    if (msg.ok && p.type === 'decide') change({ notice: { id: p.id, text: p.allow ? '已提交本次允许' : '已提交拒绝' } });
  }
  const lost = () => {
    endProject({ error: '连接中断，重连后请核对当前项目' });
    if (state.transfer) return failUpload('附件传输中断，消息未发送。恢复连接后可重新发送。');
    if (state.pending) finish({ ...state.pending, error: uncertain, uncertain: true });
  };

  function endProject(msg) {
    if (!projectRequest) return;
    const { timer, resolve, reject } = projectRequest;
    clearTimeout(timer);
    projectRequest = null;
    if (state.switching) change({ switching: false });
    if (msg.ok) resolve(msg);
    else reject(Error(msg.error || '操作失败，请重试'));
  }

  async function projectAction(type, data) {
    if (state.network !== 'online') throw Error('请先连接 Mac');
    if (!state.projectRoot || !state.project) throw Error('请在 Mac 上允许添加项目');
    if (state.pending || state.switching) throw Error('请等待当前操作完成');
    if (type !== 'folders' && downloadHint(state)) throw Error(downloadHint(state));
    endProject({ error: '已取消读取文件夹' });
    const op = newId();
    if (type !== 'folders') change({ switching: true });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => endProject({ error: 'Mac 没有回应，请核对当前项目后重试' }), 18000);
      projectRequest = { op, timer, resolve, reject };
      try { conn.post({ ...data, type, project: state.project, op }); }
      catch { endProject({ error: '请检查连接后重试' }); }
    });
  }

  // Keep unsent work in memory by project, including the shared :new key.
  // On return, the usual tag checks below still reject rebound conversations.
  function changeScope(project, projects, permissions) {
    const allowed = new Set(projects.map(p => p.id));
    if (state.project !== project) {
      apk.cancel();
      if (state.transfer) failUpload('项目已变化，未发送附件');
      clearTimeout(timeout);
      const { cards, drafts, attachments, issues, outgoing, newAgent } = state;
      if (allowed.has(state.project)) parked.set(state.project, { cards, drafts, attachments, issues, outgoing, newAgent, submittedAt });
      const saved = parked.get(project);
      submittedAt = saved?.submittedAt || new Map();
      parked.delete(project);
      state = { ...state, id: null, messages: [], revision: null, problem: '', stream: '', request: null, notice: null,
        pending: null, transfer: null, download: null, partial: false, deleteReview: null, previews: {},
        cards: saved?.cards || [], newAgent: saved?.newAgent || null, issues: saved?.issues || {},
        drafts: saved?.drafts || {}, attachments: saved?.attachments || {}, outgoing: saved?.outgoing || {} };
    }
    for (const [id, view] of parked) {
      if (!allowed.has(id)) parked.delete(id);
      else {
        if (!permissions.upload) view.attachments = {};
        if (!permissions.manage) {
          delete view.drafts[NEW];
          delete view.attachments[NEW];
          view.newAgent = null;
        }
      }
    }
  }

  function subscribe(id) {
    // Codex and Droid can first appear without a CLI session ID. Subscribing
    // before binding races the first tagged list and can close the new thread.
    const card = state.cards.find(c => c.id === id);
    const ready = card && !card.binding;
    try { conn.post({ type: 'select', project: state.project, id: ready ? id : null, stream: true, tag: ready ? card.tag : undefined }); }
    catch { conn.reconnect(); }
  }

  function select(id) {
    if (id && id !== NEW && !state.cards.some(c => c.id === id)) return;
    apk.cancel();
    if (state.transfer && state.id !== id) failUpload('已取消传输，附件和草稿仍保留');
    change({ id, messages: [], partial: false, problem: '', revision: null, request: null, notice: null, download: null,
      stream: '', deleteReview: null });
    if (state.network === 'online') subscribe(id);
  }

  function message(msg) {
    if (msg?.type === 'revoked') return void remove(true);
    if (msg?.type === 'result' && projectRequest && projectRequest.op === msg.op) return endProject(msg);
    if ((msg?.type === 'apkChunk' || msg?.type === 'result') && apk.matches(msg)) return apk.receive(msg);
    if (msg?.type === 'result') return finish(msg);
    if (msg?.type === 'received') return upload.received(msg);
    if (msg?.type === 'list') {
      const { name, workspace, total, permissions, agents = [], features = 1, archivedTotal = 0 } = msg;
      const { project = null, projects = [], projectRoot = '' } = msg;
      changeScope(project, projects, permissions);
      const cards = [...msg.cards, ...(permissions.manage ? msg.archived || [] : [])]
        .map(c => ({ ...c, title: mobileTitle(c.title), originalTitle: c.title }));
      const old = new Map(state.cards.map(c => [c.id, c]));
      const binding = c => old.get(c.id)?.binding && !c.binding && old.get(c.id).agent === c.agent &&
        old.get(c.id).launch === c.launch;
      const live = new Set(cards.filter(c => old.get(c.id)?.tag === c.tag || binding(c)).map(c => c.id));
      if (permissions.manage) live.add(NEW);
      const bound = cards.find(c => c.id === state.id && binding(c));
      if (!live.has(state.id) || !permissions.download) apk.cancel();
      if (state.transfer && (!live.has(state.id) || !permissions.upload)) failUpload('权限或会话已变化，未发送附件');
      // A Mac may archive, replace, or unshare a conversation while offline.
      // Never reuse a stale preview, draft or pending action in a replacement.
      const retained = values => Object.fromEntries(Object.entries(values).filter(([id]) => live.has(id)));
      const cleared = { uploadLimits: supportedLimits(msg.uploadLimits) };
      for (const key of ['previews', 'drafts', 'issues', 'outgoing', 'attachments']) cleared[key] = retained(state[key]);
      if (!permissions.upload) cleared.attachments = {};
      if (!permissions.erase || state.deleteReview?.version !== cards.find(c => c.id === state.id)?.version)
        cleared.deleteReview = null;
      for (const id of submittedAt.keys()) if (!live.has(id)) submittedAt.delete(id);
      if (state.pending && !live.has(state.pending.id)) {
        clearTimeout(timeout);
        cleared.pending = null;
      }
      const changed = cards.find(c => !c.archived && c.id !== state.id && live.has(c.id) && old.get(c.id)?.status !== c.status &&
        (c.status === 'waiting' || (old.get(c.id)?.status === 'working' && ['done', 'error'].includes(c.status))));
      const notice = changed ? { id: changed.id, text: changed.title + (changed.status === 'waiting' ? ' 等待处理' :
        changed.status === 'done' ? ' 已完成回复' : ' 请求失败') } : !state.notice?.id || live.has(state.notice?.id) ? state.notice : null;
      if (cards.find(c => c.id === state.id)?.status !== 'working') cleared.stream = '';
      change({ cards, name, workspace, total, permissions, notice, agents, features, archivedTotal,
        project, projects, projectRoot, folderGrant: msg.folderGrant, moreProjects: msg.moreProjects, ...cleared });
      if (bound) select(bound.id);
      else if (state.id && !live.has(state.id)) select(null);
      return;
    }
    if (!msg || !state.id || msg.id !== state.id) return;
    if (msg.type === 'stream') {
      const card = state.cards.find(c => c.id === state.id);
      if (!card || card.tag !== msg.tag || card.status !== 'working' || state.request ||
          typeof msg.text !== 'string' || msg.text.length > 12000) return;
      if (msg.offset && state.stream.length !== msg.offset) return;
      const stream = (msg.offset ? state.stream : '') + msg.text;
      if (stream.length <= 12000) change({ stream, problem: '' });
    } else if (msg.type === 'history') {
      const { messages, revision, partial } = msg;
      apk.sync(messages);
      const previews = { ...state.previews }, outgoing = { ...state.outgoing };
      if (messages.length) previews[state.id] = messages.at(-1).text.replace(/\s+/g, ' ').slice(0, 90);
      if (outgoing[msg.id] && submittedAt.get(msg.id) !== revision && latestUser(messages) === outgoing[msg.id]) {
        delete outgoing[msg.id];
        submittedAt.delete(msg.id);
      }
      change({ messages, revision, partial, problem: '', previews, outgoing, stream: '' });
    } else if (msg.type === 'approval') change({ request: msg.request, stream: '' });
    else if (msg.type === 'unavailable') {
      apk.cancel();
      change({ problem: '暂时无法读取原会话，请在 Mac 上接回后重试。', revision: null, stream: '' });
    }
    else if (msg.type === 'removed' && (!msg.tag || msg.tag === state.cards.find(c => c.id === state.id)?.tag)) select(null);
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
          apk.disconnect();
          lost();
          change({ network: status, request: null, revision: null, stream: '', deleteReview: null });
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
    parked.clear();
    submittedAt.clear();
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
    if ((!card && id !== NEW) || pending || state.switching || network !== 'online' || issues[id]?.uncertain) return false;
    const files = ['reply', 'create'].includes(body.type) ? state.attachments[id] || [] : [];
    if (files.length && (!state.permissions.upload || filesIssue(files, state.uploadLimits))) return false;
    if (['reply', 'create'].includes(body.type) && (!state.permissions.reply || draftIssue(body.text) || (!body.text && !files.length))) return false;
    if (body.type === 'create' && (!state.permissions.manage || !state.agents.includes(body.agent) || id !== NEW)) return false;
    if (body.type === 'reply' && (!card || !revision || card.reason || request || state.outgoing[id])) return false;
    if (body.type === 'decide' && (!state.permissions.approve || !request || body.token !== request.token || typeof body.allow !== 'boolean')) return false;
    const packet = { id, op: newId(), project: state.project, revision, tag: card?.tag, ...body, ...(files.length ? { upload: true } : {}) };
    change({ pending: packet, issues: { ...issues, [id]: null } });
    try {
      if (files.length) upload.start(packet, files);
      else { conn.post(packet); arm(); }
    }
    catch { lost(); return false; }
    return true;
  }

  return {
    get state() { return state; }, start, close, pair, cancel, remove, select,
    async browse(folder, query = '', offset = 0) {
      return (await projectAction('folders', { folder, query, offset })).page;
    },
    async openProject({ folder, target }) {
      const { added } = await projectAction(folder ? 'addProject' : 'switchProject', { folder, target });
      change({ notice: { text: (added ? '已添加 ' : '已打开 ') + state.workspace } });
    },
    begin(agent) {
      if (!state.permissions.manage || !state.agents.includes(agent) || state.pending) return;
      change({ newAgent: agent });
      if (state.id !== NEW) select(NEW);
    },
    manage(type, token) {
      const card = state.cards.find(c => c.id === state.id);
      if (!card || !state.permissions.manage || card.locked) return false;
      if (['prepareDelete', 'delete'].includes(type) && (!state.permissions.erase || card.eraseReason)) return false;
      if (type === 'delete' && (!token || state.deleteReview?.token !== token)) return false;
      return submit({ type, version: card.version, archived: !!card.archived, token, disconnect: type === 'archive' && !!card.links });
    },
    cancelReview() { change({ deleteReview: null }); },
    attach(files, id) {
      if (!id || id !== state.id || state.pending || !state.permissions.upload) return '无法添加附件，请重新选择会话';
      const problem = files.length && filesIssue(files, state.uploadLimits);
      if (problem) return problem;
      change({ attachments: { ...state.attachments, [id]: files } });
      return '';
    },
    cancelUpload: () => failUpload('已取消发送，附件和草稿仍保留'),
    download(file) {
      const { id, revision, permissions, network, cards, messages } = state;
      const card = cards.find(c => c.id === id);
      if (!card || !revision || !permissions.download || network !== 'online' ||
          !messages.some(m => !m.user && m.apks?.includes(file))) return;
      return apk.start({ id, revision, tag: card.tag }, file);
    },
    cancelDownload: () => apk.cancel(),
    saveDownload: apk.save,
    draft(text) { if (state.id) change({ drafts: { ...state.drafts, [state.id]: text } }); },
    send() {
      const text = state.drafts[state.id]?.trim() || '';
      return submit(state.id === NEW ? { type: 'create', text, agent: state.newAgent } : { type: 'reply', text });
    },
    decide(token, allow) { return submit({ type: 'decide', token, allow }); },
    refresh() { if (state.network === 'online' && state.id) select(state.id); else conn?.reconnect(); },
    retry() { conn?.reconnect(); },
    acknowledge() { submittedAt.delete(state.id); change({ issues: { ...state.issues, [state.id]: null }, outgoing: { ...state.outgoing, [state.id]: null } }); },
    dismiss() { change({ notice: null, error: '' }); },
  };
}
