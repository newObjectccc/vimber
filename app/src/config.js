import { tr, localize } from './i18n.js';
// Appearance settings: a kitty-style `key value` file plus temporary `:set` overrides.
import { DEFAULT_PALETTE } from './ansi.js';

// Neovim can truncate a file before rewriting it. Never promote that brief
// empty or partial read to the last working configuration. Startup and the
// usual unchanged poll still need just one IPC request.
export async function readConfigChange(read, previous) {
  let candidate;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 32));
    const lines = await read();
    const raw = JSON.stringify(lines);
    if (raw === previous) return null;
    if (!previous || raw === candidate) return { lines, raw };
    candidate = raw;
  }
  // The editor is still writing. Leave the current settings until next poll.
  return null;
}

const number = (min, max, integer) => raw => {
  const n = Number(raw);
  return raw !== '' && Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n))
    ? { value: n } : { error: tr('Expected {2} from {0} to {1}', min, max, integer ? tr('an integer') : tr('a number')) };
};
const color = raw => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (!m) return { error: tr('Expected a #rrggbb color') };
  return { value: '#' + (m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1]).toLowerCase() };
};
// kitty also writes fonts as family="Name" style=...
const family = raw => {
  const value = (/family=(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(raw)?.slice(1).find(Boolean) ?? raw).replace(/^["']|["']$/g, '').trim();
  return value && !/[";{}<>\\]/.test(value) ? { value } : { error: tr('Expected a font name') };
};

export const KEYS = {
  motion: raw => ['auto', 'off'].includes(raw) ? { value: raw } : { error: tr('Use auto (follow system) or off') },
  gpu_acceleration: raw => ['on', 'off'].includes(raw) ? { value: raw } : { error: tr('Use on or off') },
  background_opacity: number(0, 1),
  background_blur: number(0, 100, true),
  font_family: family,
  font_size: number(6, 72),
  window_padding_width: number(0, 200),
  sidebar_width: number(200, 480, true),
  foreground: color, background: color, cursor: color, cursor_text_color: color, selection_background: color,
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`color${i}`, color])),
};

const ALIASES = { opacity: 'background_opacity', transparent: 'background_opacity', blur: 'background_blur', font: 'font_family', size: 'font_size', padding: 'window_padding_width', gpu: 'gpu_acceleration' };
export const keyOf = name => Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;

export function parseValue(key, raw) {
  if (raw.trim() === 'auto' && ['background_blur', 'font_size', 'window_padding_width', 'selection_background'].includes(key)) return { value: undefined };
  return Object.hasOwn(KEYS, key) ? KEYS[key](raw.trim()) : { error: tr('Unknown setting') };
}

/**
 * `lines` come from the file and everything it includes. A bad line keeps the
 * value that was in effect before. Included files are usually kitty themes, so
 * settings they have that we don't are skipped quietly.
 */
export function parseConfig(lines, previous = {}, sources = {}) {
  const values = {}, errors = [];
  for (const { file, line, text, included, error } of lines) {
    const at = tr('{0} line {1}', file, line);
    if (error) { errors.push(tr('{0}: {1}', at, error)); continue; }
    const m = /^\s*([^\s#]+)(?:\s+(.*?))?\s*$/.exec(text);
    if (!m) continue;
    // "# note" after a value is a comment; "#2d2a2e" is a color.
    const key = keyOf(m[1]), raw = (m[2] ?? '').replace(/\s+#(?:\s.*)?$/, '');
    if (included && (!Object.hasOwn(KEYS, key) || raw === 'none')) continue;
    const parsed = parseValue(key, raw);
    if (!parsed.error) {
      if (parsed.value === undefined) delete values[key];
      else values[key] = parsed.value;
      sources[key] = { file, line, included };
    }
    else {
      errors.push(tr('{0}: {1} {2}', at, m[1], parsed.error));
      if (Object.hasOwn(previous, key)) values[key] = previous[key];
    }
  }
  return { values, errors };
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = channels => `rgb(${channels.join(',')})`;
const luminance = channels => channels.reduce((sum, c, i) => {
  const n = c / 255;
  return sum + [.2126, .7152, .0722][i] * (n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
}, 0);
export const lightBackground = hex => !!hex && luminance(rgb(hex)) > .3;
// Small app labels sit on tinted surfaces. Keep the Neovim/ANSI palette
// untouched and adjust only UI roles that would fade into the window.
function readable(color, base, light, minimum = 5) {
  const bg = luminance(base) + .05, end = light ? [0, 0, 0] : [255, 255, 255];
  for (let step = 0; step <= 20; step++) {
    const candidate = mix(color, end, step / 20);
    const fg = luminance(candidate) + .05;
    if ((light ? bg / fg : fg / bg) >= minimum) return candidate;
  }
  return end;
}
// A filled command, mode label or selection can be much darker than the
// window. Choose its text using the fill, independently of the window scheme.
const onFill = channels => luminance(channels) > .179 ? '#000' : '#fff';

/**
 * CSS custom properties the theme overrides. Anything the theme does not set
 * is left out, so the stylesheet's own value applies.
 */
export function themeVars(values) {
  const vars = {};
  const bg = values.background;
  const light = lightBackground(bg);
  const fg = values.foreground || (light ? '#202124' : undefined);
  if (fg) vars['--fg'] = fg;
  if (bg) {
    const base = rgb(bg), bar = light ? mix(base, rgb(fg), .06) : mix(base, [0, 0, 0], .2);
    vars['--scheme'] = light ? 'light' : 'dark';
    if (light) vars['--workspace-tone'] = '70%';
    vars['--panel'] = base.join(',');
    vars['--bar'] = bar.join(',');
    vars['--ink'] = `rgb(${bar.join(',')})`;
  }
  if (fg || bg) {
    const front = rgb(fg || '#dddddd'), back = rgb(bg || '#1b1a1d');
    const dim = mix(front, back, .4);
    vars['--dim'] = css(values.roles ? readable(dim, back, light, 4.5) : dim);
    vars['--line'] = `rgb(${mix(back, front, .16).join(',')})`;
    vars['--card-line'] = `rgb(${mix(back, front, .16).join(',')})`;
    const archived = mix(front, back, .55);
    vars['--old'] = css(values.roles ? readable(archived, back, light, 4.5) : archived);
  }
  /* Light themes often have pale accents, too faint for the small labels here. */
  if (light) vars['--agent-tint'] = '38%';
  for (const [i, name] of ['red','green','yellow','orange','magenta','blue'].entries()) {
    const color = values['color' + (i + 1)];
    if (!color && !bg) continue;
    const channels = rgb(color || DEFAULT_PALETTE[i + 1]);
    const role = values.roles?.[name];
    const fill = role ? readable(rgb(role), rgb(bg), light) : light ? mix(channels, rgb(fg), .4) : channels;
    if (light || color) vars['--' + name] = light || role ? css(fill) : color;
    vars['--on-' + name] = onFill(fill);
  }
  if (values.roles) {
    if (light) vars['--paper-strength'] = '1.4';
    vars['--agent-blue'] = css(readable(rgb(values.color12), rgb(bg), light));
    vars['--agent-orange'] = vars['--orange'];
    vars['--agent-green'] = vars['--green'];
    vars['--agent-purple'] = vars['--magenta'];
    vars['--agent-yellow'] = vars['--yellow'];
  }
  if (values.cursor) vars['--caret'] = values.cursor;
  if (values.cursor || fg) vars['--on-caret'] = onFill(rgb(values.cursor || fg));
  if (values.selection_background) {
    vars['--selection'] = values.selection_background;
    vars['--on-selection'] = onFill(rgb(values.selection_background));
  }
  return vars;
}

export const windowColor = (values, opacity) => `rgba(${values.background ? rgb(values.background).join(',') : '0,0,0'},${opacity})`;

/**
 * The default chain already renders the Sarasa builds well (and keeps the huge
 * Nerd build away from Chinese text), so naming one of them keeps that chain.
 */
export function fontChain(name, base) {
  if (!name || /^sarasa (mono|term) sc( nerd)?$/i.test(name)) return base;
  return `"${name}",${base}`;
}

export const appearanceFile = 'appearance.conf';
export const ALPHAS = [.5, .3, .75, 1];
let colors;
localize(() => {
  colors = [tr('Black'), tr('Red'), tr('Green'), tr('Yellow'), tr('Blue'), tr('Magenta'), tr('Cyan'), tr('White')];
});
// 'auto' is a real selectable value when a single number or color cannot
// represent the built-in behavior.
let fields;
export let settings;
localize(() => {
  fields = [
    ['background_opacity', tr('Window opacity'), String(ALPHAS[0]), tr('0–1. Lower values are more transparent. Try 0.01, 0.65 or 0.99.')],
    ['background_blur', tr('Background blur'), 'auto', tr('Integer from 0 to 100. Use 0 to disable, or try 8.'), tr('System material')],
    ['window_padding_width', tr('Terminal padding'), 'auto', tr('0–200 px on all sides. Panel padding is limited to 8–40 px.'), tr('10 px vertical / 14 px horizontal')],
    ['sidebar_width', tr('Sidebar width'), '250', tr('200–480 px, whole numbers. Narrow windows reserve 600 px for the canvas.')],
    ['motion', tr('Transitions'), 'auto', tr('auto follows Reduce Motion. off disables transitions.')],
    ['gpu_acceleration', tr('GPU acceleration'), 'on', tr('on draws terminals with the GPU and uses less CPU. Falls back automatically if the GPU is unavailable. off always uses standard rendering.')],
    ['font_family', tr('Font'), 'Sarasa Mono SC', tr('Uses the bundled narrow font first, with system fonts for missing glyphs.')],
    ['font_size', tr('Font size'), 'auto', tr('6–72 px. A custom size applies to the terminal and reader.'), tr('Terminal 13 / reader 14 px')],
    ['foreground', tr('Text color'), '#dddddd', tr('Interface text adjusts automatically on light backgrounds')],
    ['background', tr('Window background'), '#000000', tr('When specified, panels and the status bar use this color too')],
    ['cursor', tr('Cursor color'), '#fcfcfa', tr('Terminal cursor and text caret')],
    ['cursor_text_color', tr('Text under cursor'), '#403e41', tr('Matches the window background when specified')],
    ['selection_background', tr('Selection color'), 'auto', tr('Custom terminal selections use 50% opacity'), tr('Terminal #fcfcfa 28% / UI #78dce8')],
    ...DEFAULT_PALETTE.map((hex,i) => ['color' + i, 'ANSI ' + (i >= 8 ? tr('Bright ') : '') + colors[i % 8], hex, i > 0 && i < 7 ? tr('Terminal, previews and interface accents') : tr('Terminal and previews')]),
  ];
  settings = fields.map(([id,label,value,detail,auto],i) => ({
    id, label, value, detail, auto, section:i < 6 ? tr('Window') : i < 8 ? tr('Font') : i < 13 ? tr('Colors') : tr('Terminal palette'),
    aliases: Object.keys(ALIASES).filter(k => ALIASES[k] === id),
  }));
});
export const defaultValue = field => field.auto || field.value;
export function effectiveValue(field, values) {
  if (field.id === 'cursor_text_color') return values.cursor_text_color || values.background || field.value;
  return String(values[field.id] ?? defaultValue(field));
}

export function appearancePositions(lines) {
  const positions = new Map();
  for (const {file, included, line, text} of lines) {
    if (file !== appearanceFile || included) continue;
    const match = /^\s*(#\s*)?(\w+)\s+/.exec(text);
    const key = match && keyOf(match[2]);
    if (key && Object.hasOwn(KEYS,key) && (!match[1] || !positions.has(key))) positions.set(key,line);
  }
  return positions;
}

// Older Vimber templates have no row to jump to for these settings. Only
// offer commented examples when explicitly opening a generated file.
const ADDED = ['sidebar_width', 'gpu_acceleration'];
export function appearanceTarget(lines, positions, id) {
  const row = positions.get(id), missing = ADDED.filter(key => !positions.has(key));
  if (!missing.length || !lines.some(l => l.file === appearanceFile && !l.included &&
      l.line === 1 && /^# Vimber · .*appearance\.conf/.test(l.text))) return { row };
  const template = TEMPLATE.split('\n');
  const samples = missing.map(key => template.find(line => line.startsWith(`# ${key} `)));
  return { row, extra:'\n' + samples.join('\n') + '\n', extraRow:missing.includes(id) ? missing.indexOf(id) + 2 : undefined };
}

function appearanceTemplate() {
  const lines = [
    tr('# Vimber · Appearance in appearance.conf    Shortcuts in keymaps.conf'),
    tr('# These are built-in defaults. Remove the leading # to edit, :w to apply, :wq to save and quit.'),
    tr('# Comment a line again to restore earlier settings. This file loads after config and any themes included there.'),
    tr('# On the canvas, try :set opacity=0.65, inspect with :set opacity? or reset with :set opacity&.'),
    tr('# If opacity is unset, Vimber uses your last preset. Use #rrggbb or #rgb colors.'),
    tr('# :colorscheme opens the theme picker. :colo config restores the colors below. Place optional themes in themes/*.conf.'),
    tr('# Include kitty themes before overrides. Relative paths start from this file’s directory.'),
    '# include ~/.config/kitty/kitty.conf',
  ];
  let section;
  for (const field of settings) {
    if (section !== field.section) lines.push('', '# ── ' + (section = field.section));
    const name = '# ' + field.id + ' ' + field.value;
    lines.push(name.padEnd(36) + ` ${tr('# Default')} ` + defaultValue(field) + ' · ' + field.label + tr('.') + field.detail);
  }
  return lines.join('\n') + '\n';
}

export let TEMPLATE;
localize(() => {
  TEMPLATE = appearanceTemplate();
});
