import { tr, localize } from './i18n.js';
import { esc } from './ansi.js';
import { html, text } from './canvas-dom.js';
import { icon } from './plugins/ui.js';
import { keyHint } from './bindings/runtime.js';

// Keep the input outside the replaceable rows. Polls, keymap reloads and
// changes of selection must not interrupt composition or reset the caret.
export let HELP_MENU;
localize(() => {
  HELP_MENU = `<div class="help-bar">
    <div class="help-search" role="search" aria-label="${tr('Keyboard help')}">
      <label for="help-query">${icon('search', 16)}</label>
      <input id="help-query" aria-label="${tr('Search help')}" aria-controls="help-results" placeholder="${tr('Search categories, shortcuts, commands or descriptions')}"
        autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
      <kbd></kbd>
      <span class="help-count" role="status" aria-atomic="true"></span>
      <button data-step="-1" title="${tr('Previous result')}" aria-label="${tr('Previous result')}" hidden>${icon('down')}</button>
      <button data-step="1" title="${tr('Next result')}" aria-label="${tr('Next result')}" hidden>${icon('down')}</button>
      <button class="help-clear" title="${tr('Clear search field')}" aria-label="${tr('Clear search field')}" hidden>${icon('x', 15)}</button>
    </div>
    <button class="help-close" aria-label="${tr('Close help')}">${tr('Close')}</button>
  </div><div id="help-results"></div>`;
});

// Match literal text in the original cells. Expand only known key names so
// the highlight spans the displayed spelling (e.g. ⌘K, Ctrl+R or ⌃r).
const modifiers = { '⌘':'(?:⌘|cmd\\+|command\\+)', '⌃':'(?:⌃|ctrl\\+|control\\+)', '⇧':'(?:⇧|shift\\+)', '⌥':'(?:⌥|alt\\+|option\\+)' };
function pattern(word) {
  const keys = word.replace(/(?:cmd|command)\+/gi, '⌘').replace(/(?:ctrl|control)\+/gi, '⌃')
    .replace(/shift\+/gi, '⇧').replace(/(?:option|alt)\+/gi, '⌥');
  const escape = c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Space d and <Space>d are equivalent, but Space D runs a different action.
  const leader = /^(?:space[\s+]+|<space>)([!-~])$/i.exec(keys);
  if (leader) return new RegExp('(?:\\bSpace\\s+|\\bSpace\\+|<Space>)' + escape(leader[1]) + '(?=$|\\s|/)', 'gu');
  const parts = [...keys].map(c => modifiers[c] || escape(c));
  if (/^(?:⌘⇧|⇧⌘)/.test(keys)) {
    const [a, b] = parts;
    parts.splice(0, 2, '(?:' + a + b + '|' + b + a + ')');
  }
  return new RegExp(parts.join(''), 'giu');
}

export function helpResults(groups, query, filter) {
  const words = query.match(/space\s+[!-~](?=\s|$)|\S+/gi) || [];
  const tests = [...new Set(words)].map(pattern);
  // Mark ranges in the source text once, including overlapping query terms.
  function mark(value) {
    const text = String(value);
    const matches = tests.flatMap(test => [...text.matchAll(test)]).sort((a,b) => a.index - b.index);
    let result = '', end = 0;
    for (const m of matches) {
      const next = m.index + m[0].length;
      if (next <= end) continue;
      result += esc(text.slice(end, m.index)) + '<mark>' + esc(text.slice(Math.max(m.index, end), next)) + '</mark>';
      end = next;
    }
    return result + esc(text.slice(end));
  }
  let count = 0, body = '';
  for (const [title, rows] of groups) {
    const remaining = tests.filter(test => title.search(test) < 0);
    let table = '';
    for (const row of rows) {
      const match = tests.length && remaining.every(test => row.some(cell => String(cell).search(test) >= 0));
      if (filter && tests.length && !match) continue;
      if (match) count++;
      const format = match ? mark : esc;
      table += '<tr' + (match ? ' data-hit' : '') + '>' +
        row.map(cell => '<td>' + format(cell) + '</td>').join('') + '</tr>';
    }
    if (table) body += '<section><h3>' + (tests.length ? mark(title) : esc(title)) + '</h3><table>' + table + '</table></section>';
  }
  return { count, body: body || `<div class="help-empty"><b>${tr('No matching help entries')}</b>${tr('Try a shorter term or clear the search to see everything.')}</div>` };
}

export function createHelp(pop, { scope, initial, close, renderGuide }) {
  let input, results, bar, groups, revision, hits, index = 0, previousTop = 0;
  const panel = { scope, query: initial.trim(), searching: !!initial, composing: false, paint, key };

  function select(position, center = false) {
    results.querySelector('[aria-current]')?.removeAttribute('aria-current');
    index = hits.length ? (position + hits.length) % hits.length : 0;
    const row = hits[index];
    row?.setAttribute('aria-current', 'true');
    const counter = bar.querySelector('.help-count');
    text(counter, !panel.query ? '' : hits.length ? `${index + 1} / ${hits.length}` : tr('0 results'));
    if (row) row.scrollIntoView({ block: center ? 'center' : 'nearest' });
  }

  function update(reset = false) {
    const { body, count } = helpResults(groups, panel.query, panel.searching);
    html(results, body);
    hits = results.querySelectorAll('[data-hit]');
    bar.querySelector('kbd').hidden = panel.searching || !!panel.query;
    bar.querySelector('.help-clear').hidden = !input.value;
    for (const button of bar.querySelectorAll('[data-step]')) button.hidden = count < 2;
    if (reset) pop.scrollTop = 0;
    select(reset ? 0 : Math.min(index, count - 1), !panel.searching);
  }

  function change() {
    const value = input.value.trim();
    bar.querySelector('.help-clear').hidden = !input.value;
    if (value === panel.query) return;
    panel.query = value;
    update(true);
    if (!value) pop.scrollTop = previousTop;
  }

  function search() {
    if (!panel.searching) {
      if (!panel.query) previousTop = pop.scrollTop;
      panel.searching = true;
      update();
      renderGuide();
    }
    input.focus({ preventScroll: true });
  }

  function finish(cancel) {
    if (!cancel && panel.query && !hits.length) return;
    if (cancel || !panel.query) panel.query = input.value = '';
    panel.searching = false;
    input.blur();
    update();
    if (!panel.query) pop.scrollTop = previousTop;
    renderGuide();
  }

  function key(id, stroke) {
    if (id === 'help.search' || id === 'helpFind.select') { search(); input.select(); }
    else if (id === 'helpFind.cancel' || (id === 'popup.close' && stroke === 'Escape' && panel.query)) finish(true);
    else if (id === 'helpFind.locate') finish(false);
    else if (id === 'helpFind.down' || id === 'help.match') select(index + 1);
    else if (id === 'helpFind.up' || id === 'help.previousMatch') select(index - 1);
    else if (id === 'popup.close') close();
    else return false;
    return true;
  }

  function paint(next) {
    const first = !input;
    if (first) {
      input = pop.querySelector('#help-query');
      results = pop.querySelector('#help-results');
      bar = pop.querySelector('.help-bar');
      input.value = initial;
      input.onfocus = search;
      input.addEventListener('compositionstart', () => { panel.composing = true; });
      input.addEventListener('compositionend', () => { panel.composing = false; change(); });
      input.oninput = e => { if (!e.isComposing && !panel.composing) change(); };
      bar.onclick = e => {
        const button = e.target.closest('button');
        if (button?.matches('.help-close')) return close();
        if (panel.composing) return;
        if (button?.dataset.step) return select(index + Number(button.dataset.step));
        if (button?.matches('.help-clear')) { input.value = ''; change(); }
        if (e.target !== input) search();
      };
      results.onclick = e => {
        const row = e.target.closest('[data-hit]');
        if (row && panel.searching && !panel.composing) {
          index = Array.prototype.indexOf.call(hits, row);
          finish(false);
        }
      };
    }
    text(bar.querySelector('kbd'), keyHint('help.search', '/  ⌘F', true));
    const signature = JSON.stringify(next);
    if (signature !== revision) {
      groups = next;
      revision = signature;
      update();
    }
    if (first && panel.searching) { search(); input.select(); }
  }
  return panel;
}
