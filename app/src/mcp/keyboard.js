import { tabWithin } from '../focus.js';

// Keep real DOM focus and the highlighted row together, including on macOS
// where Tab may normally skip buttons and disclosure controls.
export function focusControl(el) {
  if (!el || el.disabled) return;
  el.focus({ preventScroll: true });
  (el.closest('.mc-host, .mc-profile, .mc-projects label') || el).scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const rows = {
  clients: '[data-mcp-connect]',
  review: '.mc-review aside button',
  tools: '.mc-inventory > details > summary',
  activity: '.mc-log > details > summary, .mc-line',
  new: '[data-role], input[name=project], input[name=history]',
  connect: '[data-mcp-host]',
  manual: '.mc-choice button',
};

export function focusPage(dialog, previous) {
  const main = dialog.querySelector('main');
  const page = main?.dataset.page;
  const origin = previous && [...dialog.querySelectorAll('[data-mcp-connect]')]
    .find(el => el.dataset.mcpConnect === previous);
  focusControl(origin || main?.querySelector('input[name=client], .mc-review aside [aria-pressed=true], .mc-choice [aria-pressed=true]')
    || main?.querySelector(rows[page]) || main?.querySelector('[data-mcp-new], [data-mcp-back]')
    || dialog.querySelector('nav [aria-pressed=true], [data-mcp-retry]') || dialog.querySelector('header button'));
}

export function back(dialog) {
  if (dialog.querySelector('[aria-busy=true]')) return;
  const button = dialog.querySelector('[data-mcp-cancel], [data-mcp-back]');
  if (button) button.click();
  else dialog.close();
}

function scroll(main, active, key) {
  const pane = active.closest('pre, .mc-map-window, .mc-connect [role=alert], .mc-scope') ||
    main.querySelector('.mc-summary, .mc-hosts') || main;
  const by = pane.clientHeight * (key.length === 1 ? 0.5 : 0.9);
  pane.scrollBy({ top: ['u', 'PageUp'].includes(key) ? -by : by });
}

export function panelKey(dialog, e) {
  if (e.defaultPrevented || e.altKey) return;
  if (e.isComposing || e.keyCode === 229) {
    // WebKit also turns Escape into a dialog cancel, even in the name field.
    if (e.key === 'Escape') e.preventDefault();
    return;
  }
  const { key } = e;
  const active = document.activeElement;
  const main = dialog.querySelector('main');
  const page = main?.dataset.page;
  const confirm = dialog.querySelector('[data-mcp-confirm]');
  const find = selector => dialog.querySelector(selector);
  const take = (action, repeat = false) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat || repeat) action();
  };
  if (key === 'Tab') return tabWithin(confirm || dialog, e);
  if (e.ctrlKey || e.metaKey) {
    if (key === 'Enter' && !confirm && find('[data-mcp-submit]'))
      return take(() => find('[data-mcp-submit]').click());
    if (e.ctrlKey && ['d','u'].includes(key) && main && !active.matches('input[name=client],select,textarea,[contenteditable=true]') && !confirm)
      return take(() => scroll(main, active, key), true);
    return;
  }
  if (key === 'Escape') return take(() => back(dialog));
  if (find('[aria-busy=true]')) return take(() => {});
  // Select, IME, editing, and native radio-group keys belong to the control.
  if (active.matches('input[name=client], textarea, [contenteditable=true]')) {
    if (key === 'Enter') return take(() => focusControl(find('[data-role][aria-pressed=true]')));
    return;
  }
  if (active.matches('select')) return;
  if (confirm && !confirm.contains(active)) return take(() => focusControl(confirm.querySelector('button')));
  if (['Enter',' '].includes(key) && active.matches('button,summary,input[type=checkbox],input[type=radio]'))
    return take(() => active.click());
  if (confirm || !main) return;
  if (['PageDown','PageUp'].includes(key)) return take(() => scroll(main, active, key), true);
  if (active.matches('input[type=radio], .mc-map-window') && key.startsWith('Arrow')) return;
  const tabs = [...dialog.querySelectorAll('nav button:enabled')];
  if (tabs.length) {
    if (/^[1-4]$/.test(key)) return take(() => tabs[Number(key)-1]?.click());
    if (['h', 'l', 'ArrowLeft', 'ArrowRight'].includes(key)) {
      const step = key === 'h' || key === 'ArrowLeft' ? -1 : 1;
      return take(() => tabs[(tabs.indexOf(find('nav [aria-pressed=true]')) + step + tabs.length) % tabs.length].click());
    }
  }
  if (['j','k','ArrowDown','ArrowUp','g','G','Home','End'].includes(key)) {
    const list = [...main.querySelectorAll(rows[page])].filter(el => !el.disabled && el.getClientRects().length);
    if (!list.length) return;
    const index = list.findIndex(el => el === active ||
      el.closest('.mc-profile, details')?.contains(active));
    const up = key === 'k' || key === 'ArrowUp';
    const last = list.length - 1;
    const next = key === 'Home' || key === 'g' ? 0 : key === 'End' || key === 'G' ? last :
      index < 0 ? (up ? last : 0) : Math.max(0, Math.min(last, index + (up ? -1 : 1)));
    return take(() => {
      focusControl(list[next]);
      if (page === 'review' && list[next].getAttribute('aria-pressed') !== 'true') list[next].click();
    }, true);
  }
  if (page === 'review' && (key === 'y' || key === 'x')) {
    // Merely focus. Approving, sending and rejecting always take a separate stroke.
    return take(() => focusControl(find(key === 'y' ? '[data-mcp-approve]' : '[data-mcp-reject]')));
  }
  if (page === 'tools' && key === 'f') return take(() => focusControl(find('.mc-inventory select')));
  const section = active.closest('.mc-profile') || find('.mc-profile');
  const local = { c: '[data-mcp-connect]', t: '[data-mcp-tools]', d: '[data-mcp-revoke]' };
  if (page === 'clients' && section && Object.hasOwn(local, key))
    return take(() => section.querySelector(local[key])?.click());
  const shortcut = main.querySelectorAll('[data-mcp-key]');
  const action = [...shortcut].find(el => el.dataset.mcpKey === key);
  if (action) return take(() => action.click());
}
