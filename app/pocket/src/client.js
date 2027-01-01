import { tr, localize } from './i18n.js';
import { link } from '../../src/mobile/link.js';
import { endpoint, mobileRequest, newId, readInvitation, validHostKey } from '../../src/mobile/wire.js';
import { NEW, filesIssue, uploadLimits, supportedLimits } from '../../src/mobile/attachments.js';
import { sender } from './transfer.js';
import { resolveSend, sendsMessage, uncertainSend } from './delivery.js';
import { markVisibleReply, readMarkers, updateNotice } from './replies.js';
import { liveMessages, turnActions } from '../../src/mobile/turn-actions.js';
import { previewFiles, canPreview } from '../../src/mobile/previews.js';
import { pageReader } from './pages.js';
import { downloader } from './download.js';
import { mobileTitle } from '../../src/mobile/title.js';
import { downloadHint, draftIssue } from './view.js';

export const blank = () => ({
  stage: 'start', network: 'closed', name: '', workspace: '', cards: [], total: 0,
  project: null, projects: [], projectRoot: '', switching: false,
  id: null, resuming: null, messages: [], revision: null, turn: null, queue: null, request: null, question: null, questionError: null, partial: false, stream: '',
  historyCompletion: undefined, lastReply: undefined,
  pending: null, problem: '', notice: null, drafts: {}, issues: {}, previews: {}, outgoing: {},
  turnControls: false, permissions: {}, error: '', demo: false, agents: [], newAgent: null, features: 1,
  attachments: {}, uploadLimits, transfer: null, download: null, page: null, deleteReview: null, archivedTotal: 0,
});
const sentText = (text, files) => text || (files?.length ? `${tr('Sent')} ` + files.length + ` ${tr('attachments')}` : '');
const latestUser = messages => {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].user)
    return sentText(messages[i].text.trim(), messages[i].attachments);
};
let uncertain;
localize(() => {
  uncertain = tr('No receipt from your Mac. This may already have been submitted. Check the latest messages before retrying.');
});
export function createClient({ vault, local = false, socket, deviceName, update, apkStorage, videoPlayer, readStore }) {
  const parked = new Map();
  const reads = readMarkers(readStore);
  // Older Macs and the first list after a reconnect can omit an editor.
  // Keep only unsent work, outside the actionable card list, until the Mac
  // supplies the same project and conversation tag again.
  let clipped = new Map();
  let submittedAt = new Map(), projectRequest;
  let state = blank(), paired, conn, expiry, timeout, generation = 0;
  const change = delta => {
    state = { ...state, ...delta };
    update?.(state);
  };
  const replace = delta => change({ ...blank(), ...delta });
  const pages = pageReader(msg => conn.post({ ...msg, project: state.project }), page => change({ page }), videoPlayer);
  const apk = downloader(apkStorage, msg => conn.post({ ...msg, project: state.project }), download => change({ download }));
  const arm = (ms = 18000) => { clearTimeout(timeout); timeout = setTimeout(lost, ms); };
  const upload = sender(
    msg => conn.post({ ...msg, project: state.project }),
    transfer => { change({ transfer }); arm(35000); },
    packet => {
      if (state.pending !== packet) return;
      const card = state.cards.find(c => c.id === packet.id);
      if (!state.permissions.upload || state.id !== packet.id ||
          (liveMessages.has(packet.type) && (packet.turn !== state.turn || card?.tag !== packet.tag ||
            card.status !== 'working' || card.turnIssue || packet.type === 'steer' && !card.steer || packet.type !== 'queue' && (!state.permissions.interrupt || card.turnLock))) ||
          (packet.type === 'reply' && (state.revision !== packet.revision || card?.tag !== packet.tag || card.reason))) {
        failUpload(tr('Conversation changed. Attachments weren’t sent. Check and retry.'));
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
    endProject({ error: tr('Connection closed') });
    apk.cancel();
    pages.close();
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
    reads.clear();
    parked.clear();
    clipped.clear();
    submittedAt.clear();
    replace({ stage: 'loading' });
    try {
      await vault.save(null);
      replace({ error: revoked ? tr('Your Mac revoked access. Scan again to pair.') : '' });
    } catch {
      replace({ stage: 'locked', error: tr('Couldn’t remove pairing details. Unlock this device and try again.') });
    }
  }

  function finish(msg) {
    const p = state.pending;
    if (!p || msg.op !== p.op || msg.id !== p.id) {
      if (msg.ok) resolve(msg.id, msg.op, 'delivered', msg);
      return;
    }
    clearTimeout(timeout);
    if (p.type === 'answer') {
      const current = state.question?.token === p.token && state.id === p.id;
      change({ pending: null,
        ...(current && msg.ok && { question: null, questionError: null }),
        ...(current && !msg.ok && { questionError: { token: p.token, message: msg.error || uncertain, uncertain: !!msg.uncertain } }),
        notice: { id: p.id, text: msg.ok ? tr('Answer submitted') : msg.error || uncertain } });
      return;
    }
    if (state.transfer) upload.cancel();
    const issues = { ...state.issues }, outgoing = { ...state.outgoing }, drafts = { ...state.drafts };
    const attachments = { ...state.attachments };
    const body = sentText(p.text, attachments[p.id]);
    if (msg.ok) {
      delete issues[p.id];
      if (sendsMessage(p.type)) {
        if (drafts[p.id]?.trim() === p.text) delete drafts[p.id];
        delete attachments[p.id];
      }
      if (p.type === 'unqueue' && msg.recovered) {
        drafts[p.id] = [drafts[p.id], msg.recovered].filter(Boolean).join('\n');
      }
      if (p.type === 'reply' || p.type === 'now' || p.type === 'steer') {
        if (state.id === p.id && (state.revision === p.revision || latestUser(state.messages) !== body)) {
          submittedAt.set(p.id, p.revision);
          outgoing[p.id] = body;
        }
      }
    } else {
      issues[p.id] = { message: msg.error || uncertain, uncertain: !!msg.uncertain,
        ...(msg.uncertain && sendsMessage(p.type) && { delivery: uncertainSend(p, attachments[p.id]) }),
        ...(p.type === 'steer' && msg.needsStop && !msg.uncertain && (drafts[p.id]?.trim() || '') === p.text && { needsStop: p.turn }) };
    }
    change({ pending: null, transfer: null, issues, drafts, attachments, outgoing,
      deleteReview: msg.ok && p.type === 'prepareDelete' && state.id === p.id ? msg.review : null,
      ...(p.type === 'decide' && state.id === p.id && state.request?.token === p.token ? { request: null } : {}) });
    if (msg.ok && ['pause', 'steer', 'now'].includes(p.type)) {
      const text = p.type === 'pause' ? tr('Reply stopped. Your draft is unchanged.') :
        p.type === 'steer' ? tr('Sent to the running task') : tr('Stopped and sent');
      change({ notice: { id: p.id, text, turnAction: true } });
    }
    if (msg.ok && p.type === 'create') {
      if (state.id === NEW) select(msg.created);
      else change({ notice: { id: msg.created, text: tr('New session created') } });
    }
    if (msg.ok && ['archive', 'restore', 'delete'].includes(p.type)) {
      if (state.id === p.id && p.type !== 'restore') select(null);
      const label = { archive: tr('Archived. Restore it from Archived.'), restore: tr('Restored to the canvas'), delete: tr('Card deleted. CLI history kept.') };
      change({ notice: { text: msg.warning || label[p.type] } });
    }
    if (msg.ok && p.type === 'decide') change({ notice: { id: p.id, text: p.allow ? tr('One-time approval sent') : tr('Rejection sent') } });
  }
  function checkReceipt(id) {
    const sent = state.issues[id]?.delivery;
    if (!sent || conn?.status !== 'online' || !state.permissions.reply) return;
    // Lookup only. An older or restarted Mac may have no answer at all.
    try { conn.post({ type: 'receipt', id, tag: sent.tag, project: sent.project, op: sent.op }); }
    catch { /* Keep the manual check and the draft. */ }
  }
  function resolve(id, op, outcome, receipt) {
    const result = resolveSend(state, id, op, outcome);
    if (!result) return;
    const { update, undo } = result;
    const current = state.id === id;
    if (current && outcome === 'delivered') {
      const text = receipt ? tr('Mac confirmed receipt') : tr('Marked as delivered');
      update.notice = { id, text, undo };
    }
    change(update);
    if (current && id === NEW && receipt?.created && !state.drafts[id] && !state.attachments[id]?.length)
      select(receipt.created);
  }
  const lost = () => {
    endProject({ error: tr('Connection lost. Check the current project after reconnecting.') });
    if (state.transfer) return failUpload(tr('Transfer interrupted. Message unsent. Retry after reconnecting.'));
    if (state.pending) {
      const { id } = state.pending;
      finish({ ...state.pending, error: uncertain, uncertain: true });
      checkReceipt(id);
    }
  };

  function endProject(msg) {
    if (!projectRequest) return;
    const { timer, resolve, reject } = projectRequest;
    clearTimeout(timer);
    projectRequest = null;
    if (state.switching) change({ switching: false });
    if (msg.ok) resolve(msg);
    else reject(Error(msg.error || tr('Action failed. Try again.')));
  }

  async function projectAction(type, data) {
    if (state.network !== 'online') throw Error(tr('Connect to your Mac first'));
    if (!state.projectRoot || !state.project) throw Error(tr('Allow adding projects on your Mac'));
    if (state.pending || state.switching) throw Error(tr('Wait for the current operation to finish'));
    if (type !== 'folders' && downloadHint(state)) throw Error(downloadHint(state));
    endProject({ error: tr('Folder request canceled') });
    const op = newId();
    if (type !== 'folders') change({ switching: true });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => endProject({ error: tr('No response from your Mac. Check the project and retry.') }), 18000);
      projectRequest = { op, timer, resolve, reject };
      try { conn.post({ ...data, type, project: state.project, op }); }
      catch { endProject({ error: tr('Check your connection and retry') }); }
    });
  }

  // Keep unsent work in memory by project, including the shared :new key.
  // On return, the usual tag checks below still reject rebound conversations.
  function changeScope(project, projects, permissions) {
    const allowed = new Set(projects.map(p => p.id));
    if (state.project !== project) {
      pages.close();
      apk.cancel();
      if (state.transfer) failUpload(tr('Project changed. Attachments weren’t sent.'));
      clearTimeout(timeout);
      const { cards, drafts, attachments, issues, outgoing, newAgent } = state;
      if (allowed.has(state.project)) parked.set(state.project, { cards, drafts, attachments, issues, outgoing, newAgent, submittedAt, clipped });
      const saved = parked.get(project);
      submittedAt = saved?.submittedAt || new Map();
      clipped = saved?.clipped || new Map();
      parked.delete(project);
      state = { ...state, id: null, resuming: null, messages: [], revision: null, turn: null, queue: null, problem: '', stream: '', request: null, question: null, questionError: null, notice: null,
        pending: null, transfer: null, download: null, page: null, partial: false, deleteReview: null, previews: {},
        cards: saved?.cards || [], newAgent: saved?.newAgent || null, issues: saved?.issues || {},
        drafts: saved?.drafts || {}, attachments: saved?.attachments || {}, outgoing: saved?.outgoing || {} };
    }
    for (const [id, view] of parked) {
      if (!allowed.has(id) || !permissions.reply) parked.delete(id);
      else {
        if (!permissions.upload) {
          view.attachments = {};
          for (const entry of view.clipped.values()) delete entry.files;
        }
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
    const keep = state.cards.filter(c => state.drafts[c.id] || state.attachments[c.id]?.length ||
      state.issues[c.id]?.uncertain || state.pending?.id === c.id).map(c => c.tag);
    for (const entry of clipped.values()) keep.push(entry.tag);
    try {
      conn.post({ type: 'select', questions: 1, project: state.project, id: ready ? id : null, stream: true, tag: ready ? card.tag : undefined,
        ...(keep.length && { keep: keep.slice(0, 300) }) });
      checkReceipt(id);
    } catch { conn.reconnect(); }
  }

  function select(id) {
    if (id && id !== NEW && !state.cards.some(c => c.id === id)) return;
    pages.close();
    apk.cancel();
    if (state.transfer && state.id !== id) failUpload(tr('Transfer canceled. Attachments and draft kept.'));
    change({ id, resuming: null, messages: [], partial: false, problem: '', revision: null, turn: null, queue: null, request: null, question: null, questionError: null, notice: null, download: null,
      stream: '', deleteReview: null });
    if (state.network === 'online') subscribe(id);
  }

  function reconcileClipped(msg, cards, cleared) {
    const { permissions, total, archivedTotal } = msg;
    if (!permissions.reply) {
      clipped.clear();
      cleared.drafts = {};
      cleared.attachments = {};
      cleared.outgoing = {};
      for (const [id, issue] of Object.entries(cleared.issues)) if (issue?.delivery) delete cleared.issues[id];
      return;
    }
    const current = new Map(cards.map(c => [c.id, c]));
    const truncated = archived => archived
      ? permissions.manage && archivedTotal > (msg.archived?.length || 0) : total > msg.cards.length;
    for (const { id, tag, archived } of state.cards) {
      if (!tag || current.has(id) || !truncated(archived)) continue;
      const draft = state.drafts[id], files = state.attachments[id], issue = state.issues[id];
      if (draft || files?.length || issue?.uncertain) clipped.set(id, { tag, archived, draft, files, issue });
    }
    for (const [id, entry] of clipped) {
      const card = current.get(id);
      if (!permissions.upload) delete entry.files;
      if (!card && truncated(entry.archived)) continue;
      clipped.delete(id);
      if (card?.tag !== entry.tag) continue;
      if (entry.draft) cleared.drafts[id] = entry.draft;
      if (entry.files?.length) cleared.attachments[id] = entry.files;
      if (entry.issue) cleared.issues[id] = entry.issue;
    }
  }

  function message(msg) {
    if (msg?.type === 'revoked') return void remove(true);
    if (msg?.type === 'result' && projectRequest && projectRequest.op === msg.op) return endProject(msg);
    if ((msg?.type === 'htmlChunk' || msg?.type === 'videoChunk' || msg?.type === 'result') && pages.matches(msg)) return pages.receive(msg);
    if ((msg?.type === 'apkChunk' || msg?.type === 'result') && apk.matches(msg)) return apk.receive(msg);
    if (msg?.type === 'result') return finish(msg);
    if (msg?.type === 'received') return upload.received(msg);
    if (msg?.type === 'list') {
      const { name, workspace, total, permissions, agents = [], features = 1, archivedTotal = 0 } = msg;
      const { project = null, projects = [], projectRoot = '' } = msg;
      if (msg.initial && msg.questionControls === 1) conn.post({ type: 'questionSupport', version: 1 });
      changeScope(project, projects, permissions);
      const cards = [...msg.cards, ...(permissions.manage ? msg.archived || [] : [])]
        .map(c => ({ ...c, title: mobileTitle(c.title), originalTitle: c.title }));
      const old = new Map(state.cards.map(c => [c.id, c]));
      reads.sync(msg, cards, old);
      const binding = c => old.get(c.id)?.binding && !c.binding && old.get(c.id).agent === c.agent &&
        old.get(c.id).launch === c.launch;
      const live = new Set(cards.filter(c => old.get(c.id)?.tag === c.tag || binding(c)).map(c => c.id));
      if (permissions.manage) live.add(NEW);
      const bound = cards.find(c => c.id === state.id && binding(c));
      const file = state.page?.file;
      if (!live.has(state.id) || !canPreview(permissions, file) ||
          ((file.picture || file.video) && state.mediaGrant !== msg.mediaGrant)) pages.close();
      if (!live.has(state.id) || !permissions.download) apk.cancel();
      if (state.transfer && (!live.has(state.id) || !permissions.upload)) failUpload(tr('Permissions or session changed. Attachments weren’t sent.'));
      // A Mac may archive, replace, or unshare a conversation while offline.
      // Never reuse a stale preview, draft or pending action in a replacement.
      const retained = values => Object.fromEntries(Object.entries(values).filter(([id]) => live.has(id)));
      const cleared = { uploadLimits: supportedLimits(msg.uploadLimits), turnControls: msg.turnControls === 1 };
      if (!permissions.reply || !live.has(state.id) || !cards.find(c => c.id === state.id)?.asking) {
        cleared.question = null;
        cleared.questionError = null;
      }
      if (!permissions.reply || !cards.find(c => c.id === state.id)?.queued) cleared.queue = null;
      for (const key of ['previews', 'drafts', 'issues', 'outgoing', 'attachments']) cleared[key] = retained(state[key]);
      if (!permissions.upload) cleared.attachments = {};
      reconcileClipped(msg, cards, cleared);
      if (!permissions.erase || state.deleteReview?.version !== cards.find(c => c.id === state.id)?.version)
        cleared.deleteReview = null;
      for (const id of submittedAt.keys()) if (!live.has(id)) submittedAt.delete(id);
      if (state.pending && (!live.has(state.pending.id) || (!permissions.reply && (sendsMessage(state.pending.type) || state.pending.type === 'answer')))) {
        clearTimeout(timeout);
        cleared.pending = null;
      }
      // A fresh Mac sends a list before it sees our subscription. Hide
      // unsynced content and let that select finish instead of cancelling it.
      const suspended = msg.initial && clipped.get(state.id);
      if (suspended && !old.get(state.id)?.binding) {
        Object.assign(cleared, { id: null, resuming: { id: state.id, tag: suspended.tag },
          messages: [], partial: false, problem: '', request: null, question: null, questionError: null, revision: null, turn: null, queue: null, stream: '' });
      } else if (state.resuming) {
        const target = cards.find(c => c.id === state.resuming.id && c.tag === state.resuming.tag);
        if (target && permissions.reply) cleared.id = target.id;
        if (target || !clipped.has(state.resuming.id)) cleared.resuming = null;
      }
      let notice = !state.notice?.id || live.has(state.notice.id) ? state.notice : null;
      if (notice?.undo && (!permissions.reply || (!permissions.upload && notice.undo.files))) notice = null;
      if (!notice?.undo) notice = updateNotice(cards, old, state.id) || notice;
      if (cards.find(c => c.id === state.id)?.status !== 'working') cleared.stream = '';
      change({ cards, name, workspace, total, permissions, notice, agents, features, archivedTotal,
        project, projects, projectRoot, folderGrant: msg.folderGrant, mediaGrant: msg.mediaGrant, moreProjects: msg.moreProjects, ...cleared });
      if (cleared.id) checkReceipt(cleared.id);
      else if (bound) select(bound.id);
      else if (state.id && !live.has(state.id)) select(null);
      return;
    }
    if (msg?.type === 'removed' && state.resuming && state.resuming.id === msg.id && state.resuming.tag === msg.tag) {
      clipped.delete(msg.id);
      return change({ resuming: null });
    }
    if (!msg || !state.id || msg.id !== state.id) return;
    if (msg.tag && msg.tag !== state.cards.find(c => c.id === state.id)?.tag) return;
    if (msg.type === 'questions') {
      const card = state.cards.find(c => c.id === msg.id);
      if (!state.permissions.reply || !card?.asking || card.archived || msg.project !== state.project || msg.tag !== card.tag) return;
      const question = msg.form ? { ...msg.form, expires: msg.seconds != null ? Date.now() + msg.seconds * 1000 : null } : null;
      change({ question, stream: '', questionError: msg.unavailable ? { unavailable: true } :
        question && state.questionError?.token === question.token ? state.questionError : null });
    } else if (msg.type === 'queue') {
      if (state.turnControls && state.permissions.reply) change({ queue: msg.queue });
    } else if (msg.type === 'stream') {
      const card = state.cards.find(c => c.id === state.id);
      if (!card || card.tag !== msg.tag || card.status !== 'working' || state.request ||
          typeof msg.text !== 'string' || msg.text.length > 12000) return;
      if (msg.offset && state.stream.length !== msg.offset) return;
      const stream = (msg.offset ? state.stream : '') + msg.text;
      if (stream.length <= 12000) change({ stream, problem: '' });
    } else if (msg.type === 'history') {
      const { messages, revision, partial } = msg;
      apk.sync(messages);
      if (state.page) pages.sync(previewFiles(messages), revision);
      const previews = { ...state.previews }, outgoing = { ...state.outgoing };
      if (messages.length) previews[state.id] = messages.at(-1).text.replace(/\s+/g, ' ').slice(0, 90);
      if (outgoing[msg.id] && submittedAt.get(msg.id) !== revision && latestUser(messages) === outgoing[msg.id]) {
        delete outgoing[msg.id];
        submittedAt.delete(msg.id);
      }
      const retry = state.issues[msg.id]?.needsStop;
      change({ messages, revision, historyCompletion: msg.completedAt, lastReply: msg.lastReply,
        turn: msg.turn || null, partial, problem: '', previews, outgoing, stream: '',
        ...(retry && retry !== msg.turn && { issues: { ...state.issues, [msg.id]: null } }) });
    } else if (msg.type === 'approval') change({ request: msg.request, stream: '' });
    else if (msg.type === 'unavailable') {
      pages.close();
      apk.cancel();
      change({ problem: tr('Can’t read the original session. Resume it on your Mac and retry.'), revision: null, turn: null, stream: '' });
    }
    else if (msg.type === 'removed' && (!msg.tag || msg.tag === state.cards.find(c => c.id === state.id)?.tag)) select(null);
  }

  function connect(device) {
    close();
    const gen = generation;
    paired = device;
    change({ stage: 'sessions', network: 'connecting', request: null, question: null, questionError: null, revision: null, turn: null, queue: null, error: '', code: '' });
    conn = link({ ...device, local, socket,
      onState(status) {
        if (gen !== generation) return;
        if (status === 'online') {
          change({ network: status, error: '' });
          if (state.id || clipped.size || state.cards.some(c => state.drafts[c.id] || state.attachments[c.id]?.length)) subscribe(state.id);
        } else {
          pages.close();
          apk.disconnect();
          lost();
          change({ network: status, resuming: null, request: null, question: null, questionError: null, revision: null, turn: null, queue: null, stream: '', deleteReview: null });
        }
      },
      onMessage: msg => { if (gen === generation) message(msg); },
      onError: () => { if (gen === generation) change({ error: tr('Verification failed. Check device permissions on your Mac.') }); },
    });
  }

  function cancel(error = '') {
    close();
    replace({ error });
  }
  async function start() {
    close();
    parked.clear();
    clipped.clear();
    submittedAt.clear();
    replace({ stage: 'loading' });
    const gen = generation;
    try {
      const raw = await vault.load();
      if (gen !== generation) return;
      if (!raw) { reads.clear(); return replace({}); }
      const info = JSON.parse(raw);
      if (!validHostKey(info.room) || !validHostKey(info.secret) || endpoint(info.relay, local) !== info.relay) throw Error();
      connect({ room: info.room, relay: info.relay, secret: info.secret });
    } catch {
      if (gen === generation) replace({ stage: 'locked', error: tr('Can’t read pairing details. Unlock your device.') });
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
      expiry = setTimeout(() => cancel(tr('Pairing code expired. Generate another code on your Mac.')), Math.max(1, offer.until - Date.now()));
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
            reads.clear();
            connect(result);
          } catch { cancel(tr('Can’t save this pairing. Revoke this device on your Mac and scan again.')); }
        },
        onError: () => { if (gen === generation) cancel(tr('Pairing check failed. Scan again.')); },
      });
    } catch (err) { cancel(err.message); }
  }

  function submit(body) {
    const { id, pending, revision, network, issues, request } = state;
    const card = state.cards.find(c => c.id === id);
    if ((!card && id !== NEW) || pending || state.switching || network !== 'online' || issues[id]?.uncertain) return false;
    if (body.type === 'answer') {
      if (!card?.asking || !state.project || card.archived || !state.permissions.reply || request ||
          !state.question || state.question.token !== body.token || state.questionError?.uncertain ||
          state.question.expires && state.question.expires <= Date.now()) return false;
    } else if (card?.asking && (body.type === 'reply' || liveMessages.has(body.type) || body.type === 'pause')) return false;
    const sends = sendsMessage(body.type);
    const files = sends ? state.attachments[id] || [] : [];
    if (files.length && (!state.permissions.upload || filesIssue(files, state.uploadLimits))) return false;
    if (sends && (!state.permissions.reply || draftIssue(body.text) || (!body.text && !files.length))) return false;
    if (turnActions.has(body.type)) {
      if (!card || card.archived || !state.turnControls || !state.permissions.reply || !state.project || body.type !== 'unqueue' && (!revision || request)) return false;
      if (liveMessages.has(body.type) || body.type === 'pause') {
        if (body.type === 'steer' && !card.steer) return false;
        if (!state.turn || card.status !== 'working' || card.turnIssue || state.outgoing[id]) return false;
        if (body.type !== 'queue' && (!state.permissions.interrupt || card.turnLock)) return false;
        if (body.type === 'queue' && (state.queue?.items.length >= 5 || state.queue?.reason)) return false;
      } else if (!state.queue?.items.some(j => j.key === body.key)) return false;
    }
    if (body.type === 'create' && (!state.permissions.manage || !state.agents.includes(body.agent) || id !== NEW)) return false;
    if (body.type === 'reply' && (!card || !revision || card.reason || request || state.outgoing[id])) return false;
    if (body.type === 'decide' && (!state.permissions.approve || !request || body.token !== request.token || typeof body.allow !== 'boolean')) return false;
    const packet = { id, op: newId(), project: state.project, revision, tag: card?.tag, ...body, ...(files.length ? { upload: true } : {}) };
    change({ pending: packet, issues: { ...issues, [id]: null },
      ...((state.notice?.turnAction || state.notice?.undo) && state.notice.id === id && { notice: null }) });
    try {
      if (files.length) upload.start(packet, files);
      else { conn.post(packet); arm(); }
    }
    catch { lost(); return false; }
    return true;
  }

  return {
    get state() { return state; }, start, close, pair, cancel, remove, select,
    readReply(card, revision, index) {
      const cards = markVisibleReply(state, card, revision, index);
      if (!cards) return;
      reads.read(state.project, card);
      change({ cards });
    },
    async browse(folder, query = '', offset = 0) {
      return (await projectAction('folders', { folder, query, offset })).page;
    },
    async openProject({ folder, target }) {
      const { added } = await projectAction(folder ? 'addProject' : 'switchProject', { folder, target });
      change({ notice: { text: (added ? `${tr('Added')} ` : `${tr('Opened')} `) + state.workspace } });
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
      if (!id || id !== state.id || state.pending || !state.permissions.upload) return tr('Can’t add attachments. Choose the session again.');
      const problem = files.length && filesIssue(files, state.uploadLimits);
      if (problem) return problem;
      change({ attachments: { ...state.attachments, [id]: files },
        ...(state.notice?.undo && { notice: null }),
        ...(state.issues[id]?.needsStop && { issues: { ...state.issues, [id]: null } }) });
      return '';
    },
    cancelUpload: () => failUpload(tr('Send canceled. Attachments and draft kept.')),
    preview(file, original = false) {
      const { id, revision, permissions, network, cards, messages } = state;
      const card = cards.find(c => c.id === id);
      const page = previewFiles(messages).find(p => p.key === file.key);
      if (!card || !revision || network !== 'online' || !canPreview(permissions, page)) return false;
      pages.open({ id, revision, tag: card.tag }, page, original);
      return true;
    },
    closePreview: pages.close,
    download(file) {
      const { id, revision, permissions, network, cards, messages } = state;
      const card = cards.find(c => c.id === id);
      if (!card || !revision || !permissions.download || network !== 'online' ||
          !messages.some(m => !m.user && m.apks?.includes(file))) return;
      return apk.start({ id, revision, tag: card.tag }, file);
    },
    cancelDownload: () => apk.cancel(),
    saveDownload: apk.save,
    draft(text) {
      const { id, drafts, issues } = state;
      if (id && state.permissions.reply) change({ drafts: { ...drafts, [id]: text }, ...(state.notice?.undo && { notice: null }),
        ...(issues[id]?.needsStop && { issues: { ...issues, [id]: null } }) });
    },
    send() {
      const text = state.drafts[state.id]?.trim() || '';
      return submit(state.id === NEW ? { type: 'create', text, agent: state.newAgent } : { type: 'reply', text });
    },
    control(type, key, recover = false) {
      if (!turnActions.has(type)) return false;
      const text = liveMessages.has(type) ? state.drafts[state.id]?.trim() || '' : '';
      return submit({ type, key, recover, turn: state.turn, text });
    },
    answer(token, answers) { return submit({ type: 'answer', token, answers }); },
    decide(token, allow) { return submit({ type: 'decide', token, allow }); },
    refresh() { if (state.network === 'online' && state.id) select(state.id); else conn?.reconnect(); },
    retry() { conn?.reconnect(); },
    resolveDelivery(op, outcome) { resolve(state.id, op, outcome); },
    undoDelivery() {
      const { id, notice, permissions, pending } = state;
      const undo = notice?.undo;
      if (!undo || id !== notice.id || pending || !permissions.reply || (undo.files && !permissions.upload)) return;
      change({ notice: null,
        ...(undo.draft && !state.drafts[id] && { drafts: { ...state.drafts, [id]: undo.draft } }),
        ...(undo.files && { attachments: { ...state.attachments, [id]: [...undo.files, ...(state.attachments[id] || [])] } }) });
    },
    acknowledge() {
      if (state.issues[state.id]?.delivery) return;
      submittedAt.delete(state.id);
      change({ issues: { ...state.issues, [state.id]: null }, outgoing: { ...state.outgoing, [state.id]: null } });
    },
    dismiss() { change({ notice: null, error: '' }); },
  };
}
