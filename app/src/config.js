// Appearance settings: a kitty-style `key value` file plus temporary `:set` overrides.
import { DEFAULT_PALETTE } from './ansi.js';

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

const ALIASES = { opacity: 'background_opacity', blur: 'background_blur', font: 'font_family', size: 'font_size', padding: 'window_padding_width' };
export const keyOf = name => Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;

export function parseValue(key, raw) {
  return Object.hasOwn(KEYS, key) ? KEYS[key](raw.trim()) : { error: '未知设置' };
}

/**
 * `lines` come from the file and everything it includes. A bad line keeps the
 * value that was in effect before. Included files are usually kitty themes, so
 * settings they have that we don't are skipped quietly.
 */
export function parseConfig(lines, previous = {}) {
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
    if (!parsed.error) values[key] = parsed.value;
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

export const TEMPLATE = `# Vimber 外观配置，保存后自动生效。写法和 kitty.conf 一样。
# 去掉行首的 # 启用；不写的项保持默认。在应用里可以用 :set 临时试效果。

# background_opacity 0.5      # 0 到 1
# background_blur 8           # 模糊半径，0 关闭；不写时用系统毛玻璃
# font_family Sarasa Mono SC
# font_size 13
# window_padding_width 14     # 终端四周留白
# motion auto                 # auto 跟随系统的减弱动态效果设置，off 关闭过渡

# 直接沿用整个 kitty 配置（字体、透明度、模糊、留白、配色一起跟着）
# include ~/.config/kitty/kitty.conf

# Space C 或 :colorscheme 选内置配色，:colorscheme config 回到本文件。
# 将单独的 kitty 配色文件放到同目录的 themes/*.conf，重新打开主题列表即可选择。
# 配色：可以直接引用 kitty 主题文件
# include ~/.config/kitty/kitty-themes/Monokai_Pro.conf
# foreground #dddddd
# background #2d2a2e
# color4 #fc9867
`;
