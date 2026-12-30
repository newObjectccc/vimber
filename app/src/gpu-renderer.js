// Loaded with the first terminal. Keep the same xterm, input handlers, buffer
// and PTY when the GPU is unavailable, its context is lost or it is turned off.
import { WebglAddon } from '@xterm/addon-webgl';

// Coding fonts draw signs like => and != as one. The page finds them by itself,
// the GPU draws cell by cell unless told which cells of a row belong together.
// xterm's own joiners read every cell for that. Long rows of signs stay apart,
// a glyph as wide as a line would not fit the cache.
const SIGNS = /[!#$%&*+\-./:<=>?@\\^_|~]{2,}/g;
function joinSigns(line) {
  const ranges = [], columns = [], text = line.translateToString(true, 0, line.length, columns);
  for (const { 0: { length }, index } of text.matchAll(SIGNS)) {
    const end = columns[index] + length;
    for (let x = columns[index], from = x; x++ < end;) {
      if (x < end && line.getFg(x) === line.getFg(from) && line.getBg(x) === line.getBg(from)) continue;
      if (x - from > 1 && x - from <= 8) ranges.push([from, x]);
      from = x;
    }
  }
  return ranges;
}

// The addon leaves its cursor timer running, which keeps a closed terminal alive.
function disposeAddon(addon) {
  addon._renderer?._cursorBlinkStateManager?.dispose();
  addon.dispose();
}

// Compatibility with @xterm/addon-webgl 0.19.0. Its public renderer doesn't
// expose the fixes below. Fail back to DOM on API changes.
function adapt(addon, term, ligatures, refit) {
  const renderer = addon._renderer, gl = renderer?._gl;
  const rects = renderer?._rectangleRenderer?.value, atlas = renderer?._charAtlas;
  const update = rects?._updateRectangle, updateModel = renderer?._updateModel, createPage = atlas?._createNewPage;
  const resize = renderer?.handleResize, rescale = renderer?.handleDevicePixelRatioChange;
  const size = renderer?._charSizeService;
  const used = [gl?.canvas, size, renderer?._characterJoinerService?.getJoinedCharacters, update, updateModel, createPage, resize, rescale, renderer?._clearModel, renderer?._glyphRenderer?.value?._atlasTextures,
    atlas?._tmpCanvas, atlas?.pages, atlas?._activePages, atlas?._cacheMap, atlas?._cacheMapCombined];
  if (!used.every(Boolean) || !('width' in size && '_requestClearModel' in atlas)) return null;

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

  if (ligatures) renderer._characterJoinerService = { getJoinedCharacters: row => joinSigns(term._core.buffer.lines.get(row)) };
  // The addon cuts a fraction of a pixel off the cell width, so letters of a
  // font half a pixel wider touch. Give it the nearest whole pixel.
  renderer._charSizeService = Object.create(size, { width: { get: () => Math.round(size.width * devicePixelRatio) / devicePixelRatio } });
  // The addon rounds its size on the page to whole CSS pixels but not the
  // canvas, so an odd number of screen pixels is stretched by one and all text
  // blurs. Add the missing pixel to the canvas and keep drawing where it was.
  function sharpen() {
    const { canvas } = gl, { width, height } = canvas;
    canvas.width = parseInt(canvas.style.width) * devicePixelRatio;
    canvas.height = parseInt(canvas.style.height) * devicePixelRatio;
    gl.viewport(0, canvas.height - height, width, height);
  }
  // Resizing empties the canvas. The terminal is fitted after the frame's
  // callbacks have run, so xterm's own redraw would leave one frame blank.
  renderer.handleResize = function(cols, rows) {
    resize.call(this, cols, rows);
    sharpen();
    this.renderRows(0, rows - 1);
  };

  // Cells are a whole number of screen pixels wide, so a display with another
  // scale fits more or fewer of them.
  renderer.handleDevicePixelRatioChange = function() {
    rescale.call(this);
    refit();
  };

  // The GPU takes 16 pages of cached glyphs. When a long session fills them,
  // the addon merges pages in the middle of a frame: cells it already placed
  // then show other glyphs, and every later frame is drawn in full. Drop all
  // cached glyphs instead, which no other open terminal shares, and place the
  // screen again. A screen that fills the pages alone, like a picture made of
  // colored blocks, still merges and is placed once more.
  renderer._updateModel = function(start, end) {
    const atlas = this._charAtlas, textures = this._glyphRenderer.value._atlasTextures;
    let emptied = false;
    atlas._createNewPage = function() {
      if (!emptied && this.pages.length >= textures.length) {
        emptied = this._requestClearModel = true;
        for (const { canvas } of this.pages) canvas.width = canvas.height = 0;
        this.pages.length = this._activePages.length = 0;
        this._overflowSizePage = undefined;
        this._cacheMap.clear();
        this._cacheMapCombined.clear();
      }
      return createPage.call(this);
    };
    updateModel.call(this, start, end);
    for (let pass = 0; atlas._requestClearModel && pass < 3; pass++) {
      atlas._requestClearModel = false;
      this._clearModel(true);
      updateModel.call(this, 0, term.rows - 1);
      // A page can carry the same version number as the one it replaced.
      for (const texture of textures) texture.version = -1;
    }
    // A second draw in one frame, as after a resize, would thicken the text.
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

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
  return gl;
}

/** Draws `term` with the GPU. Returns a function that hands it back to the page, or nothing if that failed. */
export function drawOnGpu(term, ligatures, refit) {
  let addon;
  try {
    addon = new WebglAddon();
    term.loadAddon(addon);
    const gl = adapt(addon, term, ligatures, refit);
    if (!gl) return disposeAddon(addon);
    addon._renderer.handleResize(term.cols, term.rows);
    const layers = [...term.element.querySelectorAll('canvas')];
    let stopped = false;
    function stop() {
      if (stopped) return;
      stopped = true;
      disposeAddon(addon);
      // A removed canvas keeps its pixels and the frame it last showed until
      // WebKit collects garbage, tens of MB for every session visited. Empty
      // them, let one clear pixel replace that frame, then free the context.
      const pages = addon._renderer._charAtlas.pages.map(page => page.canvas);
      for (const canvas of [...layers, ...pages]) canvas.width = canvas.height = 1;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.canvas.style.cssText = 'position:fixed;top:0;width:1px;height:1px;pointer-events:none';
      document.body.append(gl.canvas);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        gl.canvas.remove();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }));
    }
    // The addon otherwise waits three seconds before reporting a lost
    // context. Restore DOM immediately, without detaching the session.
    gl.canvas.addEventListener('webglcontextlost', () => {
      if (stopped) return;
      stop();
      refit();
      term.refresh(0, term.rows - 1);
    }, true);
    return stop;
  } catch (error) {
    if (addon) disposeAddon(addon);
    console.warn('The terminal is using the DOM renderer', error);
  }
}
