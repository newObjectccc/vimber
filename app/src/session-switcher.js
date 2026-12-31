import { commandKey, onlyCommand } from './platform.js';
import { tr, localize } from './i18n.js';
import { esc } from './ansi.js';
import { keymap, shortcut, keyHint } from './bindings/runtime.js';
import { ariaKeys } from './bindings/notation.js';
import { cardTitles } from './canvas.js';
import { agentName, html, questionLabel, text } from './canvas-dom.js';
import { isRunning, needsAttention, sessionLabels, unstarted } from './agent-status.js';
import { hasUnread, replyLabel } from './replies.js';
import { icon } from './plugins/ui.js';

let filters;
localize(() => {
  filters = { all: tr('All'), pending: tr('Pending'), running: tr('Running'), unread: tr('Unread'), archived: tr('Archived') };
});
const fold = s => s.normalize('NFKC').toLowerCase();

// Only build searchable metadata when the finder is visible. The title bar
// and the picker use the same snapshot, including live terminals on the shelf.
export function sessionIndex(state, host, expanded) {
  const counts = { all: 0, pending: 0, running: 0, unread: 0, archived: 0 }, rows = [];
  const currentId = expanded && host.current();
  const projects = new Map(state.workspaces.map(w => [w.path, w.name]));
  const names = new Set(), duplicate = new Set();
  if (expanded) for (const name of projects.values()) {
    if (names.has(name)) duplicate.add(name);
    names.add(name);
  }
  for (const list of [state.cards, state.archive]) {
    const archived = list === state.archive, titleOf = expanded && cardTitles(list);
    for (const c of list) {
      if (c.kind || !projects.has(c.ws)) continue;
      const status = host.statusOf(c), snap = host.snaps.get(c.id);
      const pending = needsAttention(status, snap);
      const running = isRunning(status), unread = hasUnread(c);
      counts.all++;
      if (pending) counts.pending++;
      if (running) counts.running++;
      if (unread) counts.unread++;
      if (archived) counts.archived++;
      if (!expanded) continue;
      const name = projects.get(c.ws), path = host.tilde(c.ws);
      const project = duplicate.has(name) ? path : name;
      const title = titleOf(c) || tr('Untitled session');
      const phase = ((pending || status === 'working') && host.details.get(c.id)) ||
        (status === 'saved' && unstarted(c) ? tr('Unstarted') : sessionLabels[status] || status);
      const detail = snap?.pendingQuestions ? questionLabel(snap.pendingQuestions) + ' · ' + phase : phase;
      const current = currentId === c.id;
      const rank = pending ? 0 : running ? 1 : archived ? 4 : current ? 2 : 3;
      const activity = snap?.activity || c.archivedAt || c.startedAt || 0;
      const keywords = fold([title, name, path, c.ws, c.agent, c.branch, status, detail,
        pending && filters.pending, running && filters.running, unread && filters.unread, archived && filters.archived].filter(Boolean).join(' '));
      rows.push({ id: c.id, ws: c.ws, agent: c.agent, sid: c.sid, branch: c.branch, title, project, path,
        current, pending, running, unread, reply: replyLabel(c, status), archived, status, detail, rank, activity, keywords });
    }
  }
  rows.sort((a, b) => a.rank - b.rank || b.activity - a.activity);
  return { counts, rows };
}

export function matches(rows, filter, query) {
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  return rows.filter(row => (filter === 'all' || row[filter]) && words.every(word => row.keywords.includes(word)));
}

// The poll can reorder a list or remove its selected row while Enter is
// being pressed. Never transfer a pending choice to the next numeric index.
export function resolveChoice(rows, selected) {
  return selected && rows.find(row => row.id === selected.id && row.ws === selected.ws &&
    row.agent === selected.agent && row.archived === selected.archived && (!selected.sid || row.sid === selected.sid));
}

function option(row, index) {
  const subtitle = [row.project, row.branch].filter(Boolean).join(' · ');
  return `<div role="option" id="session-result-${index}" data-session="${esc(row.id)}" aria-selected="false"
    title="${esc(row.title + ' · ' + row.path + (row.branch ? ' · ' + row.branch : ''))}">
    <span class="sf-copy"><span class="sf-name"><strong>${esc(row.title)}</strong>${row.current ? `<small>${tr('Current')}</small>` : ''}${row.archived ? `<small>${tr('Archived')}</small>` : ''}</span>
    <span class="sf-project">${esc(subtitle)}</span></span>${agentName(row)}
    <span class="sf-status ${row.pending ? 'pending' : row.running ? 'running' : ''}">${esc(row.detail)}${row.reply ? `<small class="${row.unread ? 's-unread' : ''}">${esc(row.reply)}</small>` : ''}</span>
  </div>`;
}

export function createSessionSwitcher(strip, dialog, host) {
  const popup = 'aria-haspopup="dialog" aria-controls="session-finder"';
  let side, triggers, input, list, tabs, empty, hint, action;
  localize(() => {
    strip.innerHTML = `<div class="ss-left">
      <button id="ss-side" aria-controls="side" disabled>${icon('sidebar', 17)}</button>
      <button data-scope="all" title="${tr('Sessions across all projects, including archived ones')}" ${popup} disabled>${tr('Sessions')} <b>0</b> ${icon('down', 13)}</button>
      </div>
      <button id="ss-search" data-scope="all" aria-label="${tr('Search sessions')}" aria-keyshortcuts="Meta+k" ${popup} disabled>
        ${icon('search', 14)}<span>${tr('Search sessions')}<span class="ss-more">${tr(', projects or agents')}</span></span><kbd>⌘K</kbd>
      </button>
      <div class="ss-right">
      <button data-scope="pending" title="${tr('Sessions with unanswered questions, requests for input or errors')}" ${popup} disabled>${tr('Pending')} <b>0</b></button>
      <button data-scope="running" title="${tr('Running or starting sessions')}" ${popup} disabled>${tr('Running')} <b>0</b></button>
      <button data-scope="unread" title="${tr('Sessions with unread replies')}" ${popup} disabled>${tr('Unread')} <b>0</b></button>
      </div>`;
    dialog.innerHTML = `<div class="sf-head">${icon('search', 19)}
        <input id="sf-query" type="text" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="off"
          placeholder="${tr('Search sessions, projects, agents or branches')}" aria-label="${tr('Search sessions')}" autofocus
          role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="sf-list">
        <button data-action="clear" aria-label="${tr('Clear search field')}" hidden>${icon('x')}</button>
        <button data-action="close" aria-label="${tr('Close search')}">Esc</button>
      </div>
      <div class="sf-filters" role="group" aria-label="${tr('Filter sessions')}">${Object.entries(filters).map(([key, label]) =>
        `<button data-filter="${key}">${label} <b></b></button>`).join('')}</div>
      <div id="sf-list" role="listbox" aria-label="${tr('Session results')}"></div>
      <div class="sf-empty" hidden><strong></strong><button data-action="reset">${tr('View all sessions')}</button></div>
      <div class="sf-foot"><span role="status"></span>
        <button data-action="locate">${tr('Locate on canvas')} <kbd>⌘↵</kbd></button>
        <button data-action="read">${tr('Open read-only view')} <kbd>↵</kbd></button>
      </div>`;

    side = strip.querySelector('#ss-side');
    triggers = [...strip.querySelectorAll('[data-scope]')];
    input = dialog.querySelector('input');
    list = dialog.querySelector('#sf-list');
    tabs = [...dialog.querySelectorAll('[data-filter]')];
    empty = dialog.querySelector('.sf-empty');
    hint = dialog.querySelector('[role=status]');
    action = key => dialog.querySelector(`[data-action="${key}"]`);
    input.oninput = () => filter(scope);
  });
  let scope, snapshot, results, selected, stale, previous;
  // A plugin can render its next panel just before its action settles.
  // Check short-lived activity at activation time, not on the polling clock.
  const canOpen = () => host.available() && !host.busy();

  function select(row, reveal = false) {
    selected = row;
    const target = row && list.children[results.indexOf(row)];
    const old = list.querySelector('[aria-selected=true]');
    if (old && old !== target) old.setAttribute('aria-selected', 'false');
    if (target) {
      if (old !== target) {
        target.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', target.id);
      }
      if (reveal) target.scrollIntoView({ block:'nearest' });
    } else input.removeAttribute('aria-activedescendant');
    action('read').disabled = !row;
    action('locate').disabled = !row || row.archived;
    text(hint, stale && results.length ? tr('Status changed. Choose again.') :
      row?.archived ? tr('Archived · Read only') : results.length ? tr('{0} {1} select · {2} sessions', shortcut('finder.up'), shortcut('finder.down'), results.length) : shortcut('finder.cancel') + ` ${tr('Back')}`);
  }

  function paint(index, reset = false) {
    snapshot = index;
    const { counts, rows } = index;
    const query = input.value.trim();
    const found = query ? matches(rows, 'all', query) : rows;
    for (const button of tabs) {
      const filter = button.dataset.filter;
      button.setAttribute('aria-pressed', String(filter === scope));
      const count = !query ? counts[filter] : filter === 'all' ? found.length : found.filter(r => r[filter]).length;
      text(button.querySelector('b'), String(count));
    }
    action('clear').hidden = !input.value;
    const next = scope === 'all' ? found.slice() : found.filter(r => r[scope]);
    if (reset) { selected = null; stale = false; }
    else {
      // Keep rows under the pointer while a background poll updates statuses.
      // A new query or filter ranks by urgency and activity again.
      const position = new Map(results.map((r,i) => [r.id,i]));
      next.sort((a,b) => (position.get(a.id) ?? results.length) - (position.get(b.id) ?? results.length));
    }
    results = next;
    const markup = results.map(option).join('');
    if (reset || markup !== list.html) {
      const scroll = reset ? 0 : list.scrollTop;
      html(list, markup);
      list.scrollTop = scroll;
    }
    empty.hidden = !!results.length;
    if (!results.length) {
      const intro = host.state.ws ? tr('Press o on the canvas to start a session') : tr('Use :add to add your first project');
      text(empty.querySelector('strong'), !counts.all ? intro : query ? tr('No matching sessions') :
        scope === 'pending' ? tr('No sessions need attention') : scope === 'running' ? tr('No sessions running') :
        scope === 'unread' ? tr('No unread replies') : tr('No archived sessions'));
      action('reset').hidden = !counts.all;
      text(action('reset'), query && found.length ? tr('Show {0} results in all sessions', found.length) : tr('View all sessions'));
    }
    const choice = resolveChoice(results, selected);
    if (selected && !choice) stale = true;
    select(stale ? null : choice || results[0]);
  }

  let shownMap, counts;
  function refresh(cursorOnly = false) {
    if (shownMap !== keymap) {
      shownMap = keymap;
      const button = strip.querySelector('#ss-search');
      const aria = ariaKeys(keymap.byId.get('app.find').keys[0]);
      if (aria) button.setAttribute('aria-keyshortcuts',aria);
      else button.removeAttribute('aria-keyshortcuts');
      text(button.querySelector('kbd'),keyHint('app.find','⌘K'));
      text(action('locate').querySelector('kbd'),keyHint('finder.locate','⌘↵'));
      text(action('read').querySelector('kbd'),keyHint('finder.read','↵'));
      text(action('close'),shortcut('finder.cancel'));
    }
    const { state } = host;
    // Native dialogs already make the rest of the window inert.
    const disabled = !host.available() && !document.querySelector('dialog[open]');
    // Moving the sidebar cursor does not change totals. Still refresh the
    // buttons after a key prefix, and always rebuild an open finder.
    const index = cursorOnly && !dialog.open && counts ? { counts } : sessionIndex(state, host, dialog.open);
    counts = index.counts;
    for (const button of triggers) {
      const key = button.dataset.scope, count = index.counts[key];
      if (button.disabled !== disabled) button.disabled = disabled;
      const label = button.querySelector('b');
      if (label && (!button.hasAttribute('aria-label') || label.textContent !== String(count))) {
        text(label, String(count));
        button.setAttribute('aria-label', tr('{0} sessions · {1}', filters[key], count));
        button.classList.toggle('has-sessions', count > 0);
      }
    }
    if (side.disabled !== disabled) side.disabled = disabled;
    if (side.getAttribute('aria-expanded') !== String(!state.sideHidden)) {
      side.setAttribute('aria-expanded', String(!state.sideHidden));
      side.setAttribute('aria-label', side.title = state.sideHidden ? tr('Show sidebar') : tr('Hide sidebar'));
    }
    if (dialog.open) paint(index);
    return index.counts;
  }

  function filter(key) {
    scope = key;
    paint(snapshot || sessionIndex(host.state, host, true), true);
    input.focus();
  }

  function show(key) {
    if (dialog.open || !canOpen()) return;
    previous = document.activeElement;
    input.value = '';
    dialog.showModal();
    filter(key);
  }

  function close(restore = true) {
    if (!dialog.open) return;
    dialog.close();
    if (restore) {
      if (previous?.isConnected) previous.focus({ preventScroll:true });
      host.restore();
    }
    previous = selected = results = snapshot = null;
    input.value = '';
    html(list, '');
  }

  function accept(row, locate) {
    if (!row || (locate && row.archived)) return;
    const index = sessionIndex(host.state, host, true);
    const choice = resolveChoice(matches(index.rows, scope, input.value), row);
    if (!choice) { paint(index); return; }
    close(false);
    host.visit(choice, locate);
  }

  strip.addEventListener('keydown', e => e.stopPropagation());
  strip.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button || !canOpen()) return;
    if (button === side) host.toggleSide();
    else show(button.dataset.scope);
  });
  dialog.addEventListener('mousedown', e => e.stopPropagation());
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('click', e => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
      return;
    }
    const row = e.target.closest('[data-session]');
    if (row) return accept(results.find(r => r.id === row.dataset.session), commandKey(e));
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.filter) return filter(button.dataset.filter);
    switch (button.dataset.action) {
      case 'close': return close();
      case 'reset':
        if (!matches(snapshot.rows, 'all', input.value).length) input.value = '';
        return filter('all');
      case 'clear': input.value = ''; return filter(scope);
      case 'read': return accept(selected, false);
      case 'locate': return accept(selected, true);
    }
  });

  // Run in the host's capture handler before Vim, plugins or xterm. Let the
  // browser edit the input normally, especially during IME composition.
  function keydown(e) {
    const composing = e.isComposing || e.keyCode === 229;
    const shortcut = onlyCommand(e) && !e.shiftKey && (e.code === 'KeyK' || e.key === 'k');
    if (!dialog.open) {
      if (!shortcut || composing || !canOpen() ||
          e.target.closest?.('input,textarea:not(.xterm-helper-textarea),select,[contenteditable=true]')) return false;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) show('all');
      return true;
    }
    e.stopPropagation();
    if (composing) return true;
    if (e.key === 'Escape' || shortcut) {
      e.preventDefault();
      if (!e.repeat) close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.ctrlKey && ['n','p'].includes(e.key))) {
      e.preventDefault();
      if (results.length) {
        const down = e.key === 'ArrowDown' || e.key === 'n';
        const i = selected ? results.indexOf(selected) : down ? -1 : 0;
        stale = false;
        select(results[(i + (down ? 1 : -1) + results.length) % results.length], true);
        input.focus();
      }
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      if (!e.repeat) accept(selected, commandKey(e));
    }
    return true;
  }
  return { refresh, keydown };
}
