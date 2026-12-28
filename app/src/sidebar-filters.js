import { esc } from './ansi.js';
import { sessionLabels } from './agent-status.js';
import { shortcut } from './bindings/runtime.js';
import { text } from './canvas-dom.js';
import { icon } from './plugins/ui.js';

const scopes = { all: '全部状态', pending: '待处理', running: '进行中', archived: '已收起' };
const labels = { ...scopes, ...sessionLabels };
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
    title="${filtered ? '显示全部卡片' : '隐藏便签和共识，保留已收起的会话'} · ${esc(shortcut('side.sessions'))}">
    <i>${icon('check', 12)}</i>只看会话</button>`;
  const more = `aria-label="按会话状态筛选" aria-haspopup="menu" aria-controls="side-menu"
    data-side-filter="menu" title="按会话状态筛选 · ${esc(shortcut('side.filter'))}"`;
  if (status !== 'all' && !quick.includes(status)) return toggle +
    `<button ${more} class="side-filter-chosen">${labels[status]} <b data-side-count="${status}"></b>${icon('down', 13)}</button>
     <button data-side-filter="all" aria-label="清除状态筛选" title="清除状态筛选">${icon('x', 15)}</button>`;
  return toggle + quick.map(key => {
    const hint = key === 'pending' ? '等待回应或遇到异常' : '正在执行或启动';
    return `<button data-side-filter="${key}" aria-pressed="${key === status}"
      title="${key === status ? '再次点击清除状态筛选' : hint + '，含已收起的会话'}">${labels[key]} <b data-side-count="${key}"></b></button>`;
  }).join('') + `<button ${more}>${icon('filter', 17)}</button>`;
}

export function emptyFilter({ groups, status, filtered }) {
  if (!filtered || groups.length) return '';
  const only = status === 'all';
  return `<span role="status">${only ? '还没有会话' : '暂无「' + labels[status] + '」会话'}</span>
    <button data-side-filter="${only ? 'sessions' : 'all'}">${only ? '显示全部卡片' : '清除状态筛选'}</button>`;
}

export function statusOptions({ counts, status }) {
  const options = items => Object.entries(items).map(([key, label]) => {
    const color = key === 'pending' ? 'waiting' : key === 'running' ? 'working' : key;
    return `<button type="button" role="menuitemradio" tabindex="-1" data-action="${key}" aria-checked="${key === status}">
      <i class="s-${color}" aria-hidden="true">●</i><span>${label}</span>${icon('check', 14)}<b data-side-count="${key}">${counts[key] || 0}</b></button>`;
  }).join('');
  return options(scopes) + '<div class="side-filter-divider" role="separator">具体状态</div>' + options(sessionLabels);
}
