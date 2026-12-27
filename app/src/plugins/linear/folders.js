import { esc } from '../../ansi.js';
import { keyHint } from '../../bindings/runtime.js';
import { icon, key } from '../ui.js';

export const folderKeys = [['↑ ↓', '选择'], ['⌃n ⌃p', '选择'], ['Tab', '进入'], ['⌃w', '上级'], ['Enter', '添加'], ['⌘↵', '确认'], ['Esc', '取消']];

export function parentPath(path) {
  return path.replace(/\/+$/, '').replace(/[^/]*$/, '') || (path.startsWith('/') ? '/' : '~/');
}

// Keep :add's spelling and ranking. A complete name, even without a final
// slash, is a location in its own right. Never preselect its first child.
export async function foldersAt(raw, invoke) {
  const path = raw.trimStart();
  const cut = path.lastIndexOf('/') + 1;
  let head = cut ? path.slice(0, cut) : '~/';
  let partial = path === '~' ? '' : path.slice(cut);
  const complete = input => invoke('complete_dir', { input });
  let items = await complete(path);
  if (partial && (items.includes(head + partial + '/') || partial === '..')) {
    head += partial + '/';
    partial = '';
    items = await complete(head);
  }
  if (!items.length && !partial) await invoke('resolve_dir', { input: head });
  return { head, partial, items };
}

const body = `<label>项目目录<input name="path" data-ls-folder role="combobox" aria-autocomplete="list"
  aria-controls="ls-folders" aria-expanded="true" placeholder="~/Workspace" autocomplete="off" spellcheck="false"
  autocapitalize="off"></label>
  <div class="ls-dir-status" role="status"></div>
  <div id="ls-folders" role="listbox" aria-label="文件夹"></div>
  <div class="ls-dir-help">${key('↑ ↓')} 选择　${key('Tab')} 进入　${key('⌃w')} 上级　${key('Enter')} 添加<span dir="auto"></span></div>`;

const folderIcon = icon('folder', 15);
const arrow = icon('chevron', 14);

export function addProject(h, choose) {
  const { dialog, host } = h;
  let ready, model, timer, revision = 0, index = -1, start = -1;
  h.ask('添加项目', body, '添加并选择 ' + keyHint('station.submit', '⌘↵'), async values => {
    const typed = values.get('path');
    const selected = model?.items[index];
    await ready;
    if (!active() || typed !== input.value || selected && selected !== model?.items[index])
      throw new Error('目录已变化，请重新确认。');
    await choose(model?.items[index] || typed.trim());
  });
  const input = dialog.querySelector('[data-ls-folder]');
  const list = dialog.querySelector('#ls-folders');
  const status = dialog.querySelector('.ls-dir-status');
  const target = dialog.querySelector('.ls-dir-help span');
  const active = () => dialog.open && input.isConnected;

  // Bound DOM work even for a directory with thousands of children. The
  // spacer keeps native scrolling, and the active option stays addressable.
  function rows(at) {
    const { items, head, partial } = model;
    const from = Math.max(0, Math.min(items.length - 32, Math.floor(at / 8) * 8 - 8));
    if (from === start) return;
    start = from;
    const needle = partial.toLowerCase();
    function option(path, i) {
      const name = path.slice(head.length, -1);
      const at = needle ? name.toLowerCase().indexOf(needle) : -1;
      const label = at < 0 ? esc(name) : esc(name.slice(0,at)) + '<b>' + esc(name.slice(at,at+needle.length)) +
        '</b>' + esc(name.slice(at+needle.length));
      return `<div id="ls-folder-${i}" role="option" aria-selected="${i === index}" data-index="${i}"
        aria-posinset="${i+1}" aria-setsize="${items.length}" style="--pos:${i}" title="${esc(path)}">
        ${folderIcon}<span dir="auto">${label}</span>${arrow}</div>`;
    }
    const visible = items.slice(from,from+32).map((path,i) => option(path,from+i));
    if (index >= 0 && (index < from || index >= from + 32)) visible.push(option(items[index],index));
    list.innerHTML = visible.join('');
  }

  list.addEventListener('scroll', () => {
    const height = list.firstElementChild?.getBoundingClientRect().height;
    if (height && model) rows(Math.floor(list.scrollTop / height));
  });

  function highlight(next, reveal = true) {
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    index = next;
    const path = model?.items[index] || input.value.trim();
    target.textContent = path.replace(/\/+$/, '').split('/').pop() || path;
    target.title = path;
    if (index < 0) return input.removeAttribute('aria-activedescendant');
    if (reveal && (index < start || index >= start + 32)) rows(index);
    const row = list.querySelector('#ls-folder-' + index);
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    if (reveal) row.scrollIntoView({ block:'nearest' });
  }

  function render(next) {
    const { items, head, partial } = next;
    const selected = model?.items[index];
    // A refresh must not drag the viewport back to an offscreen selection.
    const height = list.firstElementChild?.getBoundingClientRect().height;
    const top = height ? Math.floor(list.scrollTop / height) : 0;
    const anchor = model?.items[top];
    const at = anchor ? items.indexOf(anchor) : -1;
    index = selected ? items.indexOf(selected) : partial && items.length ? 0 : -1;
    model = next;
    const message = items.length ? items.length + ' 个文件夹' : partial ? '没有匹配的文件夹' : '没有子文件夹';
    status.innerHTML = `<span title="${esc(head)}">${esc(head)}</span><span>${message}</span>`;
    list.style.setProperty('--count',items.length);
    start = -1;
    rows(at >= 0 ? at : top);
    if (at >= 0 && at !== top) list.scrollTop += (at - top) * height;
    highlight(index, false);
  }

  function refresh(background = false) {
    if (!active()) return;
    clearTimeout(timer);
    const id = ++revision;
    if (!background) {
      model = null;
      highlight(-1);
      list.replaceChildren();
      list.scrollTop = 0;
      status.textContent = '读取文件夹…';
      dialog.querySelector('.vc-dialog-error').replaceChildren();
    }
    const text = input.value;
    ready = foldersAt(text, host.invoke).then(next => {
      if (id !== revision || !active() || input.value !== text) return;
      if (model && model.head === next.head && model.items.length === next.items.length &&
          next.items.every((item,i) => item === model.items[i])) return;
      render(next);
    }).catch(() => {
      if (id !== revision || !active()) return;
      model = null;
      highlight(-1);
      list.replaceChildren();
      status.textContent = '无法读取目录，请检查路径或访问权限。';
    }).finally(() => {
      if (id === revision && active() && document.hasFocus()) {
        timer = setTimeout(() => { if (document.hasFocus()) reload(); }, 2000);
      }
    });
  }

  function reload() {
    if (!h.submitting) refresh(true);
  }

  function enter(path) {
    if (!path || !active() || h.submitting) return;
    input.value = path;
    input.focus();
    input.setSelectionRange(path.length, path.length);
    refresh();
  }

  input.addEventListener('input', () => refresh());
  input.addEventListener('keydown', async e => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.altKey || e.shiftKey) return;
    const k = e.ctrlKey ? 'C-' + e.key : e.key;
    if (k === 'Enter' && e.repeat) e.preventDefault();
    if (!['ArrowDown','ArrowUp','C-n','C-p','C-w','Tab'].includes(k)) return;
    if (k === 'Tab' && model && !model.items.length) return;
    e.preventDefault();
    if (h.submitting) return;
    if (k === 'C-w') return enter(parentPath(input.value));
    const id = revision;
    await ready;
    if (id !== revision || !active() || !model?.items.length) return;
    if (k === 'Tab') {
      if (index < 0 && input.value && !input.value.endsWith('/')) return enter(model.head);
      return enter(model.items[Math.max(0,index)]);
    }
    const n = model.items.length;
    const down = k === 'ArrowDown' || k === 'C-n';
    highlight(down ? (index + 1) % n : index <= 0 ? n - 1 : index - 1);
  });
  list.addEventListener('mousedown', e => e.preventDefault());
  list.addEventListener('click', e => {
    const row = e.target.closest('[role=option]');
    if (row) enter(model?.items[row.dataset.index]);
  });
  window.addEventListener('focus', reload);
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    window.removeEventListener('focus', reload);
  }, { once:true });
  refresh();
}
