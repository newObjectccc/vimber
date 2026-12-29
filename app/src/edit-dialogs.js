import { tr, localize } from './i18n.js';
import { invoke } from '@tauri-apps/api/core';
import { esc } from './ansi.js';
import { keyHint, shortcut } from './bindings/runtime.js';
import { createDialog } from './composer.js';
import { titleFrom } from './model.js';
import { allCards, cardTitles, compositionId, distribute, interpolate, isNote } from './canvas.js';

function codeSpan(path) {
  const longest = Math.max(0, ...[...path.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  return ticks + (longest ? ' ' + path + ' ' : path) + ticks;
}

export let builtins;
localize(() => {
  builtins = [
    { name: tr('Code review'), text: tr('Review the changes in this workspace. List issues by severity with file locations and reproduction steps. Leave the code unchanged for now.') },
    { name: tr('Regression check'), text: tr('Reproduce the issue, add tests for edge cases and run the regression suite. Explain what you verified and which scenarios remain untested.') },
    { name: tr('Break down requirements'), text: tr('Clarify the user’s goal first. List the key flows, error cases and verifiable acceptance criteria.') },
  ];
});

export function createEditors({
  state,
  rt,
  render,
  renderGuide,
  edits,
  persist,
  openExternal,
  editorTheme,
  openWorkspace,
  follow,
  statusOf,
  send,
  report,
  backToCanvas,
  remember,
}) {
  const modal = createDialog(renderGuide);
  let active,
    epoch = 0;
  function close(msg = '', reason) {
    epoch++;
    modal.hide();
    active = null;
    rt.mode = 'normal';
    rt.msg = msg;
    render(reason);
  }
  function enter(renderNow = true) {
    epoch++;
    rt.mode = 'dialog';
    rt.toks = [];
    rt.pop = '';
    rt.msg = '';
    if (renderNow) render();
  }

  function prompt(
    title,
    initial,
    action,
    { hint = '', onCancel = () => close(), inline = false, allowEmpty = false } = {}
  ) {
    enter();
    const submit = () => {
      const value = modal.host.querySelector('input').value.trim();
      if (!allowEmpty && !value) {
        modal.host.querySelector('.kb-error').textContent = tr('Enter some text');
        return;
      }
      close();
      action(value);
      render();
    };
    modal.open(
      title,
      `<form class="kb-prompt"><label>${esc(title)}
        <input maxlength="500" autocomplete="off" spellcheck="false" /></label>
        <div class="kb-error" role="alert"></div>
        <div class="kb-prompt-hint">${tr('{0}　{1} confirm · {2} cancel', esc(hint), esc(shortcut('prompt.accept')), esc(shortcut('prompt.cancel')))}</div></form>`,
      (e) => {
        if (e.key === 'Escape') {
          onCancel();
          return true;
        }
        if (e.key === 'Enter') {
          submit();
          return true;
        }
        return false;
      },
      inline ? 'inline' : ''
    );
    const form = modal.host.querySelector('form'),
      input = form.querySelector('input');
    if (inline) {
      const rect = document.querySelector(rt.pane === 'side' ? '#side .row.sel' : '#world .cur')?.getBoundingClientRect();
      if (rect) {
        const left = rt.pane === 'side' ? rect.right + 6 : rect.left;
        form.style.left = Math.max(8, Math.min(innerWidth - form.offsetWidth - 10, left)) + 'px';
        form.style.top = Math.max(34, Math.min(innerHeight - 164, rect.top - 6)) + 'px';
      }
    }
    form.addEventListener('submit', (e) => e.preventDefault());
    input.value = initial;
    input.focus();
    input.select();
  }

  function choose(title, rows, done, cancel, hint = '') {
    enter();
    let idx = 0;
    function move(d) {
      idx = (idx + d + rows.length) % rows.length;
      modal.host.querySelectorAll('[data-item]').forEach((b, i) => b.setAttribute('aria-pressed', String(idx === i)));
      modal.host.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    }
    const pick = (i) => {
      close();
      done(rows[i]);
      render();
    };
    modal.open(
      title,
      `<section class="kb-chooser"><header><strong>${esc(title)}</strong><button data-cancel>${esc(shortcut('choose.cancel'))}</button></header>
      <div class="kb-options">${rows.map((r, i) => `<button data-item="${i}" aria-pressed="false"><b>${esc(r.name)}</b><small>${esc(r.text)}</small></button>`).join('')}</div>
      <div class="kb-prompt-hint">${tr('j k to select · Enter to use　{0}', esc(hint))}</div></section>`,
      (e) => {
        if (e.key === 'Escape' || e.key === 'q') cancel();
        else if (['j', 'ArrowDown'].includes(e.key)) move(1);
        else if (['k', 'ArrowUp'].includes(e.key)) move(-1);
        else if (e.key === 'Enter') pick(idx);
        else if (e.key === 'Tab') move(e.shiftKey ? -1 : 1);
        else return false;
        return true;
      }
    );
    modal.host.querySelector('[data-cancel]').onclick = cancel;
    modal.host.querySelectorAll('[data-item]').forEach((b, i) => (b.onclick = () => pick(i)));
    move(0);
  }

  const list = () => [...state.templates, ...builtins.filter((b) => !state.templates.some((t) => t.name === b.name))];
  function saveAs(name, text, then = () => close()) {
    if (!text.trim()) {
      then();
      report(tr('Nothing to save'));
      return;
    }
    const save = () => {
      edits.edit(state, tr('Save draft as template'), () => {
        state.templates = [{ name, text }, ...state.templates.filter((t) => t.name !== name)];
      });
      then();
      const label = tr('Saved template “') + name + tr('”');
      if (active) active.setSaved(label);
      else report(label);
    };
    if (list().some((t) => t.name === name)) {
      choose(
        tr('Replace the existing template?'),
        [
          { name: tr('Cancel'), text: tr('Keep original') },
          { name: tr('Replace “') + name + tr('”'), text },
        ],
        (item) => {
          if (item.name === tr('Cancel')) then();
          else save();
        },
        then
      );
    } else save();
  }

  function applyTemplate(cards, name) {
    const t = list().find((t) => t.name === name);
    if (!t) return report(tr('Template not found “') + name + tr('”'));
    if (cards.some((c) => state.external?.ids.includes(c.id))) return report(tr('Resume the Neovim draft first · :draftedit'));
    if (cards.some(isNote)) return report(`${tr('In the note editor, press')} ` + keyHint('editor.template','⌘T') + ` ${tr('to insert a template')}`);
    edits.edit(state, tr('Apply template'), () => distribute(cards, t.text));
    remember({ type: 'template', name });
    report(tr('Appended “{1}” to {0} cards without sending', cards.length, name));
  }
  function template(cards, sub) {
    if (cards.some(c => c.kind === 'markdown')) return report(tr('Use e to edit shared context in nvim'));
    const text = activeText(state, cards);
    if (sub.startsWith('save ')) return saveAs(sub.slice(5).trim(), text);
    if (sub.startsWith('remove ')) {
      const name = sub.slice(7).trim();
      if (!state.templates.some((t) => t.name === name)) return report(tr('No such custom template'));
      edits.edit(state, tr('Remove template'), () => {
        state.templates = state.templates.filter((t) => t.name !== name);
      });
      return report(tr('Template removed · u to undo'));
    }
    if (sub) return applyTemplate(cards, sub);
    choose(
      tr('Template · Append to draft'),
      list(),
      (t) => applyTemplate(cards, t.name),
      () => close(),
      `${tr('In editor')} ` + keyHint('editor.saveTemplate','⇧⌘T') + ` ${tr('Save custom template')}`
    );
  }

  function edit(cards, append = false, cursor, { inCard = false } = {}) {
    if (!cards.length) return;
    const skipped = cards.length > 1 ? cards.filter(c => c.kind).length : 0;
    if (skipped) cards = cards.filter((c) => !c.kind);
    if (cards[0]?.kind === 'markdown') return report(tr('Press e to edit shared context in nvim'));
    if (!cards.length) return report(tr('No sessions selected · cc edits an individual note or context card'));
    if (state.external && state.external.ids.some((id) => cards.some((c) => c.id === id))) return resumeExternal();
    const multi = cards.length > 1;
    backToCanvas();
    if (!cards.some((c) => c.id === state.cur) && state.cards.includes(cards[0])) {
      openWorkspace(cards[0].ws);
      state.cur = cards[0].id;
      follow();
    }
    // zoomCard renders once the editor is mounted and can be positioned.
    enter(!inCard);
    const one = cards[0],
      note = isNote(one);
    const key = multi ? compositionId(cards) : note ? 'body' : 'draft';
    const storage = multi ? state.batches : one;
    // Opening and closing a single card to inspect it is common. Capture
    // undo state only before the first write, not on every zoom.
    let before = inCard && !multi ? null : edits.begin(state);
    const initial = storage[key] || '';
    const value = initial + (append && initial && !initial.endsWith('\n') ? '\n' : '');
    const change = (text) => {
      if (text === storage[key] || (!text && !storage[key])) return;
      before ??= edits.begin(state);
      if (!text && multi) delete storage[key];
      else storage[key] = text;
      active?.setSaved(tr('Saving…'));
      const token = epoch;
      persist().then((ok) => {
        if (epoch === token && (storage[key] || '') === text) active?.setSaved(ok ? tr('Draft saved') : tr('Save failed · Try again'));
      });
    };
    const checkpoint = () => before &&
      edits.commit(state, note ? tr('Edit note') : multi ? tr('Edit shared draft') : tr('Edit draft'), before, { draftOnly: true });
    const finish = (text, escOnly = false) => {
      change(text);
      if (note && !one.named) {
        const title = titleFrom(text.replace(/^\s*#+\s*/, '')) || tr('New note');
        if (one.title !== title) {
          before ??= edits.begin(state);
          one.title = title;
        }
      }
      if (multi && !escOnly && text.trim()) {
        distribute(cards, text);
        delete storage[key];
      }
      checkpoint();
      const distributed = multi && !escOnly && text.trim();
      close(
        distributed
          ? tr('Appended to {0} drafts · Unsent · S to preview all', cards.length)
          : multi
            ? tr('Shared draft kept · Select the same cards and press c to continue')
            : note
              ? tr('Back on canvas')
              : tr('Draft kept on this card · Unsent'),
        before ? undefined : 'zoom'
      );
      if (distributed) {
        rt.mode = 'visual';
        rt.visual = { style: 'pick', ids: new Set(cards.map((c) => c.id)), anchor: cards[0].id };
        render();
      }
      if (before) persist();
    };
    const pauseEditor = () => {
      const view = active,
        restore = modal.pause();
      active = null;
      const resume = () => {
        enter(false);
        restore();
        active = view;
        active.focus();
        render();
        const token = epoch,
          text = storage[key];
        persist().then((ok) => {
          if (epoch === token && storage[key] === text) active?.setSaved(ok ? tr('Draft saved') : tr('Save failed · Try again'));
        });
      };
      resume.commit = () => {
        checkpoint();
        restore.dispose();
      };
      return resume;
    };
    const suspend = () => {
      const at = active.cursor();
      checkpoint();
      close();
      return at;
    };
    const titleOf = cardTitles(state.cards);
    const subtitle = multi
      ? cards.map((c) => c.agent + ' · ' + titleOf(c)).join(' / ') + `　${tr('{0} to append to each draft, {1} to keep the shared draft', keyHint('editor.save','⌘S'), shortcut('editor.close'))}`
      : (note ? `${tr('Markdown note ·')} ` + shortcut('editor.send') + ` ${tr('Toggle to-do')}` : one.agent + ` ${tr('· Draft only')}`) + '　' + one.ws;
    active = modal.edit({
      inCard,
      title: multi ? `${tr('Shared draft ·')} ` + cards.length + ` ${tr('sessions')}` : titleOf(one),
      subtitle: (skipped ? `${tr('Skipped {0} notes or context cards', skipped)}　` : '') + subtitle,
      value,
      note,
      multi,
      cursor,
      saved: tr('Autosave'),
      changed: change,
      finish,
      write: async () => {
        const token = epoch;
        const ok = await persist();
        if (epoch === token) active?.setSaved(ok ? tr('Saved locally') : tr('Write failed · :w to retry'));
      },
      send: (text) => {
        if (multi && !text.trim()) {
          active.setSaved(tr('Enter a shared draft first'));
          return;
        }
        if (!text.trim()) {
          active.setSaved(tr('Enter a draft first'));
          return;
        }
        if (rt.recording) {
          active.setSaved(tr('Press Esc for the canvas, then q to stop recording'));
          return;
        }
        change(text);
        if (cards.some((c) => !state.cards.includes(c))) return active.setSaved(tr('Restore the card from the sidebar before previewing'));
        send(cards, { common: multi ? text : '', pause: pauseEditor });
      },
      external: async (text) => {
        if (state.external) return active.setSaved(tr('Another Neovim draft is open. Use :draftedit to reattach first.'));
        const at = suspend();
        enter();
        const fail = (err) => {
          close();
          if (state.external) report(String(err) + ` ${tr('· :draftedit to retry')}`);
          else {
            edit(cards, false, at);
            active?.setSaved(String(err));
          }
        };
        modal.open(tr('Start Neovim'), `<section class="kb-prompt">${tr('Opening Neovim…')}</section>`, () => true);
        try {
          const target = await invoke('begin_draft', { text, cwd: one.ws, theme: editorTheme?.() });
          state.external = { target, ids: cards.map((c) => c.id), before: text };
          if (!(await persist())) throw new Error(tr('Couldn’t save the external editor reference. Retry with :w first.'));
          close();
          await openExternal(target);
        } catch (err) {
          fail(err);
        }
      },
      applyTemplate() {
        const restore = pauseEditor();
        choose(
          tr('Choose template'),
          list(),
          (t) => {
            restore();
            active.insert(multi ? t.text : interpolate(t.text, one));
          },
          restore
        );
      },
      saveTemplate() {
        if (!storage[key]?.trim()) return active.setSaved(tr('Enter some text before saving a template'));
        const restore = pauseEditor();
        prompt(tr('Save as template'), '', (name) => saveAs(name, storage[key] || '', restore), {
          hint: tr('Supports {{title}}, {{project}} and {{agent}}'),
          onCancel: restore,
        });
      },
      insertFile() {
        const restore = pauseEditor();
        pathPicker(
          one.ws,
          (path) => {
            restore();
            active.insert(codeSpan(path));
          },
          restore
        );
      },
    });
    active.cards = cards;
    updateStatus();
    change(value);
  }

  function updateStatus() {
    if (!active?.cards) return;
    const node = modal.host.querySelector('#kb-agent-status');
    if (!node) return;
    const cards = active.cards;
    const waiting = cards.filter((c) => statusOf(c) === 'waiting').length;
    const working = cards.filter((c) => statusOf(c) === 'working').length;
    const status = cards.length === 1 ? statusOf(cards[0]) : waiting ? 'waiting' : working ? 'working' : '';
    node.className = 'st s-' + status;
    node.textContent =
      !status || status === 'note' ? '' : '● ' + (cards.length > 1 ? (waiting || working) + ' ' : '') + status;
  }

  async function resumeExternal() {
    const pending = state.external;
    if (!pending) return report(tr('No Neovim draft to resume'));
    enter();
    modal.open(tr('Resume Neovim'), `<section class="kb-prompt">${tr('Resuming Neovim draft…')}</section>`, () => true);
    try {
      const data = await invoke('read_draft', { target: pending.target });
      if (state.external !== pending) return;
      if (data === null) {
        close();
        await openExternal(pending.target);
        return;
      }
      const cards = pending.ids.map((id) => allCards(state).find((c) => c.id === id));
      if (cards.some((c) => !c)) throw new Error(tr('Original card removed. The draft file is still available.'));
      const text = data.replace(/\r?\n$/, '');
      if (data !== pending.before && text !== pending.before) {
        const target = cards.length > 1 ? state.batches : cards[0];
        const key = cards.length > 1 ? compositionId(cards) : isNote(cards[0]) ? 'body' : 'draft';
        edits.edit(state, tr('Neovim editor'), () => {
          target[key] = text;
        });
      }
      state.external = null;
      if (!(await persist())) {
        state.external = pending;
        throw new Error(tr('Couldn’t save to disk. The external file has been kept.'));
      }
      await invoke('forget_draft', { target: pending.target }).catch(() => {});
      if (state.cards.includes(cards[0])) {
        openWorkspace(cards[0].ws);
        state.cur = cards[0].id;
        follow();
      }
      edit(cards);
    } catch (err) {
      close(String(err) + ` ${tr('· :draftedit to retry, :draftcancel to keep the built-in draft')}`);
    }
  }

  function pathPicker(root, done, cancel) {
    enter();
    modal.open(
      tr('Insert project path'),
      `<section class="kb-chooser"><header><strong>${tr('Insert project path')}</strong><button data-cancel>${esc(shortcut('file.cancel'))}</button></header>
      <input aria-label="${tr('Relative path')}" placeholder="${tr('Type a file or subfolder name')}" spellcheck="false" />
      <div class="kb-options"></div><div class="kb-prompt-hint">${tr('Tab to enter folder · ↑ ↓ to choose · Enter to insert')}</div></section>`,
      (e) => {
        if (e.key === 'Escape') cancel();
        else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) move(1);
        else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) move(-1);
        else if (e.key === 'Tab' || e.key === 'Enter') {
          const latest = request;
          latest.then(() => {
            if (options.isConnected && request === latest) pick(idx, e.key === 'Tab');
          });
        } else return false;
        return true;
      }
    );
    const input = modal.host.querySelector('input'),
      options = modal.host.querySelector('.kb-options');
    let rows = [],
      idx = 0,
      seq = 0,
      request;
    const move = (n) => {
      if (!rows.length) return;
      idx = (idx + n + rows.length) % rows.length;
      [...options.children].forEach((b, i) => b.setAttribute('aria-pressed', String(idx === i)));
      options.children[idx]?.scrollIntoView({ block: 'nearest' });
    };
    const pick = (i, tab) => {
      const path = rows[i] || input.value.trim();
      if (!path) return;
      if (tab) {
        input.value = path;
        request = load();
        input.focus();
      } else {
        close();
        done(path);
      }
    };
    async function load() {
      const token = ++seq;
      rows = [];
      idx = 0;
      try {
        const list = await invoke('project_paths', { root, input: input.value });
        if (token !== seq || !options.isConnected) return;
        rows = list;
        options.innerHTML =
          rows.map((x) => `<button>${esc(x)}</button>`).join('') || `<small>${tr('No match. Press Enter to insert what you typed.')}</small>`;
        [...options.querySelectorAll('button')].forEach((b, i) => (b.onclick = () => pick(i, false)));
        move(0);
      } catch (err) {
        if (seq === token) options.textContent = String(err);
      }
    }
    modal.host.querySelector('[data-cancel]').onclick = cancel;
    input.oninput = () => {
      request = load();
    };
    request = load();
  }

  return { modal, updateStatus, edit, prompt, choose, close, enter, template, resumeExternal, templates: list };
}

export function activeText(state, cards) {
  if (!cards.length) return '';
  if (cards.length > 1) return state.batches[compositionId(cards)] || '';
  return isNote(cards[0]) ? cards[0].body || '' : cards[0].draft || '';
}
