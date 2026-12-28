import { esc } from './ansi.js';
import { keymap, shortcut, keyHint } from './bindings/runtime.js';
import { ariaKeys } from './bindings/notation.js';
import { cardTitles } from './canvas.js';
import { agentName, html, text } from './canvas-dom.js';
import { needsAttention } from './agent-status.js';
import { icon } from './plugins/ui.js';

const filters = { all: '全部', pending: '待处理', running: '进行中', archived: '已收起' };
const labels = {
  waiting: '等待回应', error: '请求失败', blocked: '无法启动', working: '执行中', starting: '启动中',
  planned: '待启动', saved: '休眠', done: '本轮结束', idle: '空闲', interrupted: '已中断', exited: '已退出',
};
const fold = s => s.normalize('NFKC').toLowerCase();

// Only build searchable metadata when the finder is visible. The title bar
// and the picker use the same snapshot, including live terminals on the shelf.
export function sessionIndex(state, host, expanded) {
  const counts = { all: 0, pending: 0, running: 0, archived: 0 }, rows = [];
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
      const pending = needsAttention(status, snap?.exitCode);
      const running = status === 'starting' || status === 'working';
      counts.all++;
      if (pending) counts.pending++;
      if (running) counts.running++;
      if (archived) counts.archived++;
      if (!expanded) continue;
      const name = projects.get(c.ws), path = host.tilde(c.ws);
      const project = duplicate.has(name) ? path : name;
      const title = titleOf(c) || '未命名会话';
      const detail = ((pending || status === 'working') && host.details.get(c.id)) ||
        (status === 'saved' && c.stationRun && !c.sid && !c.startedAt ? '未启动' : labels[status] || status);
      const current = currentId === c.id;
      const rank = pending ? 0 : running ? 1 : archived ? 4 : current ? 2 : 3;
      const activity = snap?.activity || c.archivedAt || c.startedAt || 0;
      const keywords = fold([title, name, path, c.ws, c.agent, c.branch, status, detail,
        pending && filters.pending, running && filters.running, archived && filters.archived].filter(Boolean).join(' '));
      rows.push({ id: c.id, ws: c.ws, agent: c.agent, sid: c.sid, branch: c.branch, title, project, path,
        current, pending, running, archived, status, detail, rank, activity, keywords });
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
    <span class="sf-copy"><span class="sf-name"><strong>${esc(row.title)}</strong>${row.current ? '<small>当前</small>' : ''}${row.archived ? '<small>已收起</small>' : ''}</span>
    <span class="sf-project">${esc(subtitle)}</span></span>${agentName(row)}
    <span class="sf-status ${row.pending ? 'pending' : row.running ? 'running' : ''}">${esc(row.detail)}</span>
  </div>`;
}

export function createSessionSwitcher(strip, dialog, host) {
  const popup = 'aria-haspopup="dialog" aria-controls="session-finder"';
  strip.innerHTML = `<div class="ss-left">
    <button id="ss-side" aria-controls="side" disabled>${icon('sidebar', 17)}</button>
    <button data-scope="all" title="所有项目的会话，含已收起" ${popup} disabled>会话 <b>0</b> ${icon('down', 13)}</button>
    </div>
    <button id="ss-search" data-scope="all" aria-label="搜索会话" aria-keyshortcuts="Meta+k" ${popup} disabled>
      ${icon('search', 14)}<span>搜索会话<span class="ss-more">、项目或 Agent</span></span><kbd>⌘K</kbd>
    </button>
    <div class="ss-right">
    <button data-scope="pending" title="等待回应或遇到异常的会话" ${popup} disabled>待处理 <b>0</b></button>
    <button data-scope="running" title="正在执行或启动的会话" ${popup} disabled>进行中 <b>0</b></button>
    </div>`;
  dialog.innerHTML = `<div class="sf-head">${icon('search', 19)}
      <input id="sf-query" type="text" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="off"
        placeholder="搜索会话、项目、Agent 或分支" aria-label="搜索会话" autofocus
        role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="sf-list">
      <button data-action="clear" aria-label="清空搜索" hidden>${icon('x')}</button>
      <button data-action="close" aria-label="关闭搜索">Esc</button>
    </div>
    <div class="sf-filters" role="group" aria-label="筛选会话">${Object.entries(filters).map(([key, label]) =>
      `<button data-filter="${key}">${label} <b></b></button>`).join('')}</div>
    <div id="sf-list" role="listbox" aria-label="会话结果"></div>
    <div class="sf-empty" hidden><strong></strong><button data-action="reset">查看全部会话</button></div>
    <div class="sf-foot"><span role="status"></span>
      <button data-action="locate">画布定位 <kbd>⌘↵</kbd></button>
      <button data-action="read">只读查看 <kbd>↵</kbd></button>
    </div>`;

  const side = strip.querySelector('#ss-side'), triggers = [...strip.querySelectorAll('[data-scope]')];
  const input = dialog.querySelector('input'), list = dialog.querySelector('#sf-list');
  const tabs = [...dialog.querySelectorAll('[data-filter]')], empty = dialog.querySelector('.sf-empty');
  const hint = dialog.querySelector('[role=status]'), action = key => dialog.querySelector(`[data-action="${key}"]`);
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
    text(hint, stale && results.length ? '状态已变化，请重新选择' :
      row?.archived ? '已收起 · 只读查看' : results.length ? `${shortcut('finder.up')} ${shortcut('finder.down')} 选择 · ${results.length} 个会话` : shortcut('finder.cancel') + ' 返回');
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
      const intro = host.state.ws ? '在画布按 o 新建会话' : '用 :add 添加第一个项目';
      text(empty.querySelector('strong'), !counts.all ? intro : query ? '没有匹配的会话' :
        scope === 'pending' ? '暂无待处理的会话' : scope === 'running' ? '暂无进行中的会话' : '没有已收起的会话');
      action('reset').hidden = !counts.all;
      text(action('reset'), query && found.length ? `在全部会话中查看 ${found.length} 条结果` : '查看全部会话');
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
        button.setAttribute('aria-label', `${filters[key]}会话 ${count}`);
        button.classList.toggle('has-sessions', count > 0);
      }
    }
    if (side.disabled !== disabled) side.disabled = disabled;
    if (side.getAttribute('aria-expanded') !== String(!state.sideHidden)) {
      side.setAttribute('aria-expanded', String(!state.sideHidden));
      side.setAttribute('aria-label', side.title = state.sideHidden ? '展开项目栏' : '收起项目栏');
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
  input.addEventListener('input', () => filter(scope));
  dialog.addEventListener('mousedown', e => e.stopPropagation());
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('click', e => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
      return;
    }
    const row = e.target.closest('[data-session]');
    if (row) return accept(results.find(r => r.id === row.dataset.session), e.metaKey);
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
    const shortcut = e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || e.key === 'k');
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
      if (!e.repeat) accept(selected, e.metaKey);
    }
    return true;
  }
  return { refresh, keydown };
}
