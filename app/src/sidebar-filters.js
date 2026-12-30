import { tr, localize } from './i18n.js';
import { esc } from './ansi.js';
import { sessionLabels } from './agent-status.js';
import { shortcut } from './bindings/runtime.js';
import { text } from './canvas-dom.js';
import { icon } from './plugins/ui.js';

let scopes, labels;
localize(() => {
  scopes = { all: tr('All statuses'), pending: tr('Pending'), running: tr('Running'), unread: tr('Unread'), archived: tr('Archived') };
  labels = { ...scopes, ...sessionLabels };
});
const quick = ['pending', 'running'];

// Remember the content preference across launches, but not a temporary
// status query or any folds made while inspecting its results.
export function sidebarFilters(state) {
  let status = 'all', folds;
  return {
    get status() { return status; },
    get folded() { return folds ?? state.folded; },
    apply(key) {
      if (key === 'sessions') {
        state.sideSessionsOnly = !state.sideSessionsOnly && status === 'all';
        key = 'all';
      }
      if (key === status) return;
      status = key;
      folds = status === 'all' ? null : {};
    },
  };
}

// Keep the controls mounted during polling so a click, focus or an open
// dialog stays anchored while its count changes.
export function updateCounts(container, counts) {
  for (const el of container.querySelectorAll('[data-side-count]'))
    text(el, String(counts[el.dataset.sideCount] || 0));
}

export function filterBar({ status, filtered }) {
  const toggle = `<button data-side-filter="sessions" aria-pressed="${filtered}"
    title="${filtered ? tr('Show all cards') : tr('Hide notes and context. Keep archived sessions.')} · ${esc(shortcut('side.sessions'))}">
    <i>${icon('check', 12)}</i>${tr('Sessions only')}</button>`;
  const more = `aria-label="${tr('Filter by session status')}" aria-haspopup="menu" aria-controls="side-menu"
    data-side-filter="menu" title="${tr('Filter by session status · {0}', esc(shortcut('side.filter')))}"`;
  if (status !== 'all' && !quick.includes(status)) return toggle +
    `<button ${more} class="side-filter-chosen">${labels[status]} <b data-side-count="${status}"></b>${icon('down', 13)}</button>
     <button data-side-filter="all" aria-label="${tr('Clear status filter')}" title="${tr('Clear status filter')}">${icon('x', 15)}</button>`;
  return toggle + quick.map(key => {
    const hint = key === 'pending' ? tr('Waiting for a response or reporting an error') : tr('Running or starting');
    return `<button data-side-filter="${key}" aria-pressed="${key === status}"
      title="${key === status ? tr('Click again to clear the status filter') : hint + tr(', including archived sessions')}">${labels[key]} <b data-side-count="${key}"></b></button>`;
  }).join('') + `<button ${more}>${icon('filter', 17)}</button>`;
}

export function emptyFilter({ groups, status, filtered }) {
  if (!filtered || groups.length) return '';
  const only = status === 'all';
  return `<span role="status">${only ? tr('No sessions yet') : tr('No “') + labels[status] + tr('” sessions')}</span>
    <button data-side-filter="${only ? 'sessions' : 'all'}">${only ? tr('Show all cards') : tr('Clear status filter')}</button>`;
}

export function statusOptions({ counts, status }) {
  const options = items => Object.entries(items).map(([key, label]) => {
    const color = key === 'pending' ? 'waiting' : key === 'running' ? 'working' : key;
    return `<button type="button" role="menuitemradio" tabindex="-1" data-action="${key}" aria-checked="${key === status}">
      <i class="s-${color}" aria-hidden="true">●</i><span>${label}</span>${icon('check', 14)}<b data-side-count="${key}">${counts[key] || 0}</b></button>`;
  }).join('');
  return options(scopes) + `<div class="side-filter-divider" role="separator">${tr('Specific status')}</div>` + options(sessionLabels);
}
