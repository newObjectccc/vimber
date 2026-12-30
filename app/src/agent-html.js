import { invoke } from '@tauri-apps/api/core';
import { esc } from './ansi.js';
import { shortcut } from './bindings/runtime.js';
import { localize, tr } from './i18n.js';
import { icon } from './plugins/ui.js';
import { mountCodexPreview } from './codex-preview.js';
import { htmlPage } from './html-page.js';
import { mountHtmlLinks } from './html-links.js';

export function htmlButton(key, active) {
  const label = tr('Open or close HTML preview');
  return `<button type="button" data-html-preview aria-label="${label}" aria-expanded="${!!active}"
    title="${label}${key ? ' · ' + esc(key) : ''}">${icon('eye', 14)} HTML <kbd>${esc(key)}</kbd></button>`;
}

const button = (action, glyph, label, text = '') =>
  `<button type="button" data-action="${action}" title="${label}" aria-label="${label}">${icon(glyph, 15)}${text}</button>`;

function fileName(item) {
  const parts = item.path.split('/');
  const name = parts.pop();
  return /^index\.html?$/i.test(name) && parts.at(-1) ? parts.at(-1) + '/' + name : name;
}

function shortPath(item) {
  if (item.link && !item.link.startsWith('/') && !item.link.startsWith('file:')) return item.link;
  const parts = item.path.split('/');
  return parts.length > 5 ? '…/' + parts.slice(-4).join('/') : item.path;
}

export function mountAgentPreview(term, parent, agent, client, updateGuide) {
  const codex = agent === 'codex';
  let adapter, dock, page, ticket, selected, options, error, busy, unsubscribe;
  let generation = 0, queue = Promise.resolve();

  // A slow Codex tab read and a fast manual selection share a single lease.
  // Serialize acquisition so a stale response cannot revoke the current URL.
  function request(command, args = {}) {
    const next = queue.then(() => invoke(command, { client, ...args }));
    queue = next.catch(() => {});
    return next;
  }
  const revoke = id => invoke('close_html_preview', { client, id });
  function restore() {
    if (codex) adapter = mountCodexPreview(term,
      tab => invoke('codex_image_preview', { client, tab }),
      { open:tab => request('codex_html_preview', { tab }), close:revoke });
  }
  function release() {
    generation++;
    page?.dispose();
    page = null;
    if (ticket) revoke(ticket.id);
    ticket = selected = null;
    dock?.classList.remove('expanded');
  }
  function mark(active) {
    parent.parentElement.querySelector('[data-html-preview]')?.setAttribute('aria-expanded', String(active));
  }
  function close(dispose = false) {
    release();
    unsubscribe?.();
    dock?.remove();
    dock = unsubscribe = null;
    mark(false);
    if (!dispose) {
      restore();
      term.focus();
      updateGuide();
    }
  }
  function focus() { dock?.focus({ preventScroll:true }); }
  function focusTerminal() {
    if (dock?.classList.contains('expanded')) dock.querySelector('.html-page-zoom').click();
    term.focus();
    if (dock) updateGuide();
  }

  function render() {
    const header = dock.querySelector('header');
    dock.setAttribute('aria-label', tr('HTML preview'));
    const name = selected && fileName(selected);
    header.innerHTML = (selected ? button('list', 'back', tr('Session pages')) : icon('eye', 16)) +
      `<strong title="${esc(selected?.path || '')}">${esc(name || tr('HTML preview'))}</strong>` +
      (selected ? button('reload', 'sync', tr('Reload')) : button('list', 'sync', tr('Reload'))) +
      button('close', 'x', tr('Close preview') + ' · Esc');
    const content = dock.querySelector('.html-files');
    content.hidden = !!page;
    if (page) return;
    content.replaceChildren();
    if (busy) {
      content.innerHTML = `<p role="status">${tr('Reading…')}</p>`;
      updateGuide();
      return;
    }
    const message = typeof error === 'string' ? esc(error) :
      error ? tr('Can’t open this page. Choose a local UTF-8 HTML file up to 2 MiB.') :
      !options.length ? tr('No local HTML links found in this session. You can choose a file from your Mac.') : '';
    content.innerHTML = (message ? `<p role="status" class="${error ? 'html-error' : ''}">${message}</p>` : '') +
      `<div class="html-options">${options.map((item, i) => {
        const title = item.label || fileName(item);
        return `<button type="button" data-index="${i}" title="${esc(item.path)}">${icon('doc', 17)}<span><b>${esc(title)}</b><small>${esc(shortPath(item))}</small></span>${icon('chevron', 13)}</button>`;
      }).join('')}</div>` +
      button('choose', 'folder', tr('Choose HTML file…'), tr('Choose HTML file…')) +
      `<footer>${icon('shield', 14)}${tr('Local preview · Scripts start off')}</footer>`;
    content.querySelector('button')?.focus({ preventScroll:true });
    updateGuide();
  }

  function failed(version, reason = true) {
    if (generation !== version) return;
    release();
    error = reason;
    busy = false;
    render();
  }
  async function open(item) {
    release();
    const version = generation;
    selected = item;
    busy = true;
    focus();
    render();
    try {
      const result = await request('open_html_preview', { id:item.id });
      if (version !== generation) return revoke(result.id);
      ticket = result;
      busy = false;
      page = htmlPage({
        ticket, focus, focusTerminal, close, failed:() => failed(version),
        commands:{ agent:shortcut('terminal.agent'), close:shortcut('terminal.html') },
        readSource:id => invoke('html_preview_source', { client, id }),
        resize:expanded => {
          dock.classList.toggle('expanded', expanded);
          updateGuide();
        },
      });
      dock.querySelector('.html-shell').append(page.pane);
      render();
      updateGuide();
    } catch { failed(version); }
  }
  async function choose() {
    const version = generation;
    const button = dock.querySelector('[data-action=choose]');
    button.disabled = true;
    try {
      const item = await request('choose_html_file');
      if (version !== generation) return;
      if (!item) {
        button.disabled = false;
        button.focus();
        return;
      }
      options = [];
      open(item);
    } catch (e) { failed(version, e === 'unavailable' ? true : e); }
  }
  function click(e) {
    const target = e.target.closest('button');
    if (!target) return;
    if (target.dataset.index !== undefined) return open(options[+target.dataset.index]);
    switch (target.dataset.action) {
      case 'close': return close();
      case 'choose': return choose();
      case 'reload': return open(selected);
      case 'list': return list();
    }
  }
  async function resolveLabel(label) {
    if (dock && !page) return;
    const version = generation;
    const items = await request('list_html_previews', { label }).catch(() => []);
    if (generation !== version || term.hasSelection()) return;
    const matches = items.filter(item => item.label === label);
    if (matches.length) list(null, matches);
  }
  async function list(link, matches) {
    if (!dock) {
      adapter?.dispose();
      adapter = null;
      dock = document.createElement('aside');
      dock.className = 'html-dock';
      dock.tabIndex = -1;
      dock.innerHTML = '<div class="html-shell"><header></header><div class="html-files"></div></div>';
      dock.onclick = click;
      const refresh = () => queueMicrotask(() => { if (dock) updateGuide(); });
      dock.addEventListener('focusin', refresh);
      dock.addEventListener('focusout', refresh);
      parent.append(dock);
      mark(true);
    }
    release();
    const version = generation;
    options = [];
    error = false;
    busy = true;
    focus();
    if (!unsubscribe) unsubscribe = localize(render);
    else render();
    try {
      const items = matches || await request('list_html_previews');
      if (generation !== version) return;
      options = items;
      if (matches?.length === 1) return open(matches[0]);
      if (link) {
        const exact = items.filter(item => item.link === link || item.path === link || item.aliases?.includes(link));
        if (exact.length === 1) return open(exact[0]);
        error = true;
      }
      busy = false;
      render();
    } catch { failed(version); }
  }
  function keydown(e) {
    if (!dock?.contains(e.target) || e.isComposing || e.keyCode === 229) return false;
    page?.keydown(e);
    if (e.defaultPrevented) return true;
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === 'Escape') {
      if (!e.repeat) close();
    } else if (!page && !busy && ['ArrowUp','ArrowDown','j','k','Home','End'].includes(e.key)) {
      const rows = Array.from(dock.querySelectorAll('.html-files button'));
      const i = rows.indexOf(e.target);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 :
        i + (['ArrowDown','j'].includes(e.key) ? 1 : -1);
      rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
    } else {
      // Keep native button activation, selection, source scrolling and Tab.
      // In particular, Shift+Enter in this panel must never write to a PTY.
      return true;
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  restore();
  const unlink = mountHtmlLinks(term, codex, list, resolveLabel);
  return {
    get active() { return !!dock; },
    keydown,
    guide() {
      if (!dock?.contains(document.activeElement)) return;
      const expanded = dock.classList.contains('expanded');
      const keys = page ? [['↑ ↓', tr('Scroll')], ['⌘Enter', expanded ? tr('Collapse') : tr('Expand')]]
        : [['j k / ↑ ↓', tr('Select')], ['Enter', tr('Open selection')]];
      keys.push(['Esc', expanded ? tr('Collapse') : tr('Close preview')], ['⌘i', tr('Switch to agent')]);
      return { name:'HTML', color:'blue', keys };
    },
    focusTerminal,
    toggle:() => dock ? close() : list(),
    dispose() { unlink(); adapter?.dispose(); close(true); },
  };
}
