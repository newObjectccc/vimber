import { tr } from './i18n.js';
import { esc } from './ansi.js';
import { keymap, shortcut } from './bindings/runtime.js';
import { ariaKeys } from './bindings/notation.js';
import { icon } from './plugins/ui.js';

// Both the popup and the one-key sidebar commands use this list. Project
// headings, plug-ins and Markdown files never fall back to the canvas card.
export function rowActions(row, snap) {
  if (!row?.c || !['open', 'old'].includes(row.type)) return [];
  const { c } = row;
  if (c.kind && c.kind !== 'note') return [];
  const actions = [
    { key: 'r', command: 'rename', label: tr('Rename'), icon: 'edit' },
    { key: 'c', command: 'copy', label: c.kind ? tr('Copy note') : tr('Copy conversation…'), icon: c.kind ? 'copy' : 'branch' },
  ];
  actions.push(row.type === 'old'
    ? { key: 'l', command: 'restore', label: tr('Restore to canvas'), icon: 'back' }
    : { key: 'a', command: 'archive', label: tr('Archive card'), icon: 'archive' });
  if (!c.kind && (c.toolOpened || (snap?.exists && !snap.dead))) {
    actions.push({ key: 's', command: 'stop', label: tr('Stop process…'), icon: 'stop' });
  }
  actions.push({ key: 'd', command: 'delete', label: tr('Delete local card…'), icon: 'trash' });
  return actions;
}

// Stay in the same project and list after a deletion. In particular, the
// last archived entry must never hand the cursor to a running session.
export function neighborAfterDelete(rows, card) {
  const row = rows.find(r => r.c === card);
  if (row) {
    const peers = rows.filter(r => r.ws === row.ws && r.type === row.type);
    const index = peers.indexOf(row);
    const next = peers[index + 1] || peers[index - 1];
    if (next) return next.key;
  }
  return 'ws:' + card.ws;
}

export function menuButton(title) {
  return `<button type="button" class="side-more" aria-label="${tr('Actions for {0}', esc(title))}" aria-haspopup="menu" aria-controls="side-menu" title="${tr('More actions · {0}', esc(shortcut('side.menu')))}">
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="13" cy="8" r="1.25"/></svg></button>`;
}

export function createSidebarMenu(dialog, onToggle) {
  let choose, trigger;
  function close() {
    if (!dialog.open) return;
    dialog.close();
    trigger?.removeAttribute('aria-expanded');
    choose = trigger = null;
    onToggle();
  }
  function activate(key) {
    if (!dialog.open) return;
    const run = choose;
    close();
    run(key);
  }
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('pointermove', e => {
    const item = e.target.closest('[data-action]');
    if (item && item !== document.activeElement) item.focus({ preventScroll: true });
  });
  dialog.addEventListener('click', e => {
    const item = e.target.closest('[data-action]');
    if (item) activate(item.dataset.action);
    else if (e.target === dialog) close();
  });
  function keydown(e) {
    if (!dialog.open) return;
    // An action can close the menu and open a confirmation during this keydown.
    // Never let that same keystroke reach the newly opened UI.
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
    const items = [...dialog.querySelectorAll('[data-action]')];
    const key = e.key;
    const at = items.indexOf(document.activeElement);
    e.preventDefault();
    if (key === 'Escape' || key === 'q' || key === 'Tab' || (key === 'm' && !e.repeat)) return close();
    if (key === 'Home' || key === 'End') return items.at(key === 'Home' ? 0 : -1).focus();
    if (key === 'j' || key === 'ArrowDown') return items[(at + 1) % items.length].focus();
    if (key === 'k' || key === 'ArrowUp') return items.at(at - 1).focus();
    if (e.repeat) return;
    if (key === 'Enter' || key === ' ') return items[at]?.click();
    if (items.some(item => item.dataset.action === key)) activate(key);
  }
  window.addEventListener('resize', close);
  window.addEventListener('blur', close);

  function open(button, title, detail, content, onSelect) {
    if (!button || !content || dialog.open) return;
    const rect = button.getBoundingClientRect();
    trigger = button;
    choose = onSelect;
    trigger.setAttribute('aria-expanded', 'true');
    dialog.setAttribute('aria-label', detail + ' · ' + title);
    dialog.innerHTML = `<div role="menu" aria-label="${esc(title)}">
      <div class="side-menu-title"><strong title="${esc(title)}">${esc(title)}</strong><small>${esc(detail)}</small></div>
      ${content}
    </div>`;
    dialog.showModal();
    dialog.style.left = Math.max(6, Math.min(rect.right + 5, innerWidth - dialog.offsetWidth - 6)) + 'px';
    dialog.style.top = Math.max(6, Math.min(rect.top - 6, innerHeight - dialog.offsetHeight - 6)) + 'px';
    const item = dialog.querySelector('[aria-checked=true]') ?? dialog.querySelector('[data-action]');
    item.focus();
    onToggle();
  }
  function show(button, title, detail, actions, onSelect) {
    const content = actions.map(({ key, command, label, icon: glyph }) =>
      `<button type="button" role="menuitem" tabindex="-1" data-action="${key}" aria-keyshortcuts="${esc(ariaKeys(keymap.byId.get('actions.' + command).keys[0]) || '')}" class="${command}">
        ${icon(glyph)}<span>${label}</span><kbd>${esc(shortcut('actions.' + command))}</kbd></button>`).join('');
    open(button, title, detail, content, onSelect);
  }
  return Object.assign(show, { keydown, open });
}
