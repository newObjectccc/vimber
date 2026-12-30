import { tr } from './i18n.js';

// One timestamp per card, not a counter per poll. An unread reply can still
// be waiting when another turn starts, or after the terminal goes to sleep.
const timestamp = at => Number.isSafeInteger(at) && at > 0 && at <= 8.64e15;
export const replyCompletedAt = c => c && !c.kind && timestamp(c.completedAt) ? c.completedAt : undefined;
export function hasUnread(c) {
  const at = replyCompletedAt(c);
  return at !== undefined && at > (c.readThrough || 0);
}

// Old layouts have no read history. Suppress replayed completions, even if
// finding the log takes several polls. A previously active turn can finish
// while Vimber is closed and should still be reported on launch.
export function restoreReplies(cards, now = Date.now()) {
  for (const c of cards) {
    if (c.kind || c.readThrough || c.completedAt) continue;
    if (c.lastStatus === 'done' || (!c.lastStatus && (c.sid || c.startedAt))) c.readThrough = now;
  }
}

export function observeTurn(c, status, eventAt, now) {
  if (status === 'done') {
    // A Stop / task_complete can replace the previous one between two polls.
    // Without a timestamp only a transition gives us a useful approximation.
    const changed = c.lastStatus && c.lastStatus !== 'done';
    const at = timestamp(eventAt) ? eventAt : changed ? now : 0;
    if (at >= (c.startedAt || 0) && at > (c.completedAt || 0)) c.completedAt = at;
  }
  c.lastStatus = status;
}

export function markRead(c, now = Date.now()) {
  // A user can read the terminal before the next poll sees the Stop event.
  if (!c.kind && (!c.planned || c.completedAt)) c.readThrough = Math.max(c.readThrough || 0, c.completedAt || 0, now);
}

export function age(at, now = Date.now()) {
  const min = Math.floor((now - (at || now)) / 60000);
  return min < 1 ? tr('Just now') : min < 60 ? tr('{0}m ago', min) : min < 1440 ? tr('{0}h ago', Math.floor(min / 60)) : tr('{0}d ago', Math.floor(min / 1440));
}

export function replyLabel(c, status, now = Date.now()) {
  if (hasUnread(c)) return tr('Unread · {0}', age(c.completedAt, now));
  return status === 'done' && timestamp(c.completedAt) ? age(c.completedAt, now) : '';
}
