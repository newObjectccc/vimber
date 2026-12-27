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
    ? { value: n } : { error: `需要 ${min} 到 ${max} 的${integer ? '整数' : '数字'}` };
};
const color = raw => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (!m) return { error: '需要 #rrggbb 颜色' };
  return { value: '#' + (m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1]).toLowerCase() };
};
// kitty also writes fonts as family="Name" style=...
const family = raw => {
  const value = (/family=(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(raw)?.slice(1).find(Boolean) ?? raw).replace(/^["']|["']$/g, '').trim();
  return value && !/[";{}<>\\]/.test(value) ? { value } : { error: '需要字体名' };
};

export const KEYS = {
  motion: raw => ['auto', 'off'].includes(raw) ? { value: raw } : { error: '可选 auto（跟随系统）或 off（关闭）' },
  background_opacity: number(0, 1),
  background_blur: number(0, 100, true),
  font_family: family,
  font_size: number(6, 72),
  window_padding_width: number(0, 200),
  foreground: color, background: color, cursor: color, cursor_text_color: color, selection_background: color,
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`color${i}`, color])),
};

const ALIASES = { opacity: 'background_opacity', transparent: 'background_opacity', blur: 'background_blur', font: 'font_family', size: 'font_size', padding: 'window_padding_width' };
export const keyOf = name => Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;

export function parseValue(key, raw) {
  if (raw.trim() === 'auto' && ['background_blur', 'font_size', 'window_padding_width', 'selection_background'].includes(key)) return { value: undefined };
  return Object.hasOwn(KEYS, key) ? KEYS[key](raw.trim()) : { error: '未知设置' };
}

/**
 * `lines` come from the file and everything it includes. A bad line keeps the
 * value that was in effect before. Included files are usually kitty themes, so
 * settings they have that we don't are skipped quietly.
 */
export function parseConfig(lines, previous = {}, sources = {}) {
  const values = {}, errors = [];
  for (const { file, line, text, included, error } of lines) {
    const at = `${file} 第 ${line} 行`;
    if (error) { errors.push(`${at}：${error}`); continue; }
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
      errors.push(`${at}：${m[1]} ${parsed.error}`);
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
const colors = ['黑', '红', '绿', '黄', '蓝', '品红', '青', '白'];
// 'auto' is a real selectable value when a single number or color cannot
// represent the built-in behavior.
const fields = [
  ['background_opacity', '窗口不透明度', String(ALPHAS[0]), '0–1，越小越透明，可填 0.01、0.65、0.99'],
  ['background_blur', '背景模糊', 'auto', '整数 0–100，0 关闭，可试 8', '系统毛玻璃'],
  ['window_padding_width', '终端留白', 'auto', '0–200 px，填写数字后四边相同，面板留白限制在 8–40 px', '上下 10 / 左右 14 px'],
  ['motion', '过渡动画', 'auto', 'auto 跟随系统的减弱动态效果偏好，off 关闭'],
  ['font_family', '字体', 'Sarasa Mono SC', '内置窄体优先，缺字时依次回退到系统字体'],
  ['font_size', '字号', 'auto', '6–72 px，填写数字后终端和只读视图共用', '终端 13 / 只读 14 px'],
  ['foreground', '文字颜色', '#dddddd', '浅色背景会自动调整界面文字'],
  ['background', '窗口底色', '#000000', '显式指定时面板和状态栏也跟随配色'],
  ['cursor', '光标颜色', '#fcfcfa', '终端光标与界面插入符'],
  ['cursor_text_color', '光标下文字', '#403e41', '指定窗口底色时默认跟随底色'],
  ['selection_background', '选区颜色', 'auto', '指定颜色后终端选区使用 50% 不透明度', '终端 #fcfcfa 28% / 界面 #78dce8'],
  ...DEFAULT_PALETTE.map((hex,i) => ['color' + i, 'ANSI ' + (i >= 8 ? '亮' : '') + colors[i % 8], hex, i > 0 && i < 7 ? '终端、预览和界面强调色' : '终端与预览']),
];
export const settings = fields.map(([id,label,value,detail,auto],i) => ({
  id, label, value, detail, auto, section:i < 4 ? '窗口' : i < 6 ? '字体' : i < 11 ? '配色' : '终端调色板',
  aliases: Object.keys(ALIASES).filter(k => ALIASES[k] === id),
}));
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

function appearanceTemplate() {
  const lines = [
    '# Vimber · 外观 appearance.conf    快捷键见 keymaps.conf',
    '# 以下是内置默认值。去掉行首的 # 后修改，:w 保存生效，:wq 保存退出。',
    '# 重新注释可恢复之前的设置。此文件在 config 和其中的主题之后读取。',
    '# 在画布输入 :set opacity=0.65 临时试用，:set opacity? 查询，:set opacity& 撤销试用。',
    '# 不透明度未指定时沿用上次切换的预设。颜色可用 #rrggbb 或 #rgb。',
    '# :colorscheme 打开主题选择器，:colo config 恢复下方配色。可选主题文件放在 themes/*.conf。',
    '# 可在覆盖项之前引用 kitty 主题。相对路径以当前文件为准。',
    '# include ~/.config/kitty/kitty.conf',
  ];
  let section;
  for (const field of settings) {
    if (section !== field.section) lines.push('', '# ── ' + (section = field.section));
    const name = '# ' + field.id + ' ' + field.value;
    lines.push(name.padEnd(36) + ' # 默认 ' + defaultValue(field) + ' · ' + field.label + '。' + field.detail);
  }
  return lines.join('\n') + '\n';
}

export const TEMPLATE = appearanceTemplate();
