import { tr, localize } from './i18n.js';
// Explicitly opt-in, offline example data. No WebSocket, permissions or storage.
import { blank } from './client.js';
import { markVisibleReply } from './replies.js';
import { renderReply } from './markdown.js';
import { NEW, filesIssue } from '../../src/mobile/attachments.js';
import { mobileTitle } from '../../src/mobile/title.js';
import { canSteer } from '../../src/mobile/turn-actions.js';
const minutesAgo = n => Date.now() - n * 60000;
let folders;
localize(() => {
  folders = [
    ['root', tr('Development'), null], ['diary', tr('Travel Journal'), 'root'], ['photos', tr('Trip Photos'), 'root'],
    ['lab', tr('Lab'), 'root'], ['weather', tr('Trail Weather'), 'lab'], ['atlas', tr('Sketch Maps'), 'lab'],
  ].map(([id, name, parent]) => ({ id, name, parent }));
});
function demoFolder(id) {
  const folder = folders.find(f => f.id === id);
  if (!folder) throw Error(tr('Choose a sample folder'));
  return { ...folder, location: folder.parent ? demoFolder(folder.parent).location + '/' + folder.name : folder.name };
}
let sample, conversations, sampleForm;
localize(() => {
  const choices = (...labels) => labels.map(label => ({ label }));
  sampleForm = { token: 'trip-card', remaining: 2, questions: [
    { title: tr('How should we arrange the trip?'), multi: false, custom: true,
      choices: choices(tr('Day by day'), tr('Show the map first')) },
    { title: tr('Which details should appear on each card?'), multi: true, custom: true,
      choices: choices(tr('Weather'), tr('Transport'), tr('Budget')) },
  ] };
  sample = [
    ['claude', tr('Fix calendar dates across time zones'), 'waiting', 'fix/calendar', 0, tr('Date conversion updated. Confirm to run regression tests.')],
    ['codex', tr('Load homepage images faster'), 'working', 'perf/home', 2, tr('Checking initial rendering on small screens.')],
    ['pi', tr('Prepare release notes'), 'done', 'release/v1.8', 8, tr('Summarized three features and two fixes.')],
    ['droid', tr('Offline map cache strategy'), 'done', 'feat/offline', 23, tr('Added a fallback for expired cache entries.')],
    ['codex', tr('Keyboard shortcuts for search'), 'idle', 'main', 64, tr('We can continue discussing keyboard controls.')],
    ['claude', tr('Sync bookmark order'), 'saved', 'feat/sync', 142, tr('Turn saved. Resume on your Mac.')],
    ['grok', tr('Check route export'), 'error', 'fix/routes', 165, tr('Check the network or proxy on your Mac, then retry in Grok.')],
    ['claude', tr('Design a trip card'), 'waiting', 'feat/trip-card', 4, tr('Two questions about the layout and details.')],
  ];
  conversations = [
    [tr('My overnight flight from Tokyo to Shanghai appears a day early in the calendar. Can you check?'), tr('The calendar converted times to UTC before taking the date, so 1 am in Tokyo counted as the previous day.\n\nI now use the **destination time zone** and added two tests.\n\n- Arrival at local midnight\n- A trip between cities on the day daylight saving time changes'), tr('Run the calendar tests again.'), tr('I’ll run only the calendar module tests. Please confirm the command below.')],
    [tr('The homepage cover image loads slowly on the subway. Can you check?'), tr('I separated list thumbnails from full-size images. The first screen loads smaller images, then fetches items just before they scroll into view.\n\nChecking initial rendering on small screens.')],
    [tr('Write a short update for our users.'), tr('## Release notes for 1.8\n\n- View trips in local time.\n- See remaining storage for offline maps.\n- Drag bookmarks to reorder them.\n\nWe also fixed overnight dates and keyboard overlap on small screens.')],
    [tr('Can I still see maps offline?'), tr('Downloaded areas are available offline. The cache works in three steps.\n\n1. Read local tiles first.\n2. Keep the last version after expiry.\n3. Refresh after reconnecting.\n\n```ts\nconst tile = await cache.read(id)\nreturn tile ?? placeholder\n```')],
    [tr('Can I search with an external keyboard?'), tr('Yes. Use `⌘ K` to search, `Esc` to go back and the arrow keys to choose a result.\n\nSee the [keyboard guide](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/).')],
    [tr('How should we resolve conflicts when syncing bookmarks across devices?'), tr('I saved a proposal to merge the order by modification time. We can continue here.')],
    [tr('Why is my exported route missing the last stop?')],
    [tr('I want to share a short itinerary with friends.'), tr('Let’s pick a layout and decide what to include on each card.')],
  ];
});
export function demoClient(update, exit) {
  const cards = sample.map(([agent, title, status, branch, age, preview], i) => ({
    id: 'demo-' + i, agent, title, status, branch, at: minutesAgo(age), approval: i === 0, steer: canSteer(agent),
    unread: status === 'done', connectionFailed: status === 'error',
    asking: i === 7, reason: i === 0 || i === 7 ? tr('Waiting') : i === 1 ? tr('Waiting for this reply to finish') :
      i === 5 ? tr('Resume this session on your Mac') : status === 'error' ? preview : '', preview,
  }));
  const history = new Map(cards.map((card, i) => [card.id, conversations[i].map((text, j, a) =>
    ({ user: j % 2 === 0, text, time: new Date(card.at - (a.length - j - 1) * 60000).toISOString() }))]));
  const notes = { link: 'release-notes.html', key: 'demo-notes' };
  history.get('demo-2')[1].pages = [notes];
  let s = { ...blank(), demo: true, stage: 'sessions', network: 'online', name: 'MacBook Pro',
    workspace: tr('Travel Journal'), turnControls: true, permissions: { reply: true, interrupt: true, approve: true, manage: true, upload: true, download: true, html: true, images: true, erase: true },
    features: 3, project: 'diary', projectRoot: tr('Development'), projects: [demoFolder('diary')],
    agents: ['codex', 'claude', 'pi', 'droid'], cards: [...cards].sort((a, b) => b.at - a.at), total: cards.length,
    previews: Object.fromEntries(cards.map(c => [c.id, c.preview])) };
  const timers = new Set(), streams = new Map(), parked = new Map();
  const queues = new Map(), active = new Map();
  let seq = 0;
  for (const card of cards) if (['working', 'waiting'].includes(card.status)) card.eraseReason = tr('Wait for this turn to finish before deleting');
  function delay(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
  }
  const change = delta => { s = { ...s, ...delta }; update(s); };
  function changeCard(id, delta) {
    for (const view of [s, ...parked.values()]) {
      if (!view.cards.some(c => c.id === id)) continue;
      if (view === s) change(delta(s));
      else Object.assign(view, delta(view));
      return;
    }
  }
  function select(id) {
    const card = s.cards.find(c => c.id === id);
    if (id && id !== NEW && !card) return;
    const request = card?.approval && !card.archived ? { token: 'sample', command: 'npm test -- calendar', remaining: null } : null;
    const question = card?.asking && !card.archived ? sampleForm : null;
    change({ id, question, turn: id && (active.get(id) || id), queue: queues.get(id) || null, messages: history.get(id) || [], request, revision: id ? 'example' : null, notice: null,
      stream: streams.get(id) || '', page: null, deleteReview: null });
  }
  function add(id, user, text, attachments = [], apks) {
    history.set(id, [...history.get(id), { user, text, attachments, apks, time: new Date().toISOString() }]);
    changeCard(id, view => ({ previews: { ...view.previews, [id]: text }, ...(id === s.id ? { messages: history.get(id) } : {}) }));
  }
  function queueFor(id, items, reason = '') {
    const queue = items.length ? { items, reason } : null;
    if (queue) queues.set(id, queue); else queues.delete(id);
    changeCard(id, view => ({ cards: view.cards.map(c => c.id === id ? { ...c, queued: items.length, queuePaused: !!reason, manualReply: !!reason } : c),
      ...(s.id === id ? { queue } : {}) }));
  }
  function next(id) {
    const q = queues.get(id);
    if (!q || q.reason) return;
    const [item, ...rest] = q.items;
    queueFor(id, rest);
    add(id, true, item.text, item.attachments);
    reply(id, tr('Demo reply to your queued message.'));
  }
  function control(type, key, recover) {
    const id = s.id, card = s.cards.find(c => c.id === id), q = queues.get(id);
    if (!card || card.archived) return false;
    if (type === 'unqueue') {
      const item = q?.items.find(i => i.key === key);
      if (!item) return false;
      if (recover) change({ drafts: { ...s.drafts, [id]: [s.drafts[id], item.text].filter(Boolean).join('\n') } });
      queueFor(id, q.items.filter(i => i !== item), q.reason);
      return true;
    }
    if (type === 'resumeQueue' && q?.reason) {
      queueFor(id, q.items);
      if (card.status !== 'working') next(id);
      return true;
    }
    if (card.status !== 'working') return false;
    if (type === 'pause') {
      active.delete(id);
      streams.delete(id);
      if (q) queueFor(id, q.items, tr('Queue paused'));
      change({ stream: '', cards: s.cards.map(c => c.id === id ? { ...c, status: 'interrupted', reason: '', eraseReason: '' } : c),
        notice: { id, turnAction: true, text: tr('Reply stopped. Your draft is unchanged.') } });
      return true;
    }
    const text = s.drafts[id]?.trim() || '';
    const attachments = (s.attachments[id] || []).slice();
    if (!text && !attachments.length) return false;
    if (type === 'queue') {
      if (q?.items.length >= 5 || q?.reason) return false;
      queueFor(id, [...(q?.items || []), { text, attachments, files: attachments.length, key: String(++seq) }]);
      if (!active.has(id)) {
        const token = 'sample' + (++seq);
        active.set(id, token);
        delay(() => {
          if (active.get(id) !== token) return;
          active.delete(id);
          changeCard(id, view => ({ cards: view.cards.map(c => c.id !== id ? c :
            { ...c, status: 'done', unread: true, reason: '', eraseReason: '' }) }));
          next(id);
        }, 15000);
      }
    } else if (type === 'steer' && card.steer || type === 'now') {
      streams.delete(id);
      add(id, true, text, attachments);
      change({ stream: '', notice: { id, turnAction: true, text: type === 'steer' ? tr('Sent to the running task') : tr('Stopped and sent') } });
      if (q) queueFor(id, q.items, q.reason);
      reply(id, tr('Demo reply to your immediate message.'));
    } else return false;
    change({ drafts: { ...s.drafts, [id]: '' }, attachments: { ...s.attachments, [id]: [] } });
    return true;
  }
  function reply(id, answer, apks) {
    const token = 'turn' + (++seq);
    active.set(id, token);
    if (s.id === id) change({ turn: token });
    const status = (state, reason = '') => changeCard(id, view => ({ cards: view.cards.map(c => c.id !== id ? c :
      { ...c, status: state, unread: state === 'done' || c.unread, at: Date.now(), reason, approval: false,
        eraseReason: reason && tr('Wait for this turn to finish before deleting') }) }));
    status('working', tr('Waiting for this reply to finish'));
    for (let n = 1; n < 9; n++) delay(() => {
      if (active.get(id) !== token) return;
      const stream = answer.slice(0, Math.ceil(answer.length * n / 9));
      streams.set(id, stream);
      if (s.id === id) change({ stream });
    }, n * 240);
    delay(() => {
      if (active.get(id) !== token) return;
      active.delete(id);
      streams.delete(id);
      if (s.id === id) change({ stream: '' });
      add(id, false, answer, [], apks);
      status('done');
      next(id);
      if (s.id !== id && s.cards.some(c => c.id === id)) change({ notice: { id, text: tr('Demo reply received') } });
    }, 2160);
  }
  // Localize the built-in examples by ID. Keep the active project, user
  // messages, drafts, new cards and transfers intact across language changes.
  function refreshExamples() {
    for (const view of [s, ...parked.values()]) {
      view.previews = { ...view.previews };
      view.cards = view.cards.map(card => {
        if (!card.id.startsWith('demo-')) return card;
        const i = Number(card.id.slice(5));
        const initial = conversations[i];
        const messages = history.get(card.id);
        history.set(card.id, messages.map((m, j) => j < initial.length ? { ...m, text: initial[j] } : m));
        const preview = sample[i][5];
        if (messages.length === initial.length) view.previews[card.id] = preview;
        return { ...card, preview, title: sample[i][1], ...(card.connectionFailed && { reason: preview }) };
      });
    }
    change({ workspace: demoFolder(s.project).name, projects: s.projects.map(p => demoFolder(p.id)),
      projectRoot: demoFolder('root').name, messages: history.get(s.id) || [], question: s.question && sampleForm });
  }
  let unsubscribe;
  return {
    get state() { return s; }, control, start() { unsubscribe ??= localize(refreshExamples); }, select,
    readReply(card, revision, index) {
      const cards = markVisibleReply(s, card, revision, index);
      if (cards) change({ cards });
    },
    close() { unsubscribe?.(); unsubscribe = null; for (const id of timers) clearTimeout(id); },
    remove() { this.close(); exit(); },
    dismiss() { change({ notice: null }); }, refresh() { select(s.id); },
    preview(file) {
      if (file !== notes || s.id !== 'demo-2') return;
      const title = tr('Travel Journal');
      const html = `<title>${title} · 1.8</title><style>
        body{margin:0 auto;max-width:40rem;padding:9vw 6vw;background:#faf8ef;color:#18342c}
        header{font-size:1.1em;font-weight:650;color:#167459;border-bottom:1px solid #c9d5c8;padding-bottom:1em}
        h2{font:700 2em/1.24 system-ui;letter-spacing:-.03em;margin:1em 0 .6em}
        ul{list-style:none;padding:0}li{padding:1em;margin:.6em 0;background:#e2ecdf;border-radius:14px}
        p{color:#4b6056}</style><header>${title}</header>${renderReply(conversations[2][1])}`;
      change({ page: { op: ++seq, file, stage: 'ready', html, images: [] } });
    },
    closePreview() { change({ page: null }); },
    retry() { change({ network: 'online' }); },
    async browse(folder, query = '') {
      const page = demoFolder(folder || 'root');
      const items = folders.filter(f => f.parent === page.id && f.name.includes(query));
      return { ...page, items, offset: 0, total: items.length, existing: s.projects.some(p => p.id === page.id) };
    },
    async openProject({ folder, target }) {
      const project = demoFolder(folder || target);
      const added = !s.projects.some(p => p.id === project.id);
      const { cards, drafts, attachments, previews, total, archivedTotal, newAgent } = s;
      parked.set(s.project, { cards, drafts, attachments, previews, total, archivedTotal, newAgent });
      const view = parked.get(project.id) || { cards: [], drafts: {}, attachments: {}, previews: {}, total: 0, archivedTotal: 0, newAgent: null };
      parked.delete(project.id);
      change({ ...view, id: null, turn: null, queue: null, request: null, question: null, messages: [], revision: null, stream: '', deleteReview: null,
        workspace: project.name, project: project.id, projects: added ? [...s.projects, project] : s.projects,
        notice: { text: (added ? `${tr('Added')} ` : `${tr('Opened')} `) + project.name } });
    },
    begin(agent) {
      if (!s.agents.includes(agent)) return;
      change({ newAgent: agent });
      select(NEW);
    },
    attach(files, id) {
      if (id !== s.id) return tr('Choose the current session');
      const error = files.length && filesIssue(files);
      if (error) return error;
      change({ attachments: { ...s.attachments, [id]: files } });
      return '';
    },
    cancelReview() { change({ deleteReview: null }); },
    manage(type, token) {
      const card = s.cards.find(c => c.id === s.id);
      if (!card) return false;
      const { id } = card;
      if (type === 'prepareDelete' && !card.eraseReason) {
        change({ deleteReview: { id, token: String(++seq) } });
        return true;
      }
      const drafts = { ...s.drafts }, attachments = { ...s.attachments };
      let cards;
      if (type === 'delete') {
        if (card.eraseReason || !token || token !== s.deleteReview?.token) return false;
        cards = s.cards.filter(c => c !== card);
        delete drafts[id];
        delete attachments[id];
      } else if (['archive', 'restore'].includes(type)) {
        cards = s.cards.map(c => c !== card ? c : { ...c, archived: type === 'archive' });
      } else return false;
      if (queues.has(id)) { queues.delete(id); cards = cards.map(c => c.id === id ? { ...c, queued: 0 } : c); }
      const archivedTotal = cards.filter(c => c.archived).length;
      change({ cards, drafts, attachments, archivedTotal, total: cards.length - archivedTotal, deleteReview: null });
      select(type === 'restore' ? id : null);
      change({ notice: { text: { archive: tr('Demo session archived'), restore: tr('Demo session restored'), delete: tr('Demo card deleted') }[type] } });
      return true;
    },
    draft(text) { change({ drafts: { ...s.drafts, [s.id]: text } }); },
    send() {
      const key = s.id;
      const files = (s.attachments[key] || []).slice();
      const text = s.drafts[key]?.trim() || '';
      const current = s.cards.find(c => c.id === key);
      if (queues.has(key) && !current?.manualReply || (!text && !files.length) || current?.reason || current?.archived || !current && key !== NEW) return false;
      if (key === NEW) {
        const fresh = { id: 'new-' + (++seq), agent: s.newAgent, title: mobileTitle(text).slice(0, 60) || files[0].name,
          status: 'idle', at: Date.now(), branch: 'main', steer: canSteer(s.newAgent) };
        history.set(fresh.id, []);
        change({ cards: [fresh, ...s.cards], total: s.total + 1 });
        select(fresh.id);
      }
      add(s.id, true, text, files);
      change({ drafts: { ...s.drafts, [key]: '' }, attachments: { ...s.attachments, [key]: [] } });
      if (/安装包|\bapk\b/i.test(text)) {
        reply(s.id, tr('Once you connect a Mac and allow downloads, APKs shared by agents appear below their replies.'), [
          { name: tr('Travel-Journal-1.8.0.apk'), size: 13677284, issue: tr('Offline demo. No APK is included.') },
        ]);
        return true;
      }
      reply(s.id, files.length ? tr('Attachments in this demo · **{0}**. File contents stayed on this device.\n\nConnect your Mac to ask an agent to read files or analyze images.', files.length) :
        tr('This is an **offline demo** reply. Connect your Mac to continue the same session.\n\nTry opening the [keyboard guide](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/).'));
      return true;
    },
    answer(token, answers) {
      if (!s.question || s.question.token !== token || answers.length !== s.question.questions.length) return false;
      const id = s.id;
      const values = answers.map(({ picks, text }, i) => {
        const q = s.question.questions[i];
        if (!picks.length) return text?.trim();
        if (!q.multi && picks.length > 1 || picks.some(j => !q.choices[j])) return;
        return picks.map(j => q.choices[j].label).join(', ');
      });
      if (!values.every(Boolean)) return false;
      change({ question: null, cards: s.cards.map(c => c.id === id ? { ...c, asking: false } : c),
        notice: { id, text: tr('Answer submitted') } });
      add(id, true, values.join('\n'));
      reply(id, tr('Demo complete. Your trip card uses these answers only on this device.'));
      return true;
    },
    decide(token, allow) {
      if (!s.request || s.request.token !== token) return false;
      const id = s.id;
      change({ request: null });
      reply(id, allow ? tr('Demo complete. Both date tests passed.') : tr('Request canceled. No command was run.'));
      return true;
    },
  };
}
