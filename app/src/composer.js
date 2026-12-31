import { commandKey, onlyCommand } from './platform.js';
import { tr } from './i18n.js';
import { EditorState, EditorSelection } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { tags } from '@lezer/highlight';
import { vim, Vim, getCM } from '@replit/codemirror-vim';
import MarkdownIt from 'markdown-it';
import { esc } from './ansi.js';
import { keyHint, shortcut } from './bindings/runtime.js';
import { listTasks, taskChange } from './canvas.js';

// Share text registers with canvas y/p, keeping macro execution confined to its
// own layer. Only explicit + operations reach the macOS clipboard.
export const textRegisters = {
  get(name) {
    return Vim.getRegisterController().registers[name]?.toString() || '';
  },
  set(name, text) {
    Vim.getRegisterController().getRegister(name).setText(text);
  },
  entries() {
    return Object.entries(Vim.getRegisterController().registers)
      .filter(([key, value]) => /^[a-z"+]$/.test(key) && value.toString())
      .map(([name, value]) => ({ name, text: value.toString() }));
  },
};

const ex = new WeakMap();
for (const [name, short, action] of [
  ['write', 'w', 'write'],
  ['quit', 'q', 'close'],
  ['wq', 'wq', 'save'],
  ['xit', 'x', 'save'],
]) {
  Vim.defineEx(name, short, (cm) => queueMicrotask(() => ex.get(cm)?.[action]()));
}

const md = new MarkdownIt('commonmark', { html: false, breaks: true });
// Render local text only. Markdown on a card must never load an external asset.
md.disable(['image', 'link', 'autolink']);
const rendered = new Map();
export function noteHtml(body = '') {
  const key = body.slice(0, 3200);
  if (rendered.has(key)) return rendered.get(key);
  const out = md
    .render(listTasks(key))
    .replace(
      /<li>(<p>)?\[([ xX])\](?:\s|(?=<))/g,
      (_, para, flag) => `<li class="task${flag === ' ' ? '' : ' checked'}">${para || ''}${flag === ' ' ? '☐' : '☑'} `
    );
  if (rendered.size > 80) rendered.delete(rendered.keys().next().value);
  rendered.set(key, out);
  return out;
}

const highlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--blue)', fontWeight: 'bold' },
  { tag: [tags.emphasis, tags.strong], color: 'var(--yellow)' },
  { tag: tags.monospace, color: 'var(--green)' },
  { tag: [tags.link, tags.url], color: 'var(--magenta)' },
  { tag: [tags.processingInstruction, tags.list], color: 'var(--orange)' },
  { tag: tags.quote, color: 'var(--dim)' },
]);

const theme = EditorView.theme(
  {
    '&': { height: '100%', color: 'var(--fg)', background: 'transparent', fontSize: '15px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.72', overflow: 'auto' },
    '.cm-content': { caretColor: 'var(--blue)', padding: '13px 0' },
    '.cm-line': { padding: '0 16px' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--blue)' },
    '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--dim)' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 14px' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb,var(--blue) 6%,transparent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: 'color-mix(in srgb,var(--blue) 36%,transparent)',
    },
    '.cm-panels': { color: 'var(--fg)', backgroundColor: 'var(--ink)' },
    '.cm-vim-panel input': { color: 'inherit' },
  },
  { dark: true }
);

function markdownView(parent, title, value, at, changed) {
  return new EditorView({
    state: EditorState.create({
      doc: value,
      selection: EditorSelection.cursor(at),
      extensions: [
        vim({ status: false }),
        history(),
        drawSelection(),
        lineNumbers(),
        highlightActiveLine(),
        markdown(),
        syntaxHighlighting(highlight),
        theme,
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': title,
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
        }),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) changed(u.state.doc.toString());
        }),
      ],
    }),
    parent,
  });
}

// The two Work Station documents use the same Vim state, registers,
// Markdown highlighting and ex commands as notes. No canvas dialog stack.
export function markdownField(parent, { title, value, changed, modeChanged, write, close, next, reference }) {
  const view = markdownView(parent, title, value, value.length, changed);
  const cm = getCM(view);
  let mode = 'normal';
  const update = e => { mode = e.mode; modeChanged(mode); };
  ex.set(cm, { write, close, save: close });
  cm.on('vim-mode-change', update);
  const key = e => {
    if (e.isComposing || e.keyCode === 229 || (e.altKey && !onlyCommand(e))) return;
    let action;
    if (onlyCommand(e) && !e.shiftKey) {
      if (e.key === 'Enter') action = next;
      if (e.code === 'KeyI' || e.key === 'i') action = reference;
      if (e.code === 'KeyS' || e.key === 's') action = close;
    }
    if ((e.key === 'Escape' || (e.ctrlKey && e.key === '[')) && mode === 'normal' && !cm.state.dialog) {
      const input = cm.state.vim?.inputState;
      if (!input?.operator && !input?.keyBuffer?.length && !input?.prefixRepeat?.length && !input?.registerName) action = close;
    }
    if (action) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) action();
    }
  };
  parent.addEventListener('keydown', key, true);
  view.focus();
  Vim.handleKey(cm, 'i');
  view.dispatch({ selection: EditorSelection.cursor(value.length), scrollIntoView: true });
  return {
    focus() { view.focus(); },
    destroy() {
      parent.removeEventListener('keydown', key, true);
      ex.delete(cm);
      cm.off('vim-mode-change', update);
      view.destroy();
    },
  };
}

function layer() {
  const el = document.createElement('div');
  el.id = 'kb-layer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  document.getElementById('win').appendChild(el);
  return el;
}

export function createDialog(renderGuide) {
  const host = layer();
  let onKey, cleanup;
  function hide() {
    cleanup?.();
    cleanup = onKey = null;
    host.replaceChildren();
    host.className = '';
    host.removeAttribute('aria-label');
  }
  // Temporarily show a chooser over this editor without throwing away its Vim
  // mode, selection, scroll offset or undo history.
  function pause() {
    const prior = { className: host.className, label: host.getAttribute('aria-label'), onKey, cleanup };
    const children = [...host.childNodes];
    cleanup = onKey = null;
    host.replaceChildren();
    const restore = () => {
      hide();
      host.className = prior.className;
      host.setAttribute('aria-label', prior.label);
      host.replaceChildren(...children);
      onKey = prior.onKey;
      cleanup = prior.cleanup;
      renderGuide();
    };
    restore.dispose = prior.cleanup;
    return restore;
  }
  function open(title, html, key, kind = '') {
    hide();
    host.setAttribute('aria-label', title);
    host.className = 'visible ' + kind;
    host.innerHTML = html;
    onKey = key;
    host.querySelector('input, [data-autofocus]')?.focus();
    renderGuide();
  }
  function key(e) {
    if (!onKey) return false;
    if (e.isComposing || e.keyCode === 229) return true;
    if (onKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    return true;
  }
  function edit({
    inCard,
    title,
    subtitle,
    value,
    cursor,
    note,
    multi,
    changed,
    saved,
    finish,
    write,
    send,
    external,
    applyTemplate,
    saveTemplate,
    insertFile,
  }) {
    let editor,
      cm,
      mode = 'normal';
    const at = Math.max(0, Math.min(cursor ?? value.length, value.length));
    const action = multi ? tr('Split into drafts') : tr('Save and return');
    const keyIds = { external:'nvim', check:'send' };
    const btn = (k, label, key) => `<button type="button" data-k="${k}">${label}<kbd>${esc(keyHint('editor.' + (keyIds[k] || k), key))}</kbd></button>`;
    function checkLine() {
      const line = editor.state.doc.lineAt(editor.state.selection.main.head);
      const edit = taskChange(editor.state.doc.toString(), line.number);
      if (!edit) {
        setSaved(tr('Leave examples in code blocks unchanged'));
        editor.focus();
        return;
      }
      const { from, to, insert } = edit;
      editor.dispatch({ changes: { from: line.from + from, to: line.from + to, insert }, scrollIntoView: true });
      editor.focus();
    }
    const actions = {
      check: checkLine,
      save: () => finish(editor.state.doc.toString()),
      send: () => send(editor.state.doc.toString()),
      external: () => external(editor.state.doc.toString()),
      template: applyTemplate,
      saveTemplate,
      file: insertFile,
    };
    const key = (e) => {
      if (e.metaKey || e.ctrlKey) {
        if (inCard && commandKey(e) && e.code === 'Semicolon') {
          finish(editor.state.doc.toString(), true);
          return true;
        }
        if (e.repeat && e.key === 'Enter') return true;
        if (commandKey(e) && e.key === 'Enter') {
          if (note) checkLine();
          else actions.send();
          return true;
        }
        if (e.code === 'KeyS') {
          actions.save();
          return true;
        }
        if (commandKey(e) && e.code === 'KeyE') {
          actions.external();
          return true;
        }
        if (commandKey(e) && e.code === 'KeyT') {
          (e.shiftKey ? actions.saveTemplate : actions.template)();
          return true;
        }
        if (commandKey(e) && e.code === 'KeyP') {
          actions.file();
          return true;
        }
      }
      const input = cm.state.vim?.inputState;
      const pending = input?.operator || input?.keyBuffer?.length || input?.prefixRepeat?.length || input?.registerName;
      if ((e.key === 'Escape' || (e.ctrlKey && e.key === '[')) && mode === 'normal' && !cm.state.dialog && !pending) {
        finish(editor.state.doc.toString(), true);
        return true;
      }
      if (e.key === 'Escape' && !editor.contentDOM.contains(e.target) && !cm.state.dialog) {
        editor.focus();
        Vim.handleKey(cm, '<Esc>', 'user');
        return true;
      }
      return false; // CodeMirror owns normal, insert, visual, undo, IME and clipboard.
    };
    open(
      title,
      `<section class="kb-paper">
      <header><span class="kb-type">${note ? 'MARKDOWN' : multi ? 'BATCH' : 'DRAFT'}</span>
        <strong>${esc(title)}</strong><span id="kb-agent-status"></span><button data-k="back" aria-label="${tr('Collapse editor')}">${inCard ? `${tr('Collapse')} ` + esc(shortcut('app.back')) : esc(shortcut('editor.close'))}</button></header>
      <div class="kb-sub">${esc(subtitle)}</div>
      <div id="kb-editor"></div>
      <div class="kb-status"><b id="kb-mode"></b><span id="kb-count"></span><span id="kb-saved"></span></div>
      <footer>${btn('external', 'Neovim', '⌘E')}${btn('file', tr('Path'), '⌘P')}${btn('template', tr('Template'), '⌘T')}${btn('saveTemplate', tr('Save template'), '⇧⌘T')}
      <i></i>${btn('save', action, '⌘S')}${note ? btn('check', tr('Toggle to-do'), '⌘↵') : btn('send', tr('Preview send'), '⌘↵')}</footer>
    </section>`,
      key,
      inCard ? 'composer card-editor' : 'composer'
    );
    const count = () => {
      const doc = editor.state.doc;
      host.querySelector('#kb-count').textContent = tr('Lines {0} · Characters {1}', doc.lines, doc.length);
    };
    const writeMode = (evt) => {
      mode = evt.mode;
      const label = mode === 'insert' ? 'INSERT' : mode === 'visual' ? 'VISUAL' : mode.toUpperCase();
      host.querySelector('#kb-mode').textContent = label;
      host.querySelector('#kb-mode').dataset.mode = mode;
    };
    editor = markdownView(host.querySelector('#kb-editor'), title, value, at, text => {
      if (!editor) return;
      count();
      changed(text);
    });
    cm = getCM(editor);
    ex.set(cm, { ...actions, write, close: () => finish(editor.state.doc.toString(), true) });
    cm.on('vim-mode-change', writeMode);
    count();
    writeMode({ mode: 'normal' });
    const setSaved = (label) => {
      const node = host.querySelector('#kb-saved');
      if (node && editor) node.textContent = label;
    };
    setSaved(saved);
    editor.focus();
    Vim.handleKey(cm, 'i');
    editor.dispatch({ selection: EditorSelection.cursor(at), scrollIntoView: true });
    host.querySelectorAll('[data-k]').forEach((b) =>
      b.addEventListener('click', () => {
        if (b.dataset.k === 'back') finish(editor.state.doc.toString(), true);
        else actions[b.dataset.k]();
      })
    );
    cleanup = () => {
      ex.delete(cm);
      cm.off('vim-mode-change', writeMode);
      editor.destroy();
      editor = null;
    };
    return {
      setSaved,
      cursor: () => editor?.state.selection.main.head ?? 0,
      focus() {
        editor.requestMeasure();
        editor.focus();
      },
      insert(text) {
        editor.dispatch({ ...editor.state.replaceSelection(text), scrollIntoView: true, userEvent: 'input.paste' });
        editor.focus();
      },
    };
  }

  return { open, hide, key, edit, host, pause };
}
