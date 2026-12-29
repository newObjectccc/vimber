import { tr, localize } from './i18n.js';
import { isConsensus, pair, targets, filterLinkTargets, linkRows, deliveryHint } from './consensus.js';
import { html, text } from './canvas-dom.js';
import { esc } from './ansi.js';
import { shortcut, keyHint } from './bindings/runtime.js';
import { icon } from './plugins/ui.js';

// Reuse the field across searches, polling and saves. Replacing it with the
// result rows would lose the insertion point and interrupt IME composition.
export let LINK_MENU;
localize(() => {
  LINK_MENU = `<div class="links-head"><h3></h3><button class="links-close">${tr('Done')}</button></div>
    <div class="link-search">
      <label for="link-query">${icon('search', 15)}</label>
      <input id="link-query" autocomplete="off" autocapitalize="off" spellcheck="false" aria-controls="link-list">
      <span class="link-count" role="status"></span>
      <button class="link-clear" aria-label="${tr('Clear search field')}" hidden>${icon('x', 14)}</button><kbd>/</kbd>
    </div>
    <div id="link-list" class="link-list" role="group"></div>
    <p></p>
    <div class="keys"></div>`;
});

export function createLinkPicker(pop, { rt, graph, files, snaps, titleOf, highlight, toggle, close, renderGuide }) {
  const find = selector => pop.querySelector(selector);
  const visible = () => rt.links && !rt.help;
  const options = m => targets(graph, m.source, m.detachOnly);
  const matches = (m, list = options(m)) => filterLinkTargets(list, m.query, titleOf);

  function open(source, detachOnly) {
    const list = targets(graph, source, detachOnly);
    const first = list.find(c => pair(c, source).linked) || list[0];
    return { source, detachOnly, selected: first?.id, query: '', searching: false, composing: false };
  }

  function paint(reselect = false) {
    const m = rt.links, all = options(m), rows = matches(m, all);
    const sessions = isConsensus(m.source);
    // A background refresh must not silently redirect Enter to a different ID.
    if (reselect && !rows.some(c => c.id === m.selected)) m.selected = rows[0]?.id;
    const selected = rows.find(c => c.id === m.selected);
    highlight(selected?.id);
    const actionTitle = sessions ? (m.detachOnly ? tr('Unlink session') : tr('Link session')) :
      (m.detachOnly ? tr('Unlink shared context') : tr('Link shared context'));
    text(find('h3'), actionTitle + ' · ' + titleOf(m.source));
    const input = find('#link-query'), label = sessions ? tr('Search by session title or agent') : tr('Search context titles');
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    if (!m.composing && input.value !== m.query) input.value = m.query;
    find('.link-clear').hidden = !m.query;
    find('kbd').hidden = m.searching || !!m.query;
    text(find('kbd'),shortcut('links.search'));
    text(find('.link-count'), rows.length + ' / ' + all.length);
    const list = find('.link-list');
    list.setAttribute('aria-label', sessions ? tr('Session search results') : tr('Shared context search results'));
    list.style.setProperty('--link-count', Math.max(1, all.length));
    const empty = m.query.trim() ? (sessions ? tr('No matching sessions. Try another keyword.') : tr('No matching context. Try another keyword.'))
      : m.detachOnly ? tr('No links to remove') : sessions ? tr('Press {0} to create a session', shortcut('canvas.new')) : tr('Press {0} to create shared Markdown', shortcut('menu.consensus'));
    const content = linkRows(m.source, rows, selected?.id, files, snaps, rt.savingLinks, titleOf)
      || '<div class="link-empty dim">' + esc(empty) + '</div>';
    if (list.html !== content) {
      html(list, content);
      list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
    }
    const { card, note } = pair(m.source, selected) || {};
    text(find('p'), card && deliveryHint(card, note, files.get(note.id), snaps.get(card.id))
      || tr('Linked sessions read saved context on the next prompt. Unlinking keeps history.'));
    const action = m.detachOnly ? tr('Disconnect') : tr('Link or unlink');
    const scope = m.searching ? 'linkFind' : 'links';
    const step = shortcut(scope + '.down') + ' ' + shortcut(scope + '.up');
    const select = keyHint('linkFind.up','↑',true) + ' ' + keyHint('linkFind.down','↓',true);
    text(find('.keys'), rt.savingLinks ? tr('Saving links…')
      : rows.length && !selected ? `${tr('Results changed. Use')} ` + step + ` ${tr('to choose again')}`
      : m.searching ? tr('{0} choose　{1} {2}　{3} exit search', select, shortcut('linkFind.toggle'), action, shortcut('linkFind.cancel'))
      : tr('{0} search　{1} choose　{2} {3}　{4} back', shortcut('links.search'), step, keyHint('links.toggle',tr('Space / Enter'),true), action, shortcut('links.exit')));
    if (m.searching && input !== document.activeElement) input.focus({ preventScroll: true });
  }

  function search(on) {
    const m = rt.links;
    m.searching = on;
    if (!on) {
      m.query = '';
      find('#link-query').blur();
    }
    paint(true);
    renderGuide();
  }

  async function key(k, clickedId) {
    const m = rt.links;
    if (!visible() || m.composing) return;
    if (k === 'Escape' && m.searching) return search(false);
    if (rt.savingLinks) return;
    if (k === 'Escape' || k === 'q') return close();
    if (k === '/') return search(true);
    const rows = matches(m);
    if (!rows.length) return;
    const delta = ['j', 'ArrowDown', 'C-n', 'Tab'].includes(k) ? 1 : ['k', 'ArrowUp', 'C-p'].includes(k) ? -1 : 0;
    if (delta) {
      const i = rows.findIndex(c => c.id === m.selected);
      m.selected = rows[((i < 0 && delta < 0 ? 0 : i) + delta + rows.length) % rows.length].id;
      return paint();
    }
    if (k !== ' ' && k !== 'Enter') return;
    const target = rows.find(c => c.id === (clickedId ?? m.selected));
    if (!target) return paint();
    m.selected = target.id;
    await toggle(m.source, target);
    if (m.detachOnly && rt.links === m && !rt.help) paint(true);
  }

  pop.addEventListener('focusin', e => {
    if (visible() && e.target.id === 'link-query' && !rt.links.searching) search(true);
  });
  pop.addEventListener('compositionstart', e => {
    if (visible() && e.target.id === 'link-query') rt.links.composing = true;
  });
  pop.addEventListener('compositionend', e => {
    if (visible() && e.target.id === 'link-query') {
      rt.links.composing = false;
      updateQuery(e.target.value);
    }
  });
  function updateQuery(value) {
    if (rt.links.query === value) return;
    rt.links.query = value;
    paint(true);
  }
  pop.addEventListener('input', e => {
    if (visible() && e.target.id === 'link-query' && !e.isComposing && !rt.links.composing) updateQuery(e.target.value);
  });
  pop.addEventListener('click', e => {
    if (!visible() || rt.links.composing) return;
    if (e.target.closest('.link-clear')) { updateQuery(''); return search(true); }
    if (e.target.closest('.link-search')) return search(true);
    if (rt.savingLinks) return;
    if (e.target.closest('.links-close')) return close();
    const row = e.target.closest('.link-row');
    if (row && !row.disabled) key('Enter', row.dataset.target);
  });

  return { open, key, paint };
}
