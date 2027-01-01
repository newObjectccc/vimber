import { tr, localize, language } from './i18n.js';
import { NEW } from '../../src/mobile/attachments.js';

export const names = { claude: 'Claude', codex: 'Codex', droid: 'Droid', pi: 'Pi', grok: 'Grok' };
export let labels;
localize(() => {
  labels = {
    waiting: tr('Pending'), working: tr('Running'), done: tr('Complete'), error: tr('Failed'), idle: tr('Idle'),
    blocked: tr('Failed to start'), saved: tr('Asleep'), exited: tr('Exited'), interrupted: tr('Interrupted'), starting: tr('Starting'),
  };
});
export function statusText(card) {
  if (card.asking) return tr('Awaiting answer');
  if (card.approval) return tr('Awaiting approval');
  if (card.status === 'working' && card.networkRetry) return tr('Reconnecting');
  if (card.status === 'error' && card.connectionFailed) return tr('Connection failed');
  return labels[card.status] || tr('Syncing');
}
export const isPending = c => !!(c.asking || c.approval || c.needsMac || c.status === 'waiting');
export const hasIssue = (s, c) => !!(c.status === 'error' || c.status === 'blocked' || c.failedExit ||
  c.queuePaused || s.issues?.[c.id]?.uncertain);
export function actionLabel(card) {
  if (card.asking) return tr('View question');
  if (card.approval) return tr('Approve on phone');
  if (isPending(card)) return tr('Handle on Mac');
  if (card.failedExit) return tr('Unexpected exit');
  return statusText(card);
}
export let filters;
localize(() => {
  filters = { all: tr('All sessions'), waiting: tr('Pending'), unread: tr('Unread'), issues: tr('Issues'),
    working: tr('Running'), drafts: tr('Has draft'), archived: tr('Archived') };
});
export const hasDraft = (s, id) => !!(s.drafts[id]?.trim() || s.attachments?.[id]?.length);
export const downloadHint = s => s.download?.stage === 'ready' ? tr('Save or discard the downloaded APK first.') :
  s.download?.stage === 'saving' ? tr('Saving APK.') :
    s.download?.stage === 'receiving' ? tr('Finish or cancel the APK download first.') : '';
export const selectedCard = s => s.id === NEW && s.newAgent && s.permissions.manage
  ? { id: NEW, agent: s.newAgent, title: tr('New session'), fresh: true }
  : s.cards.find(c => c.id === s.id);
export const grantHelp = (s, label) => s.features < 2 ? tr('Update Vimber on your Mac first.') :
  tr('On your Mac, open Mobile at the bottom right. Select Permissions next to this device, enable “{0}” and save.', label);

export function timeOf(at) {
  const d = new Date(at);
  if (!at || !Number.isFinite(d.valueOf())) return '';
  const clock = d.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return new Date().toDateString() === d.toDateString() ? clock : tr('{0}/{1} {2}', d.getMonth()+1, d.getDate(), clock);
}

export function relative(at, now) {
  const date = new Date(at);
  if (!at || !Number.isFinite(date.valueOf())) return '';
  const minutes = Math.floor((now - date) / 60000);
  if (minutes < 1) return tr('Just now');
  if (minutes < 60) return tr('{0} min', minutes);
  if (minutes < 1440) return tr('{0} hr', Math.floor(minutes / 60));
  if (minutes < 10080) return tr('{0}d', Math.floor(minutes / 1440));
  return tr('{0}/{1}', date.getMonth() + 1, date.getDate());
}

// A missing branch (detached checkout or non-Git folder) is distinct from all.
export function filterCards(s, { query = '', status = 'all', branch = null, agent = null } = {}) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return s.cards.filter(c => {
    if (!!c.archived !== (status === 'archived')) return false;
    if (branch !== null && (c.branch || '') !== branch) return false;
    if (agent && c.agent !== agent) return false;
    if (status === 'drafts' && !hasDraft(s, c.id)) return false;
    if (status === 'waiting' && !isPending(c)) return false;
    if (status === 'unread' && !c.unread) return false;
    if (status === 'issues' && !hasIssue(s, c)) return false;
    if (status === 'working' && !['working', 'starting'].includes(c.status)) return false;
    if (!terms.length) return true;
    const fields = [c.title, c.originalTitle, names[c.agent], c.branch, statusText(c), actionLabel(c),
      c.unread ? filters.unread : '', s.previews[c.id]].join(' ').toLowerCase();
    return terms.every(term => fields.includes(term));
  });
}

// Mirror the Mac's text-only input rules so a rejected draft can be fixed
// before an operation begins. The desktop still validates on every delivery.
export function draftIssue(draft) {
  const text = draft.trim();
  if (new TextEncoder().encode(text).length > 8192) return tr('Message exceeds 8 KiB. Send it in parts.');
  if (/^[\/!@>]|^-(?! )/.test(text)) return tr('The first characters may trigger a CLI command. Edit the message or send it on your Mac.');
  if (/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(text)) return tr('Remove tabs or control characters first');
  return '';
}

export function insertText(draft, start, end, kind, reply = '') {
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const prefix = before && !before.endsWith('\n') ? before + '\n' : before;
  if (kind === 'apk') {
    const request = tr('Place the Android APK in the current project. In your final reply, put the relative APK path in backticks so Pocket can show a download button.');
    const rest = draft.slice(start);
    return { text: prefix + request + (rest && !rest.startsWith('\n') ? '\n' : '') + rest, caret: prefix.length + request.length };
  }
  if (kind === 'code') {
    const code = draft.slice(start, end);
    return { text: prefix + '```\n' + code + '\n```\n' + after, caret: prefix.length + 4 + code.length };
  }
  // Quoting should never replace any of the user's existing words.
  const quote = `${tr('“{0}”', reply.trim().replace(/\t/g, '  '))}
`;
  return { text: prefix + quote + draft.slice(start), caret: prefix.length + quote.length };
}
