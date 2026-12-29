import { tr } from './i18n.js';
import { invoke } from '@tauri-apps/api/core';
import { esc } from './ansi.js';
import { keyHint, originalLabel, shortcut } from './bindings/runtime.js';
import { asItem } from './agent-status.js';
import { isNote, isCover, allCards } from './canvas.js';
import {
  targets,
  methodName,
  scopeName,
  titleOf,
  short,
  route,
  requiresHandover,
  excerpt,
  selectedTurns,
  dialogue,
  handover,
  locateTurn,
  forkLabel,
} from './fork-model.js';
import './fork.css';

const kb = key => `<kbd>${esc(key === '⌘↵' ? keyHint('fork.save',key) :
  key === '⇧⌘↵' ? keyHint('fork.send',key) : originalLabel('fork',String(key)))}</kbd>`;
const textField = (e) => e.target.closest?.('input,textarea');
const tabName = (t) => targets.find(([id]) => id === t)?.[1] || t;
const size = (n) => (n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KiB');
const encoder = new TextEncoder();
const bytes = (s) => encoder.encode(s).length;
const jumpScroll = (box, k) => {
  if (k === 'g' || k === 'Home') box.scrollTop = 0;
  else if (k === 'G' || k === 'End') box.scrollTop = box.scrollHeight;
  else {
    const direction = ['j', 'ArrowDown', 'PageDown', ' '].includes(k)
      ? 1
      : ['k', 'ArrowUp', 'PageUp'].includes(k)
        ? -1
        : 0;
    if (!direction) return false;
    box.scrollBy(0, direction * (['PageDown', 'PageUp', ' '].includes(k) ? box.clientHeight * 0.84 : 45));
  }
  return true;
};

export function createForks({ state, rt, reader, keyboard, agents, render, persist, go, tilde }) {
  const { dialogs } = keyboard,
    { modal } = dialogs;
  const notify = (msg) => {
    rt.msg = String(msg);
    render();
  };
  const find = (id) => allCards(state).find((c) => c.id === id);

  function family(card, parent) {
    if (!card) return notify(tr('Select a session card first'));
    const jump = (c) => {
      if (!c) return notify(tr('Parent card removed · :origin to view the fork snapshot'));
      if (state.archive.includes(c)) keyboard.reopen(c.id);
      go(c);
      rt.pane = 'canvas';
      render();
    };
    if (parent) return card.fork ? jump(find(card.fork.parent)) : notify(tr('This card has no parent fork'));
    const children = allCards(state).filter((x) => x.fork?.parent === card.id);
    if (!children.length) return notify(tr('No child cards yet · {0} to fork here', shortcut('menu.fork')));
    if (children.length === 1) return jump(children[0]);
    dialogs.choose(
      `${tr('Choose fork ·')} ` + card.title,
      children.map((c) => ({
        name: tabName(c.agent) + ' · ' + c.title,
        text: forkLabel(c.fork) + (c.archivedAt ? ` ${tr('· Archived')}` : ''),
        c,
      })),
      (row) => jump(row.c),
      () => dialogs.close()
    );
  }

  function origin(card) {
    if (!card?.fork) return notify(tr('This session has no fork snapshot'));
    const f = card.fork;
    dialogs.enter();
    modal.open(
      tr('Fork snapshot'),
      `<section class="kb-paper fork-paper fork-archive" data-phase="origin" tabindex="-1" data-autofocus>
      <header><span class="kb-type">ORIGIN</span><strong>${tr('Fork snapshot · {0}', esc(card.title))}</strong><button>${tr('Back {0}', esc(shortcut('snapshot.exit')))}</button></header>
      <div class="fork-details"><b>${esc(find(f.parent)?.title || tr('Parent card removed'))}</b>　${tr('{0} · Entries {1} · {2}', esc(forkLabel(f)), esc(f.messages), size(f.bytes))}
      <div>${tr('From　{0}　Through　{1}', esc(f.parentSid || f.parent), esc(f.through))}</div>
      <div>${tr('Folder　{0}　{1}', esc(tilde(card.cwd || card.ws)), f.branch ? esc(f.branch + ' @ ' + f.base.slice(0, 9)) : tr('Shared'))}</div></div>
      <pre tabindex="0">${tr('Reading local snapshot…')}</pre>
      <footer>${tr('This snapshot contains only the text selected at fork time. Later messages on the parent card won’t change it.')}<i></i><button>${tr('Go to parent {0}', esc(shortcut('snapshot.parent')))}</button></footer>
    </section>`,
      (e) => {
        if (['Escape', 'q'].includes(e.key)) dialogs.close();
        else if (e.key === '[') {
          pending = true;
          return true;
        } else if (e.key === 'f' && pending) up();
        else return !e.metaKey && jumpScroll(box, e.key);
        return true;
      }
    );
    let pending = false;
    const up = () => {
      dialogs.close();
      family(card, true);
    };
    const box = modal.host.querySelector('pre');
    modal.host.querySelector('header button').onclick = () => dialogs.close();
    modal.host.querySelector('footer button').onclick = up;
    invoke('fork_snapshot', { id: card.id })
      .then((text) => (box.textContent = text))
      .catch((err) => (box.textContent = String(err)));
  }

  async function open(card, names = [], point = null) {
    if (!card || isNote(card)) return notify(tr('Choose an agent card with conversation history'));
    if (isCover(state, card) && rt.pane !== 'side') return notify(tr('Press {0} to expand the group and select a session', shortcut('canvas.read')));
    if (!card.sid && !card.fork) return notify(tr('No session history yet. Finish one turn first.'));
    if (rt.recording) return notify(tr('Press {0} to finish recording the macro', shortcut('canvas.record')));
    if (rt.starting.has(card.id)) return notify(tr('Session starting. Try forking again shortly.'));
    const item = asItem(card);
    const reading = reader.card === card && rt.mode === 'read';
    const from = rt.pane;
    const available = (id) => !!agents().find((a) => a.id === id)?.available;
    const wanted = names.length ? names : [card.agent];
    const unknown = wanted.find((x) => !targets.some(([id]) => id === x));
    if (unknown) return notify(tr('Can’t fork {0} yet · Choose codex / pi / claude / droid / grok', unknown));
    let busy = false,
      discarded = false;
    function cancel() {
      if (busy) return;
      modal.hide();
      rt.mode = reading ? 'read' : 'normal';
      rt.pane = from;
      rt.msg = '';
      render();
    }
    dialogs.enter();
    modal.open(
      tr('Loading fork history'),
      `<section class="kb-prompt fork-loading" data-phase="fork-loading"><h3>${tr('Fork session')}</h3>
      <p role="status">${tr('Checking the {0} session and completed turns…', esc(tabName(card.agent)))}</p><button>${tr('Cancel {0}', esc(shortcut('loading.cancel')))}</button></section>`,
      (e) => {
        if (e.key === 'Escape' || e.key === 'q') cancel();
        return true;
      }
    );
    const loading = modal.host.firstElementChild;
    loading.querySelector('button').onclick = cancel;
    let data;
    try {
      data = await invoke('fork_history', { item });
    } catch (err) {
      if (!loading.isConnected) return;
      loading.querySelector('p').textContent = String(err);
      loading.querySelector('button').textContent = `${tr('Back')} ` + shortcut('loading.cancel');
      return;
    }
    if (!loading.isConnected) return;
    const { turns } = data;
    const end = locateTurn(turns, point);
    const opt = { end, scope: 'full', summary: '', picked: new Set(), native: true, draftOnly: false };
    const selected = new Set(wanted.filter(available));
    const missing = wanted.filter((id) => !available(id)).map(tabName);
    const summaries = new Map();
    let cursor = end,
      isolated = false,
      review = false,
      filter = '',
      failed = '';
    let visible = [];
    const focus = () => shell.focus({ preventScroll: true });
    const usable = (i) => turns[i] && (opt.scope === 'selected' ? i <= opt.end : turns[i].complete);
    const selectedList = () =>
      targets.filter(([agent]) => selected.has(agent)).map(([agent]) => ({ agent, method: route(agent, data, opt) }));
    const current = () => selectedTurns(turns, opt);
    function dismiss() {
      if (!discarded && (prompt.value.trim() || summaries.size)) {
        discarded = true;
        status.classList.add('problem');
        status.textContent = tr('Your instructions or summary have unsaved edits. Press {0} again to discard or {1} to save.', shortcut('fork.exit'), shortcut('fork.save'));
        return;
      }
      cancel();
    }
    const rowKey = (e) => {
      if (busy) return true;
      const k = e.key;
      if (discarded && k !== 'Escape' && k !== 'q') {
        discarded = false;
        paint();
      }
      if (review) {
        if (['v', 'Escape', 'q'].includes(k)) flipReview();
        else if (!e.metaKey && !e.ctrlKey) return jumpScroll(pre, k);
        else return false;
        return true;
      }
      if ((e.metaKey || e.ctrlKey) && k === 'Enter' && !e.repeat) {
        save(e.shiftKey);
        return true;
      }
      if (textField(e)) {
        if (k === 'Escape') {
          if (e.target === search) clearSearch();
          focus();
          return true;
        }
        if (e.target === search && ['Enter', 'ArrowDown', 'ArrowUp'].includes(k)) {
          if (k === 'Enter') {
            const i = visible.find(usable);
            if (i != null) {
              moveTo(i);
              clearSearch();
              focus();
            }
          } else move(k === 'ArrowUp' ? -1 : 1);
          return true;
        }
        return false;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (['Enter', ' '].includes(k) && e.target.closest?.('button')) return false;
      const target = targets.find((t) => t[2] === k);
      if (k === 'Escape' || k === 'q') {
        if (filter) clearSearch();
        else dismiss();
      } else if (k === 'j' || k === 'ArrowDown') move(1);
      else if (k === 'k' || k === 'ArrowUp') move(-1);
      else if (k === 'g' || k === 'Home') moveTo(visible.find(usable));
      else if (k === 'G' || k === 'End') moveTo(visible.findLast(usable));
      else if (k === ' ' || k === 'Enter') choose(cursor);
      else if (k === '/') search.focus();
      else if (k === 'i') prompt.focus();
      else if (k === 'r') recall.click();
      else if (k === 'v') flipReview();
      else if (k === 'w') workspace(!isolated);
      else if (k === 'n') native.click();
      else if (k === 't') fallback.click();
      else if (target) toggle(target[0]);
      else if (['1', '2', '3'].includes(k)) scope(Object.keys(scopeName)[Number(k) - 1]);
      else return false;
      return true;
    };
    modal.open(
      tr('Fork session'),
      `<section class="kb-paper fork-paper" data-phase="fork" tabindex="-1" data-autofocus>
      <header><span class="kb-type">FORK</span><strong>${tr('Fork session')}</strong><span class="fork-from">${esc(tabName(card.agent))}　/　${esc(card.title)}</span><button id="fork-close">${tr('Cancel Esc')}</button></header>
      <div class="fork-grid">
        <section class="fork-history"><div class="fork-heading"><b>${tr('Fork point')}</b><span id="fork-position"></span></div>
          <input id="fork-filter" placeholder="${tr('/ Search messages or enter a turn number')}" aria-label="${tr('Search messages or enter a turn number')}" autocomplete="off" spellcheck="false"/>
          <div class="fork-turns" role="group" aria-label="${tr('Turns in chronological order')}"></div>
          <div class="fork-help"></div>
        </section>
        <section class="fork-settings">
          <div class="fork-heading"><b>${tr('Assign to')}</b><span>${tr('Choose one or more · One card per agent')}</span></div>
          <div class="fork-agents">${targets.map(([agent, title, key]) => `<button data-target="${agent}" ${available(agent) ? '' : 'disabled'}>${kb(key)}<b>${title}</b><small></small></button>`).join('')}</div>
          <div class="fork-heading"><b>${tr('Context to include')}</b><button id="fork-view">${tr('Preview text {0}', kb('v'))}</button></div>
          <div class="fork-group">${Object.entries(scopeName)
            .map(([key, title], i) => `<button data-scope="${key}">${kb(i + 1)}${title}</button>`)
            .join('')}</div>
          <div class="fork-capture"><div id="fork-count"></div><div class="fork-teaser"></div>
          <div class="fork-summary" hidden><label for="fork-summary">${tr('Editable local excerpt. Only the text below will be transferred.')}</label><textarea id="fork-summary" rows="5" spellcheck="false"></textarea></div></div>
          <div class="fork-methods"><button id="fork-native">${tr('Native fork {0}', kb('n'))}</button><button id="fork-draft">${tr('Use a handoff draft {0}', kb('t'))}</button></div>
          <div class="fork-heading"><b>${tr('Code directory')}</b><span>${tr('{0} Switch', kb('w'))}</span></div>
          <div class="fork-group"><button data-tree="shared">${tr('Share current folder')}</button><button data-tree="separate" ${data.base ? '' : 'disabled'}>${tr('New worktree')}</button></div>
          <div class="fork-cwd"></div>
          <div class="fork-heading"><b><label for="fork-prompt">${tr('Follow-up instructions')}</label> ${kb('i')}</b>
            <span>${tr('Optional · Saved as a draft')}</span><button id="fork-recall" title="${tr('Insert an editable verification question without sending')}">${tr('Insert a check {0}', kb('r'))}</button></div>
          <textarea id="fork-prompt" rows="3" placeholder="${tr('For example, check another implementation against the constraints we agreed on.')}" spellcheck="false"></textarea>
          <div class="fork-warning"></div>
        </section>
      </div>
      <section class="fork-inspect" hidden><div class="fork-details"></div><pre tabindex="0"></pre></section>
      <footer><span role="status"></span><i></i><button id="fork-review">${tr('Save and preview {0}', kb('⇧⌘↵'))}</button><button id="fork-save"></button></footer>
    </section>`,
      rowKey
    );
    const shell = modal.host.firstElementChild;
    const $ = (s) => shell.querySelector(s),
      all = (s) => [...shell.querySelectorAll(s)];
    const prompt = $('#fork-prompt'),
      summary = $('#fork-summary'),
      list = $('.fork-turns'),
      search = $('#fork-filter');
    const recall = $('#fork-recall');
    const action = $('#fork-save'),
      send = $('#fork-review'),
      pop = $('#fork-view'),
      native = $('#fork-native'),
      fallback = $('#fork-draft');
    const pre = $('pre'),
      status = $('[role=status]'),
      close = $('#fork-close');
    const pressed = (button, value) => button.setAttribute('aria-pressed', String(value));
    const index = turns.map((t) =>
      t.messages
        .map((m) => m.text)
        .join('\n')
        .toLowerCase()
    );
    const lengths = new Map(turns.flatMap((t) => t.messages.map((m) => [m, bytes(m.text)])));
    function loadSummary() {
      // A manual edit may refer to events after an earlier cutoff. Never
      // silently carry it backwards, or lose it when revisiting this point.
      summary.value = opt.summary = summaries.get(opt.end) ?? excerpt(turns.slice(0, opt.end + 1));
    }
    function rows() {
      const q = filter.trim().toLowerCase();
      visible = turns
        .map((t, i) => i)
        .filter((i) => !q || (/^\d+$/.test(q) ? i + 1 === Number(q) : index[i].includes(q)));
      list.innerHTML =
        visible
          .map((i) => {
            const t = turns[i],
              last = t.messages.findLast((m) => m.role === 'assistant');
            return `<button data-turn="${i}" ${t.complete ? '' : 'disabled'}>
          <span class="fork-index">${String(i + 1).padStart(2, '0')}</span><span><b>${esc(short(titleOf(t), 80))}</b>
          <small>${esc(t.complete ? short(last?.text || '', 72) || tr('Complete') : tr('Incomplete · Unavailable as a fork point'))}</small></span><span class="fork-tick"></span>
        </button>`;
          })
          .join('') || `<div class="fork-none">${tr('No matching turns')}</div>`;
      paintRows();
    }
    function paintRows() {
      for (const el of list.querySelectorAll('button')) {
        const i = Number(el.dataset.turn),
          included = i <= opt.end && (opt.scope !== 'selected' || opt.picked.has(i));
        el.classList.toggle('current', i === cursor);
        el.classList.toggle('limit', i === opt.end);
        el.disabled = !usable(i);
        pressed(el, included);
        el.lastElementChild.textContent = opt.scope === 'selected' ? (included ? '✓' : '') : i === opt.end ? '⑂' : '';
      }
      list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
    }
    function clearSearch() {
      filter = search.value = '';
      rows();
    }
    function move(d) {
      const indices = visible.filter(usable);
      const i = indices.indexOf(cursor);
      moveTo(indices[i < 0 ? (d < 0 ? indices.length - 1 : 0) : Math.max(0, Math.min(indices.length - 1, i + d))]);
    }
    function moveTo(i) {
      if (i == null || !usable(i)) return;
      cursor = i;
      if (opt.scope !== 'selected' && opt.end !== i) {
        opt.end = i;
        if (opt.scope === 'summary') loadSummary();
      }
      failed = '';
      paint();
    }
    function choose(i) {
      if (i < 0) {
        move(-1);
        return;
      }
      if (!usable(i)) return;
      if (opt.scope === 'selected') opt.picked.has(i) ? opt.picked.delete(i) : opt.picked.add(i);
      moveTo(i);
    }
    function scope(key) {
      if (opt.end < 0) return;
      if (key === 'selected' && opt.scope !== key) opt.picked = new Set(turns.slice(0, opt.end + 1).map((_, i) => i));
      if (key === 'summary') loadSummary();
      opt.scope = key;
      cursor = opt.end;
      paint();
      if (key === 'summary') summary.focus();
    }
    function toggle(agent) {
      if (!available(agent)) return;
      if (selected.has(agent)) selected.delete(agent);
      else selected.add(agent);
      paint();
    }
    function workspace(separate) {
      isolated = separate && !!data.base;
      paint();
    }
    function paint() {
      const chosen = selectedList(),
        context = current(),
        ms = context.flatMap((t) => t.messages);
      const length = ms.reduce((n, m) => n + (lengths.get(m) ?? bytes(m.text)), 0);
      const live = turns[opt.end];
      const has = (method) => chosen.some((t) => t.method === method);
      const asNote = has('draft');
      const reasons = [];
      if (!live) reasons.push(turns.some((t) => t.complete) ? tr('Choose the final turn on the left first') : tr('No completed turns yet'));
      else if (!chosen.length) reasons.push(tr('Choose a receiving agent'));
      else if (!ms.length) reasons.push(opt.scope === 'summary' ? tr('Enter a summary') : tr('Select the turns to include'));
      else if (opt.scope === 'summary' && bytes(opt.summary) > 65536) reasons.push(tr('Summary exceeds 64 KiB'));
      else if (asNote && bytes(handover(context, card.agent, prompt.value)) > 65536)
        reasons.push(tr('Handoff draft exceeds 64 KiB. Select less content.'));
      $('#fork-position').textContent = live ? tr('Through turn {0} of {1}', opt.end + 1, turns.length) : tr('Choose a turn');
      $('.fork-help').textContent =
        opt.scope === 'selected' ? tr('j k to move · Space to check · 1 to reset the fork point') : tr('j k to choose the last turn · g G for first / last');
      for (const el of all('[data-target]')) {
        const id = el.dataset.target;
        pressed(el, selected.has(id));
        el.querySelector('small').textContent = el.disabled ? tr('Not installed') : methodName[route(id, data, opt)];
      }
      for (const el of all('[data-scope]')) {
        el.disabled = !live;
        pressed(el, el.dataset.scope === opt.scope);
      }
      for (const el of all('[data-tree]')) pressed(el, isolated === (el.dataset.tree === 'separate'));
      native.hidden = !data.native || !selected.has('codex') || opt.draftOnly || opt.scope !== 'full';
      pressed(native, opt.native);
      fallback.hidden = fallback.disabled = !chosen.some((t) => !requiresHandover(t.agent));
      $('.fork-methods').hidden = native.hidden && fallback.hidden;
      pressed(fallback, opt.draftOnly);
      const local = tilde(item.cwd);
      const dir = $('.fork-cwd');
      dir.textContent = isolated
        ? tr('Each fork gets a separate worktree at HEAD {0}. {1}Uncommitted files are excluded. No historical checkout is performed.', data.base.slice(0, 8), data.dirty ? tr('There are local changes. ') : '')
        : local +
          (selected.size > 1 ? ` ${tr('· Multiple agents will edit the same files.')}` : ` ${tr('· Use the files as they are now.')}`) +
          (!data.base ? ` ${tr('A separate worktree requires a Git root with a commit.')}` : '');
      dir.classList.toggle('caution', isolated ? data.dirty : selected.size > 1);
      dir.title = dir.textContent;
      const counts = tr('{0} · Entries {1} · {2}', opt.scope === 'summary' ? tr('Summary') : context.length + ` ${tr('turns')}`, ms.length, size(length));
      const after = turns.length - (opt.end + 1);
      $('#fork-count').textContent = live
        ? counts + (after ? ` ${tr('· Excludes {0} later turns', after)}` : '')
        : tr('Can’t identify a turn from the current view. Choose one manually.');
      $('.fork-summary').hidden = opt.scope !== 'summary';
      const teaser = $('.fork-teaser');
      teaser.hidden = opt.scope === 'summary';
      teaser.textContent = live ? `#${cursor + 1}　${short(turns[cursor].messages.at(-1)?.text || '', 140)}` : '';
      const notes = [];
      if (missing.length) notes.push(missing.join(tr(',')) + ` ${tr('is unavailable and will be skipped.')}`);
      if (has('native')) notes.push(tr('Codex uses local native history, including tool activity.'));
      if (has('replay')) notes.push(tr('Only visible text is transferred per turn. Attachments, tool logs and permissions are excluded.'));
      if (chosen.some((t) => t.agent === 'claude' && t.method === 'replay') && ms.at(-1)?.role === 'assistant')
        notes.push(tr('Claude also receives a history boundary notice.'));
      if (asNote) notes.push(tr('A handoff draft combines the text into one message and waits for your confirmation to send.'));
      if (turns.slice(0, opt.end + 1).some((t) => t.compacted)) notes.push(tr('History was compacted. Some earlier content may be missing.'));
      if (length > 128 * 1024) notes.push(tr('Long histories may exceed the target model’s context window.'));
      if (!notes.length) notes.push(tr('Press {0} to review the included history.', shortcut('fork.preview')));
      const warning = $('.fork-warning');
      warning.textContent = notes.join(' ');
      discarded = false;
      const draftOnly = asNote && !has('native') && !has('replay');
      status.textContent = failed || reasons[0] ||
        (draftOnly ? tr('Save as a draft first. Send only after preview and confirmation.') : tr('Saved locally. Passed to the target CLI on startup.'));
      status.classList.toggle('problem', !!failed || !!reasons.length);
      action.disabled = busy || !!reasons.length;
      action.innerHTML = (chosen.length > 1 ? tr('Save {0} forks', chosen.length) : tr('Save fork')) + ' ' + kb('⌘↵');
      send.disabled = action.disabled || !prompt.value.trim();
      pop.disabled = !ms.length;
      paintRows();
    }
    function flipReview() {
      if (pop.disabled) return;
      review = !review;
      $('.fork-grid').hidden = review;
      $('.fork-inspect').hidden = !review;
      $('footer').hidden = review;
      close.textContent = review ? `${tr('Back')} ` + shortcut('snapshot.exit') : `${tr('Cancel')} ` + shortcut('fork.exit');
      $('header strong').textContent = review ? tr('Text to transfer') : tr('Fork session');
      if (review) {
        const ctx = current(),
          tools = ctx.reduce((n, t) => n + (t.tools || 0), 0),
          attachments = ctx.reduce((n, t) => n + (t.attachments || 0), 0);
        const selection = selectedList()
          .map((x) => tabName(x.agent) + ' · ' + methodName[x.method])
          .join(tr(', '));
        $('.fork-inspect .fork-details').textContent =
          selection +
          '　' +
          $('#fork-count').textContent +
          `
${tr('Text transfer excludes {0} tool events and {1} non-text items. Check for sensitive content. Go back to narrow the selection or edit the summary if needed.', tools, attachments)}`;
        pre.textContent = dialogue(ctx, card.agent);
        pre.scrollTop = 0;
      }
      shell.dataset.phase = review ? 'origin' : 'fork';
      focus();
      render();
    }
    async function save(andSend) {
      if (busy || review || action.disabled || (andSend && send.disabled)) return;
      if (!find(card.id) || JSON.stringify(asItem(card)) !== JSON.stringify(item)) {
        failed = tr('The parent session changed. Close and reopen the fork.');
        return paint();
      }
      const context = current(),
        instruction = prompt.value;
      const choice = {
        through: turns[opt.end].id,
        seal: turns[opt.end].seal,
        scope: opt.scope,
        targets: selectedList(),
        selected: opt.scope === 'selected' ? [...opt.picked] : [],
        summary: opt.scope === 'summary' ? opt.summary : '',
        base: isolated ? data.base : null,
      };
      busy = true;
      shell.setAttribute('aria-busy', 'true');
      $('.fork-grid').inert = true;
      close.disabled = action.disabled = send.disabled = true;
      status.textContent = isolated ? tr('Checking history and creating a worktree…') : tr('Checking fork point and saving snapshot…');
      let result;
      try {
        result = await invoke('create_forks', { item, choice });
      } catch (err) {
        busy = false;
        failed = String(err);
        shell.removeAttribute('aria-busy');
        $('.fork-grid').inert = false;
        close.disabled = false;
        paint();
        focus();
        return;
      }
      if (reading) {
        rt.briefReader = false;
        reader.close();
      }
      modal.hide();
      const cards = keyboard.addForks(
        card,
        result.cards.map((c) => ({
          ...c,
          draft: c.fork.method === 'draft' ? handover(context, card.agent, instruction) : instruction,
        }))
      );
      rt.mode = 'busy';
      const saved = await persist();
      rt.mode = 'normal';
      if (!saved) return notify(tr('Fork kept on the canvas. Couldn’t save layout · :w to retry · Nothing sent'));
      if (result.errors.length) return notify(tr('Saved {0} without sending · {1}', cards.length, result.errors.join(' · ')));
      if (andSend) return keyboard.send(cards);
      const next = cards.every((c) => c.fork.method === 'draft') ? tr('i to preview send · cc to edit draft')
        : instruction.trim() ? tr('{0} to preview send', shortcut('menu.send')) : tr('{0} to open · {1} to draft', shortcut('canvas.interact'), shortcut('canvas.draft'));
      notify(tr('Forks saved · {0} · {1} · :origin for snapshot', cards.length, next));
    }
    close.onclick = () => (review ? flipReview() : dismiss());
    pop.onclick = flipReview;
    action.onclick = () => save(false);
    send.onclick = () => save(true);
    native.onclick = () => {
      opt.native = !opt.native;
      paint();
    };
    fallback.onclick = () => {
      opt.draftOnly = !opt.draftOnly;
      paint();
    };
    all('[data-target]').forEach((b) => (b.onclick = () => toggle(b.dataset.target)));
    all('[data-scope]').forEach((b) => (b.onclick = () => scope(b.dataset.scope)));
    all('[data-tree]').forEach((b) => (b.onclick = () => workspace(b.dataset.tree === 'separate')));
    list.onclick = (e) => {
      const row = e.target.closest('button[data-turn]');
      if (row && !row.disabled) {
        choose(Number(row.dataset.turn));
        focus();
      }
    };
    search.oninput = () => {
      filter = search.value;
      rows();
    };
    recall.onclick = () => {
      if (prompt.value) return;
      prompt.value =
        tr('Check the context using only the preceding conversation. Do not use tools or perform tasks. Reply in three lines, each with one sentence and a short quote. State the original goal, one correction and the final agreement, then one remaining constraint. Write “unknown” if unsupported.');
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      prompt.focus();
      prompt.select();
    };
    prompt.oninput = () => {
      recall.disabled = !!prompt.value;
      if (discarded || selectedList().some((t) => t.method === 'draft')) paint();
      else send.disabled = action.disabled || !prompt.value.trim();
    };
    summary.oninput = () => {
      opt.summary = summary.value;
      summaries.set(opt.end, opt.summary);
      paint();
    };
    rows();
    paint();
    focus();
    render();
  }
  return { open, origin, family };
}
