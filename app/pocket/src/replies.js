import { tr } from './i18n.js';
import { isPending } from './view.js';

const key = 'vimber.pocket.read.v1';
const identity = /^[A-Za-z0-9_-]{24}:[A-Za-z0-9_-]{24}$/;
const stamp = n => Number.isSafeInteger(n) && n > 0 ? n : 0;
const maximum = 1024;

// Only opaque, pairing-specific project + conversation tags and timestamps.
// Without storage the same rules apply for the life of the client.
export function readMarkers(storage) {
  const through = new Map();
  let dirty = false;
  try {
    if (storage === undefined && typeof window !== 'undefined') storage = window.localStorage;
    const saved = JSON.parse(storage?.getItem(key) || '[]');
    for (const [id, at] of saved.slice(-maximum)) {
      if (identity.test(id) && (at === 0 || stamp(at))) through.set(id, at);
    }
  } catch { /* An unavailable web view store must not block the connection. */ }
  const save = () => {
    if (!dirty) return;
    dirty = false;
    while (through.size > maximum) through.delete(through.keys().next().value);
    try {
      if (through.size) storage?.setItem(key, JSON.stringify([...through]));
      else storage?.removeItem(key);
    } catch { /* Continue in memory. */ }
  };
  function put(id, at) {
    through.delete(id);
    through.set(id, at);
    dirty = true;
  }
  function sync(msg, cards, old) {
    const { project, projects = [] } = msg;
    const visible = new Set();
    for (const card of cards) {
      const previous = old.get(card.id);
      const same = previous && previous.tag === card.tag;
      const id = project + ':' + card.tag;
      const at = stamp(card.completedAt);
      const initial = same ? previous.readThrough ?? (previous.unread ? 0 : stamp(previous.completedAt)) :
        card.unreadOnMac ? 0 : at;
      const lastRead = through.get(id) ?? initial;
      if (identity.test(id)) {
        visible.add(id);
        // Seed once from the Mac. Reading on another device after that does
        // not clear this phone's marker, including across a reconnect.
        if (!through.has(id)) put(id, lastRead);
      }
      // Older hosts have no completion timestamp. Only infer a new answer
      // from an observed transition, never a title change or initial list.
      card.readThrough = lastRead;
      card.unread = at ? at > lastRead :
        !!(same && (previous.unread || previous.status === 'working' && card.status === 'done'));
    }
    const allowed = new Set([project, ...projects.map(p => p.id)]);
    const full = msg.total === msg.cards.length && (msg.archivedTotal || 0) === (msg.archived?.length || 0);
    for (const id of through.keys()) {
      const scope = id.split(':')[0];
      if (scope === project ? full && !visible.has(id) : !msg.moreProjects && !allowed.has(scope)) {
        through.delete(id);
        dirty = true;
      }
    }
    save();
  }
  return {
    sync,
    read(project, card) {
      const id = project + ':' + card.tag;
      const at = stamp(card.completedAt);
      if (identity.test(id) && at) { put(id, at); save(); }
    },
    clear() { through.clear(); dirty = true; save(); },
  };
}

export function replyIndex(s, card) {
  if (!card?.unread || card.archived || s.id !== card.id || s.network !== 'online' ||
      !s.revision || s.problem || card.completedAt !== s.historyCompletion) return -1;
  // Old Macs did not distinguish progress from final answers. Only use
  // the legacy fallback when they also lack completion timestamps.
  let index = s.lastReply;
  if (index === undefined && !card.completedAt) {
    index = s.messages.length - 1;
    while (index >= 0 && s.messages[index].user) index--;
  }
  if (!Number.isInteger(index) || !s.messages[index] || s.messages[index].user) return -1;
  // A Stop can be observed before the log contains the new answer.
  if (card.status === 'done' && s.messages.slice(index + 1).some(m => m.user)) return -1;
  return index;
}

export function markVisibleReply(s, card, revision, index) {
  const current = s.cards.find(c => c.id === card.id);
  if (index < 0 || revision !== s.revision || current?.tag !== card.tag ||
      current?.completedAt !== card.completedAt || replyIndex(s, current) !== index) return;
  return s.cards.map(c => c === current ? { ...c, unread: false, readThrough: stamp(c.completedAt) } : c);
}

export function updateNotice(cards, old, selected) {
  const changed = cards.filter(c => {
    const before = old.get(c.id);
    if (c.archived || c.id === selected || !before || before.tag !== c.tag) return false;
    return (c.unread && (!before.unread || before.completedAt !== c.completedAt)) ||
      (isPending(c) && !isPending(before)) || (c.approval && !before.approval) ||
      (c.asking && !before.asking) ||
      (c.failedExit && !before.failedExit) || (c.queuePaused && !before.queuePaused) ||
      (before.status !== c.status && ['error', 'blocked'].includes(c.status));
  });
  if (changed.length > 1) return { batch: true, text: tr('{0} sessions updated', changed.length) };
  const item = changed[0];
  if (!item) return;
  const status = item.asking ? tr('Awaiting answer') : isPending(item) ? tr('Waiting') : item.queuePaused ? tr('Queue paused') :
    item.failedExit || ['error', 'blocked'].includes(item.status) ? tr('Failed') : tr('Reply complete');
  return { id: item.id, text: item.title + ' ' + status };
}
