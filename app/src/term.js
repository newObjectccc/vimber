// The one real terminal: an xterm.js view of an attached tmux client.

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { ImageAddon } from '@xterm/addon-image';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { Channel, invoke } from '@tauri-apps/api/core';
import { PALETTE } from './ansi.js';
import { mountCodexPreview } from './codex-preview.js';
import '@xterm/xterm/css/xterm.css';
import './codex-preview.css';

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
/* The window behind paints the background, so the terminal's stays clear. */
const theme = values => ({
  background: 'rgba(0,0,0,0)', foreground: values.foreground || '#dddddd',
  cursor: values.cursor || '#fcfcfa', cursorAccent: values.cursor_text_color || values.background || '#403e41',
  selectionBackground: values.selection_background ? values.selection_background + '80' : 'rgba(252,252,250,.28)',
  ...Object.fromEntries(NAMES.map((n, i) => [n, PALETTE[i]])),
  ...Object.fromEntries(NAMES.map((n, i) => ['bright' + n[0].toUpperCase() + n.slice(1), PALETTE[i + 8]])),
});

/*
 * WebKit's OffscreenCanvas cannot see user-installed fonts. Measure through
 * the page DOM, including when an editor later switches to GPU rendering.
 */
function openWithPageFonts(term, host) {
  const offscreen = window.OffscreenCanvas;
  window.OffscreenCanvas = undefined;
  try { term.open(host); } finally { window.OffscreenCanvas = offscreen; }
}

export class TerminalView {
  constructor(host, hooks) {
    this.host = host;
    this.hooks = hooks;
    this.generation = 0;
    this.term = null;
    this.client = null;
    this.values = {};
    new ResizeObserver(() => this.fit()).observe(host);
  }

  /** Font and colors from the appearance settings; applies to the open terminal too. */
  appearance(values) {
    this.values = values;
    if (!this.term) return;
    Object.assign(this.term.options, this.look());
    this.fit();
  }

  look() {
    return { theme: theme(this.values), fontFamily: getComputedStyle(this.host).getPropertyValue('--mono'), fontSize: this.values.font_size || 13 };
  }

  async open(target, tool, agent) {
    const generation = ++this.generation;
    this.dispose();
    let editor;
    if (tool === 'nvim') {
      try { editor = await import('./nvim-renderer.js'); }
      catch (error) { console.warn('Neovim is using the DOM renderer', error); }
      if (generation !== this.generation) return;
    }
    const term = new Terminal({
      ...this.look(), allowTransparency: true, allowProposedApi: true,
      cursorBlink: true, macOptionIsMeta: true, macOptionClickForcesSelection: true, scrollback: 0,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    openWithPageFonts(term, this.host);
    editor?.renderNeovim(term, () => this.fit());
    // Sixel and iTerm2 images, which is what lets yazi preview pictures.
    term.loadAddon(new ImageAddon());
    fit.fit();
    this.term = term;
    this.fitter = fit;
    this.target = target;

    // A macOS IME may commit a symbol via insertText without a printable
    // keydown. xterm marks *any* keydown as pending before its custom handler
    // and then ignores that first input. Keep the Shift press off the textarea
    // without cancelling it or changing shiftKey on the actual keystroke.
    term.element.addEventListener('keydown', e => {
      if (e.target === term.textarea && e.key === 'Shift' && !e.isComposing && e.keyCode !== 229) e.stopPropagation();
    }, true);

    // Host keymaps run once during window capture. Command belongs to the host.
    term.attachCustomKeyEventHandler(e => !e.metaKey);

    // Registered before attaching so replies to tmux's startup queries are not lost.
    this.pending = [];
    term.onData(data => this.send(data));
    term.onKey(({ domEvent }) => this.hooks.typed(domEvent.key, domEvent.ctrlKey));
    term.onBinary(data => this.client !== null && invoke('pty_write_binary', { client: this.client, data: [...data].map(c => c.charCodeAt(0) & 255) }));
    term.onResize(() => this.client !== null && invoke('pty_resize', { client: this.client, ...this.size() }));

    const channel = new Channel();
    channel.onmessage = message => {
      if (generation !== this.generation) return;
      if (message === 'exit') this.hooks.exit(target);
      else term.write(new Uint8Array(message));
    };
    term.focus();
    const client = await invoke('attach', { target, ...this.size(), onData: channel });
    if (generation !== this.generation) {
      invoke('detach', { client });
      return;
    }
    this.client = client;
    if (tool === 'agent' && agent === 'codex') {
      this.preview = mountCodexPreview(term, tab => invoke('codex_image_preview', { client, tab }), {
        open: tab => invoke('codex_html_preview', { client, tab }),
        close: id => invoke('close_html_preview', { client, id }),
      });
    }
    this.fit();
    invoke('pty_resize', { client, ...this.size() });
    this.pending.splice(0).forEach(data => this.send(data));
  }

  /* The pixel size tells tmux and yazi how large a cell is, for scaling images. */
  size() {
    const { cols, rows, element } = this.term, screen = element.querySelector('.xterm-screen');
    return { cols, rows, width: screen.clientWidth, height: screen.clientHeight };
  }

  send(data) {
    if (this.client === null) { this.pending?.push(data); return; }
    invoke('pty_write', { client: this.client, data });
  }

  fit() {
    if (this.term && this.host.offsetWidth) this.fitter.fit();
  }

  focus() { this.term?.focus(); }

  close() {
    this.generation++;
    this.dispose();
  }

  dispose() {
    this.preview?.dispose();
    this.preview = null;
    if (this.client !== null) invoke('detach', { client: this.client });
    this.client = null;
    this.term?.dispose();
    this.term = null;
    this.target = null;
    this.host.replaceChildren();
  }

  /** The visible buffer as text, for tests. */
  text() {
    if (!this.term) return '';
    const buffer = this.term.buffer.active;
    return Array.from({ length: this.term.rows }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true, 0, this.term.cols) ?? '').join('\n');
  }
}
