import { tr, localize } from '../i18n.js';
import { DEFAULT_PALETTE, esc } from '../ansi.js';
import { icon } from '../plugins/ui.js';
import { shortcut } from '../bindings/runtime.js';
import { activeTheme, appearance, catalogFor, editorTheme, findTheme, localThemes,
  matchesTheme, preferences, withoutColors } from './model.js';
import './picker.css';

let modes;
localize(() => {
  modes = { dark: tr('Dark'), light: tr('Light') };
});
const rowId = i => 'theme-option-' + i;
function swatch({ values: v, roles }) {
  const colors = [roles?.blue || v.color6 || '#78dce8', v.color5 || '#ab9df2',
    roles?.green || v.color2 || '#a9dc76', roles?.orange || v.color3 || '#ffd866'];
  return `<span class="th-chip" aria-hidden="true" style="background:${v.background || '#1b1a1d'}">` +
    colors.map(hex => `<i style="background:${hex}"></i>`).join('') + '</span>';
}

export function createThemes(dialog, button, host) {
  const { state, rt } = host;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const systemMode = () => media.matches ? 'dark' : 'light';
  let local = [], issues = [], catalog = catalogFor({}), rows = [], request = 0;
  let draft, slot, saving = false, previousFocus, previewed;
  const current = () => activeTheme(state.appearance, catalog, systemMode());
  const selected = () => catalog.find(t => t.id === draft?.[slot]) || current();
  const $ = sel => dialog.querySelector(sel);

  let list, query, auto, nvim, apply, error;
  localize(() => {
    dialog.innerHTML = `
      <header><h2 id="th-title">${tr('Theme')}</h2>
        <label class="th-system"><input type="checkbox" id="th-auto">${tr('Follow system')}</label>
        <button type="button" data-close aria-label="${tr('Cancel theme preview')}" title="${tr('Cancel · Esc')}">${icon('x',18)}</button>
      </header>
      <div class="th-slots" hidden>
        <button type="button" data-slot="light"></button><button type="button" data-slot="dark"></button>
      </div>
      <label class="th-find">${icon('search')}<input id="th-query" type="text" spellcheck="false" autocomplete="off"
        aria-label="${tr('Search themes')}" placeholder="${tr('Search themes')}" aria-controls="th-list"><kbd>/</kbd></label>
      <div id="th-list" role="listbox" aria-label="${tr('Color scheme')}" tabindex="0"></div>
      <div class="th-room">
        <section class="th-palette" aria-label="${tr('Terminal colors')}">
          <div class="th-codes"></div>
          <div class="th-ansi"></div>
          <small>${tr('16 terminal colors')}</small>
        </section>
      </div>
      <div class="th-no-results" hidden>${tr('No matching themes')}</div>
      <div class="th-error" role="alert" hidden></div>
      <label class="th-sync"><input type="checkbox" id="th-nvim">
        <span>${tr('Match theme in new Neovim windows')}<small id="th-nvim-info"></small></span>
      </label>
      <footer><span><kbd>j k</kbd> ${tr('Preview')}　<kbd>Esc</kbd> ${tr('Cancel')}</span>
        <button type="button" data-apply>${tr('Apply')} <kbd>↵</kbd></button>
      </footer>`;
    list = $('#th-list');
    query = $('#th-query');
    auto = $('#th-auto');
    nvim = $('#th-nvim');
    apply = $('[data-apply]');
    error = $('.th-error');
    $('[data-close]').onclick = close;
    apply.onclick = confirm;
    query.oninput = () => { if (!saving) populate(); };
    auto.onchange = () => {
      draft.system = auto.checked;
      // The system pair is a separate preference. Switching back to it
      // should not replace either saved choice with the last fixed scheme.
      if (!draft.system) draft.fixed = draft[slot];
      showSlot(draft.system ? systemMode() : 'fixed');
    };
    nvim.onchange = () => { draft.nvim = nvim.checked; };
    for (const btn of dialog.querySelectorAll('[data-slot]')) btn.onclick = () => showSlot(btn.dataset.slot);
  });
  const focusList = () => list.focus({ preventScroll: true });
  function alert(message = '') {
    error.hidden = !message;
    error.textContent = message;
    error.title = message;
  }

  // A preview is a separate draft. Neither periodic layout saves nor a new
  // editor can observe an unconfirmed choice.
  function preview() {
    const item = selected();
    list.removeAttribute('aria-activedescendant');
    for (const row of list.querySelectorAll('[role=option]')) {
      const active = row.dataset.id === item.id;
      row.setAttribute('aria-selected', String(active));
      if (active) {
        list.setAttribute('aria-activedescendant', row.id);
        row.scrollIntoView({ block: 'nearest' });
      }
    }
    for (const btn of dialog.querySelectorAll('[data-slot]')) {
      const mode = btn.dataset.slot;
      btn.setAttribute('aria-pressed', String(mode === slot));
      const name = catalog.find(t => t.id === draft[mode]).name;
      btn.innerHTML = `${modes[mode]}${mode === systemMode() ? ` ${tr('· Current')}` : ''}<small>${esc(name)}</small>`;
      btn.title = name;
    }
    $('#th-nvim-info').textContent = item.nvim ? tr('Keeps current colors if the theme isn’t installed') : tr('This palette keeps the original Neovim theme');
    $('.th-sync').title = item.nvim ? ':colorscheme ' + item.nvim + ' · ' + modes[item.mode] : tr('Only built-in Neovim themes can sync');
    // Filtering the same selection should not resize xterm or repaint a
    // long conversation on every keystroke.
    if (item === previewed) return;
    previewed = item;
    const v = item.values;
    $('.th-codes').innerHTML = `<span>${tr('Foreground {0}', v.foreground || tr('Default'))}</span><span>${tr('Background {0}', v.background || tr('Default'))}</span>`;
    $('.th-ansi').innerHTML = DEFAULT_PALETTE.map((fallback, i) => {
      const hex = v['color' + i] || fallback;
      return `<i style="background:${hex}" title="color${i} ${hex}"></i>`;
    }).join('');
    host.repaint();
  }

  function populate() {
    const needle = query.value.trim();
    rows = [];
    let html = '';
    for (const [mode,label] of Object.entries(modes)) {
      if (draft.system && slot !== mode) continue;
      const items = catalog.filter(t => t.mode === mode && matchesTheme(t, needle));
      if (!items.length) continue;
      if (!draft.system) html += `<div class="th-group" role="presentation">${label}</div>`;
      for (const t of items) {
        const id = rowId(rows.length);
        rows.push(t);
        html += `<div id="${id}" role="option" data-id="${esc(t.id)}" title="${esc(t.name)} · :colorscheme ${esc(t.id)}">
          ${swatch(t)}<span class="th-name">${esc(t.name)}</span>${t.local ? `<small>${tr('Local')}</small>` : ''}${icon('check')}</div>`;
      }
    }
    list.innerHTML = html;
    list.hidden = $('.th-room').hidden = !rows.length;
    $('.th-no-results').hidden = !!rows.length;
    apply.disabled = !rows.length || saving;
    if (rows.length && !rows.some(t => t.id === draft[slot])) draft[slot] = rows[0].id;
    preview();
  }

  function showSlot(key) {
    slot = key;
    auto.checked = draft.system;
    nvim.checked = draft.nvim;
    $('.th-slots').hidden = !draft.system;
    query.value = '';
    populate();
    focusList();
  }
  function setCatalog() {
    catalog = catalogFor(rt.config, local);
    if (!draft) return;
    draft = preferences(draft, catalog);
    alert(issues[0]);
    populate();
  }
  async function refresh() {
    const token = ++request;
    try {
      const result = localThemes(await host.list() || []);
      if (request !== token) return;
      // Opening the picker rechecks local files. Keep the focused list intact
      // when nothing changed, including during a double click or an IME edit.
      if (JSON.stringify([local, issues]) === JSON.stringify([result.themes, result.issues])) return;
      local = result.themes;
      issues = result.issues;
    } catch (e) {
      if (request !== token) return;
      issues = [String(e)];
    }
    setCatalog();
  }

  function hints() {
    const scope = document.activeElement === query ? 'themeFind.' : 'theme.';
    const [next, cancel] = dialog.querySelectorAll('footer span kbd');
    next.textContent = shortcut(scope + 'down') + ' ' + shortcut(scope + 'up');
    cancel.textContent = shortcut(scope + 'cancel');
    $('[data-close]').title = `${tr('Cancel ·')} ` + cancel.textContent;
    $('.th-find kbd').textContent = shortcut('theme.search');
    $('[data-apply] kbd').textContent = shortcut(scope + 'apply');
  }
  dialog.addEventListener('focusin', hints);

  function open() {
    if (!host.available() || dialog.open || saving) return;
    host.prepare();
    previousFocus = document.activeElement;
    draft = preferences(state.appearance, catalog);
    dialog.showModal();
    showSlot(draft.system ? systemMode() : 'fixed');
    alert(issues[0]);
    refresh();
  }
  function close() {
    if (saving || !draft) return;
    draft = previewed = null;
    dialog.close();
    host.repaint();
    if (rt.mode === 'session') host.focusTerm();
    else if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    previousFocus = null;
  }
  async function save(prefs) {
    if (saving) return;
    const before = state.appearance;
    saving = true;
    // Setting inert on the modal can evict focus on the next frame, even
    // after a fast failed write. Keep keyboard focus inside for retry.
    dialog.setAttribute('aria-busy', 'true');
    state.appearance = { ...prefs };
    const ok = await host.persist();
    saving = false;
    dialog.removeAttribute('aria-busy');
    if (!ok) {
      state.appearance = before;
      if (dialog.open) {
        rt.msg = tr('Theme not saved');
        alert(tr('Save failed. Check disk space and retry.') + shortcut('theme.cancel') + ` ${tr('You can cancel.')}`);
        focusList();
      } else host.notice(tr('Couldn’t save the theme. Previous colors restored.'), true);
      host.repaint();
      return;
    }
    rt.overrides = withoutColors(rt.overrides);
    if (dialog.open) close();
    else host.repaint();
    host.notice(prefs.system ? tr('Theme follows system') : `${tr('Applied')} ` + current().name);
  }

  function command(input) {
    const m = /^(?:colorscheme|colo)(?:\s+(.+))?$/.exec(input);
    if (!m) return false;
    if (!m[1]) open();
    else {
      const theme = findTheme(catalog, m[1]);
      if (m[1] !== 'config' && !theme) host.notice(tr('Theme not found. Enter :colorscheme to list themes.'), true);
      else if (!saving) save({ ...preferences(state.appearance,catalog), fixed: theme?.id || 'config', system: false });
    }
    return true;
  }

  function move(i) {
    if (!rows.length) return;
    if (document.activeElement !== query) focusList();
    draft[slot] = rows[(i + rows.length) % rows.length].id;
    preview();
  }
  function confirm() {
    if (draft && !apply.disabled) save(draft);
  }
  // Use the same action ids as the settings dialog. Search has a separate
  // binding scope so j/k, q and other printable characters stay editable.
  function key(id) {
    if (saving || !draft) return;
    const i = rows.findIndex(t => t.id === draft[slot]);
    switch (id.split('.')[1]) {
      case 'cancel': return close();
      case 'down': return move(i + 1);
      case 'up': return move(i - 1);
      case 'apply': return confirm();
      case 'search': query.focus(); query.select(); return;
      case 'first': return move(0);
      case 'last': return move(-1);
      case 'light': if (draft.system) showSlot('light'); return;
      case 'dark': if (draft.system) showSlot('dark'); return;
    }
  }
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('beforeinput', e => { if (saving) e.preventDefault(); });
  dialog.addEventListener('click', e => {
    if (saving) { e.preventDefault(); return; }
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    }
    const row = e.target.closest('[role=option]');
    if (row) {
      draft[slot] = row.dataset.id;
      preview(); focusList();
      if (e.detail === 2) confirm();
    }
  });
  media.addEventListener('change', () => {
    if (draft?.system) preview();
    else if (state.appearance?.system) host.repaint();
  });
  button.onclick = open;
  return {
    open, command, refresh, setCatalog, key, hints, get saving() { return saving; },
    settings: () => ({ current:preferences(state.appearance,catalog), defaults:preferences(null,catalog),
      name:id => catalog.find(t => t.id === id)?.name || id }),
    selected, editor: () => editorTheme(state.appearance, catalog, systemMode()),
    values: () => appearance(rt.config, rt.overrides, selected(), !!draft),
  };
}
