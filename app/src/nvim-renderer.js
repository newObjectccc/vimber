// Only loaded for the project editor. Keep the same xterm, input handlers,
// buffer and PTY when the GPU is unavailable or the context is lost.
import { WebglAddon } from '@xterm/addon-webgl';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';

// Compatibility with @xterm/addon-webgl 0.19.0. Its public renderer doesn't
// expose the transparent-cell fixes below. Fail back to DOM on API changes.
function transparentRenderer(addon, term) {
  const renderer = addon._renderer;
  const gl = renderer?._gl;
  const rects = renderer?._rectangleRenderer?.value;
  const update = rects?._updateRectangle;
  if (!gl?.canvas || typeof update !== 'function' || !renderer._charAtlas?._tmpCanvas) return null;

  // In xterm, italic/dim/extended flags share the background word. A nonzero
  // word without a color is still transparent, unless the cell is inverted.
  // Leave explicit black, selections, cursor and syntax backgrounds alone.
  const colorMode = 0x03000000, inverse = 0x04000000;
  rects._updateRectangle = function(vertices, offset, fg, bg, left, right, row) {
    if (!(bg & colorMode) && !(fg & inverse)) right = left;
    update.call(this, vertices, offset, fg, bg, left, right, row);
  };
  // Keep glyph coverage in the alpha channel instead of squaring it.
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // Attach before the addon's idle ASCII warm-up. In WebKit only an attached
  // canvas sees the page's fonts. A font/theme change can replace the atlas.
  function attach() {
    const canvas = renderer._charAtlas?._tmpCanvas;
    if (canvas && !canvas.isConnected && gl.canvas.isConnected) {
      canvas.style.display = 'none';
      term.element.append(canvas);
    }
  }
  attach();
  addon.onChangeTextureAtlas(() => queueMicrotask(attach));
  return gl.canvas;
}

export function renderNeovim(term, refit) {
  // Keep ZWJ emoji in a single cell pair, including after a renderer switch.
  term.loadAddon(new UnicodeGraphemesAddon());
  let addon;
  try {
    addon = new WebglAddon();
    term.loadAddon(addon);
    const canvas = transparentRenderer(addon, term);
    if (!canvas) return addon.dispose();
    // The addon otherwise waits three seconds before reporting a lost
    // context. Restore DOM immediately, without detaching the running nvim.
    canvas.addEventListener('webglcontextlost', () => {
      if (!canvas.isConnected) return;
      addon.dispose();
      refit();
      term.refresh(0, term.rows - 1);
    }, { capture: true, once: true });
  } catch (error) {
    addon?.dispose();
    console.warn('Neovim is using the DOM renderer', error);
  }
}
