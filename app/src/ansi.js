// SGR colors of a tmux screen capture, turned into HTML for card previews.

// Monokai Pro, as in the user's kitty.conf.
export const DEFAULT_PALETTE = Object.freeze(['#403e41', '#ff6188', '#a9dc76', '#ffd866', '#fc9867', '#ab9df2', '#78dce8', '#fcfcfa',
  '#727072', '#ff6188', '#a9dc76', '#ffd866', '#fc9867', '#ab9df2', '#78dce8', '#fcfcfa']);
export const PALETTE = [...DEFAULT_PALETTE];
const inverse = { fg: '#000', bg: '#ddd' };

export function setColors(values) {
  DEFAULT_PALETTE.forEach((c, i) => { PALETTE[i] = values[`color${i}`] || c; });
  Object.assign(inverse, { fg: values.background || '#000', bg: values.foreground || '#ddd' });
}

export const esc = s => String(s).replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));

const ESCAPES = /\x1b\[[0-9;:?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Z0-9]|\x1b./g;
export const plain = s => s.replace(ESCAPES, '');

function color256(n) {
  if (n < 16) return PALETTE[n];
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
  const i = n - 16, level = v => (v ? 55 + v * 40 : 0);
  return `rgb(${level(Math.floor(i / 36))},${level(Math.floor(i / 6) % 6)},${level(i % 6)})`;
}

function apply(style, codes) {
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    if (c === 0) { style.fg = style.bg = null; style.bold = style.dim = style.inverse = false; }
    else if (c === 1) style.bold = true;
    else if (c === 2) style.dim = true;
    else if (c === 7) style.inverse = true;
    else if (c === 22) style.bold = style.dim = false;
    else if (c === 27) style.inverse = false;
    else if (c >= 30 && c <= 37) style.fg = PALETTE[c - 30];
    else if (c >= 90 && c <= 97) style.fg = PALETTE[c - 82];
    else if (c >= 40 && c <= 47) style.bg = PALETTE[c - 40];
    else if (c >= 100 && c <= 107) style.bg = PALETTE[c - 92];
    else if (c === 39) style.fg = null;
    else if (c === 49) style.bg = null;
    else if (c === 38 || c === 48) {
      const key = c === 38 ? 'fg' : 'bg';
      if (codes[i + 1] === 5) { style[key] = color256(codes[i + 2] || 0); i += 2; }
      else if (codes[i + 1] === 2) { style[key] = `rgb(${codes[i + 2] | 0},${codes[i + 3] | 0},${codes[i + 4] | 0})`; i += 4; }
    }
  }
}

function span(style, text) {
  if (!text) return '';
  let { fg, bg } = style;
  if (style.inverse) [fg, bg] = [bg || inverse.fg, fg || inverse.bg];
  const css = [fg && `color:${fg}`, bg && `background:${bg}`, style.bold && 'font-weight:700', style.dim && 'opacity:.6'].filter(Boolean).join(';');
  return css ? `<span style="${css}">${esc(text)}</span>` : esc(text);
}

export function ansiToHtml(line) {
  const style = { fg: null, bg: null, bold: false, dim: false, inverse: false };
  let out = '', last = 0;
  for (const m of line.matchAll(ESCAPES)) {
    out += span(style, line.slice(last, m.index));
    last = m.index + m[0].length;
    const sgr = /^\x1b\[([0-9;:]*)m$/.exec(m[0]);
    if (sgr) apply(style, sgr[1].split(/[;:]/).map(Number));
  }
  return out + span(style, line.slice(last));
}
