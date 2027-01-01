// The one real terminal: an xterm.js view of an attached tmux client.

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { ImageAddon } from '@xterm/addon-image';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import { Channel, invoke } from '@tauri-apps/api/core';
import { PALETTE } from './ansi.js';
import { mountAgentPreview } from './agent-html.js';
import { linuxDesktop } from './platform.js';
import '@xterm/xterm/css/xterm.css';
import './codex-preview.css';
import './agent-html.css';

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
/* The window behind paints the background, so the terminal's stays clear. */
const theme = values => ({
  background: 'rgba(0,0,0,0)', foreground: values.foreground || '#dddddd',
  cursor: values.cursor || '#fcfcfa', cursorAccent: values.cursor_text_color || values.background || '#403e41',
  selectionBackground: values.selection_background ? values.selection_background + '80' : 'rgba(252,252,250,.28)',
  ...Object.fromEntries(NAMES.map((n, i) => [n, PALETTE[i]])),
  ...Object.fromEntries(NAMES.map((n, i) => ['bright' + n[0].toUpperCase() + n.slice(1), PALETTE[i + 8]])),
});

const usesGpu = values => values.gpu_acceleration !== 'off';
const gpuRenderer = () => import('./gpu-renderer.js').catch(error => {
  console.warn('The terminal is using the DOM renderer', error);
});

/*
 * WebKit's OffscreenCanvas cannot see user-installed fonts. Measure through
 * the page DOM, including when the terminal later switches to GPU rendering.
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
    this.stopGpu = null;
    new ResizeObserver(() => this.fit()).observe(host);
  }

  /** Font, colors and renderer from the appearance settings; applies to the open terminal too. */
  async appearance(values) {
    const { term } = this, switched = usesGpu(values) !== usesGpu(this.values);
    this.values = values;
    if (!term) return;
    Object.assign(term.options, this.look());
    this.fit();
    if (!switched) return;
    const gpu = usesGpu(values) && await gpuRenderer();
    // It may have closed, or the setting changed back, during the first load.
    if (term !== this.term) return;
    this.draw(gpu);
    this.fit();
  }

  /** Both renderers share one terminal: its text, input and tmux client stay. */
  draw(gpu) {
    if (usesGpu(this.values)) this.stopGpu ||= gpu?.drawOnGpu(this.term, this.tool !== 'nvim', () => this.fit());
    else { this.stopGpu?.(); this.stopGpu = null; }
  }

  look() {
    return { theme: theme(this.values), fontFamily: getComputedStyle(this.host).getPropertyValue('--mono'), fontSize: this.values.font_size || 13 };
  }

  async open(target, tool, agent, onVisible) {
    const generation = ++this.generation;
    this.dispose();
    const gpu = usesGpu(this.values) && await gpuRenderer();
    if (generation !== this.generation) return;
    const term = new Terminal({
      ...this.look(), allowTransparency: true, allowProposedApi: true,
      cursorBlink: true, macOptionIsMeta: true, macOptionClickForcesSelection: true, scrollback: 0,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Measure emoji and flags like tmux does, or the text after them shifts.
    term.loadAddon(new UnicodeGraphemesAddon());
    openWithPageFonts(term, this.host);
    this.term = term;
    this.fitter = fit;
    this.target = target;
    this.tool = tool;
    this.draw(gpu);
    // Sixel and iTerm2 images, which is what lets yazi preview pictures.
    term.loadAddon(new ImageAddon());
    fit.fit();

    // A macOS IME may insert text before the keydown it belongs to. xterm drops
    // that text while any earlier key is still down, and its later comparison of
    // the textarea finds nothing new. Send it here and keep it out of the
    // textarea so neither path sees it. Keys without an IME reach xterm as a
    // keypress first, which already sent them.
    let sent = false, settling = false;
    term.element.addEventListener('keydown', () => { sent = false; }, true);
    term.onKey(({ domEvent }) => { sent = domEvent.type === 'keypress'; });
    // xterm sends a finished composition from a timer. This one, set after it,
    // tells when text that follows the composition no longer has to wait.
    term.element.addEventListener('compositionend', () => {
      settling = true;
      setTimeout(() => { settling = false; });
    });
    term.element.addEventListener('beforeinput', e => {
      if (e.target !== term.textarea || e.inputType !== 'insertText' || !e.data || e.isComposing) return;
      if (sent) { sent = false; return; }
      e.preventDefault();
      if (settling) setTimeout(() => term.input(e.data));
      else term.input(e.data);
    }, true);

    // Host keymaps run once during window capture. Command belongs to the host.
    term.attachCustomKeyEventHandler(e => !e.metaKey);

    // Registered before attaching so replies to tmux's startup queries are not lost.
    this.pending = [];
    term.onData(data => this.send(data));
    term.onKey(({ domEvent }) => this.hooks.typed(domEvent.key, domEvent.ctrlKey));
    term.onBinary(data => this.client !== null && invoke('pty_write_binary', { client: this.client, data: [...data].map(c => c.charCodeAt(0) & 255) }));
    term.onResize(() => this.client !== null && invoke('pty_resize', { client: this.client, ...this.size() }));

    // WebKitGTK can present an empty WebGL frame while the new view opens,
    // even after xterm has parsed the pane. Repaint once after the first
    // visible output, ignoring tmux's initial capability queries.
    if (onVisible || (linuxDesktop && this.stopGpu)) {
      const first = term.onWriteParsed(() => {
        if (this.term !== term || !this.text().trim()) return;
        first.dispose();
        onVisible?.();
        if (!linuxDesktop || !this.stopGpu) return;
        setTimeout(() => {
          if (this.term === term) term.refresh(0, term.rows - 1);
        }, 350);
      });
    }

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
    if (tool === 'agent') {
      this.preview = mountAgentPreview(term, this.host.parentElement, agent, client, this.hooks.guide);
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
    this.stopGpu?.();
    this.stopGpu = null;
    this.term = null;
    this.target = null;
    this.host.replaceChildren();
  }

  /** The visible buffer as text. */
  text() {
    if (!this.term) return '';
    const buffer = this.term.buffer.active;
    return Array.from({ length: this.term.rows }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true, 0, this.term.cols) ?? '').join('\n');
  }
}
