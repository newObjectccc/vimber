import { tr } from './i18n.js';
import { asItem, grokRetry } from '../agent-status.js';
import { hasUnread, replyCompletedAt } from '../replies.js';
import { link } from './link.js';
import { conversationTag, newId, validHostKey } from './wire.js';
import { streamingText, streamChange } from './live.js';
import { access, sameMediaRoots } from './settings.js';
import { availableAgents, blocked, manageCard, sharedCards, startCard, version } from './cards.js';
import { liveMessages, turnActions } from './turn-actions.js';
import { workingTurns } from './turns.js';
import { receiver } from './receive.js';
import { downloads } from './downloads.js';
import { previewFiles, canPreview } from './previews.js';
import { pageSender } from './pages.js';
import { NEW, uploadLimits } from './attachments.js';
import { browseFolders, openProject, projectCatalog } from './projects.js';
import { sessionWindow } from './session-window.js';
export { sharedCards } from './cards.js';

const ready = new Set(['idle', 'done', 'interrupted', 'error']);
const management = new Set(['archive', 'restore', 'prepareDelete', 'delete']);
const same = (a, b) => a && b && a.sid === b.sid && a.startedAt === b.startedAt && a.agent === b.agent && a.cwd === (b.cwd || b.ws);
const grokBound = (card, snap) => card.agent === 'grok' && card.sid && snap?.sid === card.sid &&
  snap.exists && !snap.dead && !snap.warning;
const connectionFailed = (card, snap) => grokBound(card, snap) && snap.event === 'StopFailure' && snap.hook?.error === 'network_error';

// The device names only an opaque card ID. Resolve scope, path, launch identity,
// agent, approval and conversation revision again on every request on the Mac.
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
  const find = (session, id) => cards(session).find(c => c.id === id) ||
    sharedCards(context, session.device, true).find(c => c.id === id);
  const onShelf = card => !!card.archivedAt || !!state.archive?.includes(card);
  const attached = card => rt.view?.id === card.id || rt.view?.card?.id === card.id;
  const online = session => connections.get(session.device.room) === session && session.conn?.status === 'online';
  const post = (session, data) => { if (online(session)) session.conn.post(data); };
  const action = (session, card) => {
    const snap = snaps.get(card.id);
    if (onShelf(card)) return tr('Archived. Restore to the canvas to reply.');
    if (!session.device.reply) return tr('This device has read-only access');
    if (attached(card)) return tr('Terminal in use on your Mac. Return to the canvas first.');
    if (!card.sid) return statusOf(card) === 'waiting' ? tr('Complete the initial confirmation on your Mac') :
      snap?.dead ? tr('Startup failed. Check your Mac.') : tr('Waiting for your Mac to link the new session');
    if (!snap?.exists || snap.dead) return tr('Resume this session on your Mac');
    if (snap.warning || (snap.sid && snap.sid !== card.sid)) return tr('Check the session on your Mac first');
    const status = statusOf(card);
    if (status === 'waiting' || snap.pendingQuestions || snap.inputMode === 'question' || approvals.some(r => r.id === card.id && r.form)) return tr('Handle this request on your Mac');
    if (status === 'error' && connectionFailed(card, snap))
      return tr('Grok couldn’t connect. Check the network or proxy on your Mac, verify input in the terminal and retry. Continue here after a reply arrives.');
    if (card.agent === 'grok' && (status === 'error' || status === 'interrupted' && !turns.interrupted(card)))
      return tr('Check Grok input on your Mac. You can reply after the first turn.');
    if (!ready.has(status)) return tr('Waiting for this reply to finish');
    if (busy.has(card.id)) return tr('Submitting');
    if (turns.has(card) && !turns.manualReply(session, card)) return tr('Review your queue before sending');
    return '';
  };
  const permission = (s, card) => s.device.approve && !onShelf(card) && !attached(card)
    ? approvals.find(p => p.id === card.id && !p.form) : undefined;
  const question = (s, card) => {
    if (!s.questions || !s.device.reply || !card.sid || attached(card) || onShelf(card)) return;
    const snap = snaps.get(card.id);
    if (!snap?.exists || snap.dead || snap.warning || snap.sid && snap.sid !== card.sid) return;
    if (card.agent === 'claude') return approvals.find(p => p.id === card.id && p.form);
    if (card.agent === 'codex' && snap.pendingQuestions > 0 ||
        card.agent === 'grok' && snap.inputMode === 'question') return true;
  };

  // A list carries a hint only. Never send a pane, native ID, path or the
  // contents of an unselected form to the phone. Avoid re-reading a busy log
  // on every stream frame. Reverify authorization after every native read.
  async function syncQuestions(s, selection, card) {
    if (!s.questions || selection.checkingForm || busy.has(card.id)) return;
    const active = question(s, card);
    let form = active?.form;
    if (active === true) {
      if (selection.nextQuestion > Date.now()) return;
      selection.checkingForm = true;
      try { form = await invoke('pocket_questions', { item: asItem(card) }); }
      catch { form = null; }
      finally { selection.checkingForm = false; }
      if (selected(s, selection) !== card || question(s, card) !== true || busy.has(card.id)) return;
      selection.nextQuestion = Date.now() + 1100;
    } else selection.nextQuestion = 0;
    if (form && form.token === selection.answered) return;
    const token = form?.token || null;
    if (selection.question === token && selection.asking === !!active) return;
    selection.question = token;
    selection.asking = !!active;
    post(s, { type: 'questions', id: card.id, tag: tag(card), project: s.project, form: form || null,
      ...(active?.remaining != null && { seconds: active.remaining }), unavailable: !!active && !token });
  }
  const uploads = receiver(context, online, (s, u) => {
    const card = selected(s, s.selection);
    if (u.type || u.turn) return card && card.id === u.id && liveMessages.has(u.type) && turns.valid(s, card, u);
    return card && card.id === u.id && tag(card) === u.tag && !action(s, card) &&
      s.selection.revision && s.selection.revision === u.revision && sent.get(card.id) !== u.revision;
  });
  const apks = downloads(context, selected, post);
  const refresh = () => context.refresh().then(tick).catch(() => {});
  const turns = workingTurns(context, { tag, same, busy, sent, post, selected, uploads, refresh,
    allowed: c => !approvals.some(p => p.id === c.id) && !onShelf(c) });
  const pages = pageSender(context, selected, post);

  // Each device already has a bounded replay window. Keep just enough
  // metadata there to verify a *successful* send after a lost receipt.
  function reserve(s, op) {
    s.seen.set(op, null);
    if (s.seen.size > 256) s.seen.delete(s.seen.keys().next().value);
  }

  function resetProject(s, scope) {
    uploads.cancel(s);
    apks.cancel(s);
    pages.cancel(s);
    s.folders = s.listing = s.review = s.selection = s.approval = null;
    s.keep = undefined;
    s.device = scope === s.grant.scope ? s.grant : { ...s.grant, scope };
    s.lastList = '';
  }

  function publish(session, initial = false) {
    if (!online(session)) return;
    const catalog = projectCatalog(state, session);
    if (session.device.scope !== session.grant.scope && !session.projectIds.has(session.device.scope)) {
      resetProject(session, session.grant.scope);
      return publish(session, initial);
    }
    const scope = session.device.scope;
    session.project = catalog.project;
    const permissions = access(session.device);
    const activity = c => {
      const snap = snaps.get(c.id);
      return Math.max(snap?.activity || 0, snap?.eventAt || 0, c.startedAt);
    };
    const describe = (card, archived) => {
      const snap = snaps.get(card.id);
      const request = permission(session, card);
      const status = request ? 'waiting' : statusOf(card);
      const completedAt = replyCompletedAt(card);
      const retry = !archived && status === 'working' && grokBound(card, snap) && grokRetry(snap);
      return { id: card.id, tag: tag(card), title: String(card.title || card.agent).slice(0, 120), agent: card.agent,
        status, branch: String(card.branch || '').slice(0, 80),
        ...(completedAt && { completedAt, unreadOnMac: hasUnread(card) }),
        ...(question(session, card) ? { asking: true } : !request && snap?.pendingQuestions > 0 && { needsMac: true }),
        ...(status === 'exited' && snap?.exitCode ? { failedExit: true } : {}),
        ...(retry ? { networkRetry: retry } : {}),
        ...(!archived && status === 'error' && connectionFailed(card, snap) ? { connectionFailed: true } : {}),
        at: activity(card),
        ...(permissions.manage ? { archived, version: version(card, archived),
          binding: !card.sid, launch: card.startedAt, links: card.consensus?.length || 0, locked: blocked(context, card),
          eraseReason: permissions.erase ? blocked(context, card, true) : '' } : {}),
        reason: action(session, card), approval: !!request, ...(!archived && turns.describe(session, card)) };
    };
    const list = cards(session).sort((a, b) => activity(b) - activity(a));
    const archive = sharedCards(context, session.device, true);
    const data = { type: 'list', name: config.name, permissions, uploadLimits, features: 3, turnControls: 1, questionControls: 1, ...catalog, folderGrant: session.folderGrant, mediaGrant: session.mediaGrant,
      agents: permissions.manage && state.workspaces.some(w => w.path === scope) ? availableAgents(context) : [],
      cards: list, total: list.length, archived: archive, archivedTotal: archive.length };
    const view = sessionWindow(data, session, tag, describe);
    if (view !== session.lastList) {
      // The first window after a restart can precede the phone's select.
      // Only that window may suspend (rather than close) a displaced editor.
      const packet = JSON.parse(view);
      if (initial) packet.initial = true;
      post(session, packet);
      session.lastList = view;
    }
  }

  function selected(s, selection) {
    const card = selection && find(s, selection.id);
    return online(s) && selection === s.selection && same(selection, card) ? card : null;
  }

  // Only sample an actively viewed answer. Multiple devices looking at the
  // same turn share one capture. A late read must not cross a selection.
  let sampling = false;
  async function stream() {
    if (sampling) return;
    sampling = true;
    const frames = new Map();
    const active = (s, selection) => {
      const card = selected(s, selection);
      const snap = card && snaps.get(card.id);
      // Grok uses its session-bound messages only. Its screen may contain tool output.
      return card?.sid && card.agent !== 'grok' && !onShelf(card) && statusOf(card) === 'working' &&
        snap?.exists && !snap.dead && !snap.warning && (!snap.sid || snap.sid === card.sid) &&
        !snap.pendingQuestions && snap.inputMode !== 'question' &&
        !['PreToolUse', 'PermissionRequest', 'UiPrompt'].includes(snap.event) ? card : null;
    };
    try {
      await Promise.allSettled([...connections.values()].map(async s => {
        const sel = s.selection;
        if (!sel || !online(s) || !s.wantsStream) return;
        const card = active(s, sel);
        if (!card) return;
        if (!frames.has(card.id)) frames.set(card.id, invoke('pocket_frame', { item: asItem(card) }));
        const text = streamingText(card.agent, await frames.get(card.id));
        if (!active(s, sel) || !text || sel.lastAnswer === text) return;
        const change = streamChange(sel.preview || '', text);
        if (change) {
          post(s, { type: 'stream', id: card.id, tag: tag(card), ...change });
          sel.preview = text;
        }
      }));
    } finally { sampling = false; }
  }

  async function sync(s) {
    if (!online(s)) return;
    publish(s);
    const selection = s.selection;
    if (!selection || s.reading) return;
    const card = selected(s, selection);
    if (!card) {
      apks.cancel(s);
      pages.cancel(s);
      s.selection = null;
      post(s, { type: 'removed', id: selection.id, tag: conversationTag(selection) });
      return;
    }
    if (!card.sid) return;
    turns.publish(s, card);
    const request = permission(s, card) || null;
    if (s.approval !== JSON.stringify(request)) {
      post(s, { type: 'approval', id: card.id, request });
      s.approval = JSON.stringify(request);
    }
    if (s.questions && (selection.asking || question(s, card))) {
      await syncQuestions(s, selection, card);
      if (selected(s, selection) !== card) return;
    }
    const snap = snaps.get(card.id);
    const { download } = access(s.device);
    const completedAt = replyCompletedAt(card);
    const fingerprint = [snap?.eventAt, snap?.activity, statusOf(card), completedAt, download].join('/');
    if (selection.fingerprint === fingerprint && selection.next > Date.now()) return;
    s.reading = true;
    try {
      // A completion may arrive after the final line was first streamed.
      // Associate only a fresh history read with that completion.
      const known = selection.download === download && selection.completedAt === completedAt ? selection.revision || null : null;
      const data = await invoke('pocket_history', { item: asItem(card), known, download });
      if (!selected(s, selection) || download !== access(s.device).download || completedAt !== replyCompletedAt(card)) return;
      selection.fingerprint = fingerprint;
      selection.next = Date.now() + (statusOf(card) === 'working' ? 950 : 4500);
      if (data) {
        selection.completedAt = completedAt;
        selection.download = download;
        selection.pages = new Map(previewFiles(data.messages).filter(f => f.key).map(f => [f.key, f]));
        if (s.page && (s.page.revision !== data.revision || !selection.pages.has(s.page.key))) pages.cancel(s);
        selection.apks = new Map();
        if (download) for (const msg of data.messages) {
          if (!msg.user) for (const file of msg.apks || []) if (file.key) selection.apks.set(file.key, file);
        }
        if (s.download && !selection.apks.has(s.download.key)) apks.cancel(s);
        // Only an opaque handle for this selection crosses the relay. The
        // actual turn fingerprint is rechecked natively just before a key.
        if (selection.nativeTurn !== data.turn) selection.turn = data.turn ? newId() : null;
        selection.nativeTurn = data.turn;
        post(s, { type: 'history', id: card.id, ...data, completedAt, turn: selection.turn, tag: tag(card) });
        const tail = data.messages.at(-1);
        selection.lastAnswer = tail && !tail.user ? tail.text : '';
        selection.preview = '';
        selection.revision = data.revision;
        selection.problem = null;
      }
    } catch {
      if (!selected(s, selection)) return;
      pages.cancel(s);
      selection.revision = selection.turn = selection.nativeTurn = null;
      selection.next = Date.now() + 3500;
      selection.fingerprint = fingerprint;
      if (!selection.problem && !['starting', 'working'].includes(statusOf(card))) {
        post(s, { type: 'unavailable', id: card.id });
        selection.problem = true;
      }
    } finally {
      s.reading = false;
    }
  }

  async function dispatch(s, message) {
    if (!online(s) || !message || typeof message !== 'object') return;
    const { type, id, op } = message;
    // Older phones can continue to operate in the original paired scope.
    // Never apply a delayed creation or an upload to a different project.
    const stale = message.project == null ? s.device.scope !== s.grant.scope : message.project !== s.project;
    if (type === 'questionSupport') {
      s.questions = message.version === 1;
      return;
    }
    if (type === 'select') {
      if (stale || s.switching) return;
      const card = find(s, id);
      // Only opaque conversation tags, never draft text or attachment names.
      s.keep = new Set(Array.isArray(message.keep) && s.device.reply
        ? message.keep.slice(0, 300).filter(t => typeof t === 'string' && t.length === 24) : []);
      apks.cancel(s);
      pages.cancel(s);
      if (s.upload && s.upload.id !== id && !(s.upload.id === NEW && !id)) uploads.cancel(s);
      s.review = null;
      s.wantsStream = message.stream === true;
      s.questions = message.questions === 1;
      s.selection = card && (!message.tag || message.tag === tag(card)) ? asItem(card) : null;
      s.approval = undefined;
      if (id && !s.selection) post(s, { type: 'removed', id, tag: message.tag });
      else await sync(s);
      return;
    }
    if (!validHostKey(op)) return;
    if (type === 'receipt') {
      const receipt = s.seen.get(op);
      if (!receipt || stale || s.switching || !s.device.reply || receipt.project !== s.project ||
          receipt.id !== id || receipt.tag !== message.tag) return;
      const { created } = receipt;
      const card = find(s, created || id);
      if (!card || (created ? !access(s.device).manage || card.startedAt !== receipt.launch :
          tag(card) !== receipt.tag)) return;
      post(s, { type: 'result', op, id, ok: true, created });
      return;
    }
    let sending;
    const ack = result => {
      if (result.ok && sending && s.seen.has(op)) {
        const created = result.created;
        s.seen.set(op, { ...sending, ...(created && { created, launch: find(s, created)?.startedAt }) });
      }
      post(s, { type: 'result', op, id, ...result });
    };
    const fail = err => {
      if (s.page?.op === op) pages.cancel(s);
      if (s.download?.op === op) apks.cancel(s);
      if (s.upload?.op === op) uploads.cancel(s);
      const text = String(err?.message ?? err);
      ack({ error: /\/|\\/.test(text) ? tr('Verify the original session on your Mac') : text.slice(0, 140), uncertain: !!err?.uncertain });
    };
    if (['folders', 'addProject', 'switchProject'].includes(type)) {
      if (!message.project || stale) return fail(tr('Choose a project again'));
      if (s.switching || s.creating || s.upload || busy.has(s.selection?.id)) return fail(tr('Wait for the current operation to finish'));
      if (type === 'folders') {
        try { ack({ ok: true, page: await browseFolders(context, s, message, () => online(s)) }); }
        catch (err) { fail(err); }
        return;
      }
      if (s.seen.has(op)) return fail(tr('Request processed. Check the current project.'));
      reserve(s, op);
      s.switching = op;
      try {
        const current = () => online(s) && s.switching === op;
        const { path, added } = await openProject(context, s, message, current);
        if (!current()) return;
        if (path !== s.device.scope) resetProject(s, path);
        publish(s);
        ack({ ok: true, added });
      } catch (err) { fail(err); }
      finally { if (s.switching === op) s.switching = null; }
      return;
    }
    if (stale || s.switching) return fail(tr('Project changed. Reopen the session.'));
    if (type === 'cancelHtml') {
      if (s.page?.op === op) pages.cancel(s);
      return;
    }
    if (type === 'previewHtml' || type === 'previewVideo') {
      try { await pages.read(s, message); }
      catch (err) { fail(err); }
      return;
    }
    if (type === 'cancelDownload') {
      if (s.download?.op === op) apks.cancel(s);
      return;
    }
    if (type === 'download') {
      try { await apks.read(s, message); }
      catch (err) { fail(err); }
      return;
    }
    if (type === 'cancelUpload') {
      if (s.upload?.op === op) uploads.cancel(s);
      return;
    }
    if (type === 'beginUpload' || type === 'chunk') {
      try {
        if (s.seen.has(op)) throw Error(tr('Operation completed'));
        await uploads.receive(s, message);
        post(s, { type: 'received', op, id, index: message.index, offset: message.offset });
      } catch (err) { fail(err); }
      return;
    }
    if (!['reply', 'decide', 'create', 'answer'].includes(type) && !management.has(type) && !turnActions.has(type)) return;
    if (s.seen.has(op)) return ack({ error: tr('Request processed. Check the session.'), uncertain: true });
    reserve(s, op);
    if (type === 'create') {
      if (id !== NEW || typeof message.text !== 'string' || !message.text.trim() && !message.upload)
        return fail(tr('Enter a first message or select an attachment'));
      if (s.creating) return fail(tr('The previous card is still being created'));
      sending = { id, project: s.project };
      s.creating = true;
      let upload;
      try {
        upload = uploads.take(s, message);
        const result = await startCard(context, s, message, () => online(s), upload);
        publish(s);
        ack({ ok: true, ...result });
      } catch (err) { fail(err); }
      finally {
        uploads.discard(upload);
        s.creating = false;
        context.refresh().then(tick).catch(() => {});
      }
      return;
    }
    const selection = s.selection;
    const card = selected(s, selection);
    if (!card || card.id !== id) return fail(tr('Reopen this session'));
    if (busy.has(id)) return fail(tr('Another device is busy. Try again shortly.'));
    if (type === 'answer') {
      const active = question(s, card);
      if (!active || !message.project || message.tag !== tag(card) || !selection.question ||
          selection.question !== message.token || active.form && active.token !== message.token ||
          !Array.isArray(message.answers) || !message.answers.length || message.answers.length > 8 ||
          JSON.stringify(message.answers).length > 16384) return fail(tr('Request already handled or expired'));
      busy.add(id);
      try {
        await invoke('pocket_answer', { item: asItem(card), token: selection.question, answers: message.answers });
        selection.answered = message.token;
        approvals = approvals.filter(p => p.token !== message.token);
        ack({ ok: true });
      } catch (err) { fail(err); }
      finally {
        busy.delete(id);
        selection.next = selection.nextQuestion = 0;
        // null means we have already told the phone this form is unavailable.
        // Invalidate that cache too, or a failed read of the next question
        // leaves the phone waiting indefinitely after a successful answer.
        if (selection.answered === message.token) delete selection.question;
        refresh();
      }
      return;
    }
    if (type === 'reply' || liveMessages.has(type)) sending = { id, project: s.project, tag: tag(card) };
    if (turnActions.has(type)) {
      busy.add(id);
      try {
        const result = await turns.run(s, card, message);
        if (selected(s, selection) === card) turns.publish(s, card);
        ack({ ok: true, ...result });
      } catch (err) { fail(err); }
      finally {
        busy.delete(id);
        selection.next = 0;
        publish(s);
        refresh();
      }
      return;
    }
    if (management.has(type)) {
      busy.add(id);
      try {
        const result = await manageCard(context, s, message, () => selected(s, selection));
        if (type === 'delete') sent.delete(id);
        ack({ ok: true, ...result });
      } catch (err) { fail(err); }
      finally { busy.delete(id); publish(s); }
      return;
    }
    let args, command;
    if (type === 'reply') {
      const reason = action(s, card);
      if (reason) return fail(reason);
      if (!s.selection.revision || message.revision !== s.selection.revision ||
          sent.get(id) === message.revision || typeof message.text !== 'string' || !message.text.trim() && !message.upload) {
        return fail(tr('Conversation changed or hasn’t synced. Check before sending.'));
      }
      try { args = { item: asItem(card), revision: message.revision, text: message.text, upload: uploads.take(s, message) }; }
      catch (err) { return fail(err); }
      command = 'pocket_reply';
    } else {
      const request = permission(s, card);
      if (!request || request.token !== message.token || typeof message.allow !== 'boolean') {
        return ack({ error: tr('Request already handled or expired') });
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
      fail(err);
    } finally {
      uploads.discard(args.upload);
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
      const allowed = new Map(), asking = new Map();
      for (const s of active) {
        for (const card of cards(s)) if (card.agent === 'claude' && !attached(card)) {
          if (s.device.approve) allowed.set(card.id, asItem(card));
          if (s.questions && s.device.reply) asking.set(card.id, asItem(card));
        }
      }
      if (hasBroker || allowed.size || asking.size) {
        try {
          approvals = await invoke('pocket_requests', { items: [...allowed.values()], asking: [...asking.values()] });
          hasBroker = !!(allowed.size || asking.size);
          if (warning) { warning = ''; changed(); }
        } catch {
          approvals = [];
          warning = tr('Mobile approval unavailable. Use your Mac.');
          changed();
        }
      }
      turns.pump();
      await Promise.allSettled(active.map(sync));
    } finally { checking = false; }
  }

  function add(device) {
    if (connections.has(device.room)) return;
    const s = { device, grant: device, mediaGrant: device.mediaRoots ? newId() : undefined, folderGrant: device.projectRoot ? newId() : undefined,
      projectIds: new Map(), seen: new Map(), selection: null };
    connections.set(device.room, s);
    s.conn = dial({ ...device, relay: config.relay, hostKey: config.hostKey, local: context.local,
      onState: status => {
        if (s.selection && s.device.reply) s.keep?.add(conversationTag(s.selection));
        uploads.cancel(s);
        s.folders = s.listing = s.switching = null;
        apks.cancel(s);
        pages.cancel(s);
        s.review = null;
        s.selection = null;
        s.questions = false;
        s.lastList = '';
        if (status === 'online') publish(s, true);
        changed();
      },
      onMessage: message => dispatch(s, message).catch(() => s.conn.reconnect()),
    });
  }
  function remove(device) {
    const s = connections.get(device.room);
    if (!s) return;
    uploads.cancel(s);
    apks.cancel(s);
    pages.cancel(s);
    try { post(s, { type: 'revoked' }); } catch { /* offline */ }
    turns.revoke(s);
    connections.delete(device.room);
    s.conn.stop();
    tick();
  }

  function update(device) {
    const s = connections.get(device.room);
    if (!s || s.grant.scope !== device.scope) return;
    uploads.cancel(s);
    if (!sameMediaRoots(s.grant.mediaRoots, device.mediaRoots)) {
      s.mediaGrant = device.mediaRoots ? newId() : undefined;
      if (s.page?.media) pages.cancel(s);
    }
    if (s.page && !canPreview(access(device), s.selection?.pages?.get(s.page.key))) pages.cancel(s);
    if (!access(device).download) {
      apks.cancel(s);
      s.selection?.apks?.clear();
      if (s.selection) s.selection.download = undefined;
    }
    turns.revoke(s, device);
    const rootChanged = s.grant.projectRoot !== device.projectRoot;
    if (!device.reply) {
      s.keep = undefined;
      // The client drops the form immediately. Require a fresh native read
      // before answering, even if access returns before the next tick.
      if (s.selection) {
        s.selection.question = null;
        s.selection.nextQuestion = 0;
      }
    }
    s.grant = device;
    s.switching = s.review = null;
    if (rootChanged) {
      // Two unrelated grants may both have the same last directory name.
      s.folderGrant = device.projectRoot ? newId() : undefined;
      s.folders = s.listing = null;
    }
    if (rootChanged && s.device.scope !== device.scope) resetProject(s, device.scope);
    else s.device = s.device.scope === device.scope ? device : { ...device, scope: s.device.scope };
    publish(s);
    tick();
  }
  for (const device of config.devices) add(device);
  return { add, remove, update, tick, stream, connections, get warning() { return warning; } };
}
