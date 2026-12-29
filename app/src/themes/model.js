import { tr, localize } from '../i18n.js';
import palettes from './palettes.json' with { type: 'json' };
import { parseConfig, lightBackground } from '../config.js';

// Keep the editor's 16 ANSI slots separate from application roles. In
// particular, ANSI 4 is blue in most schemes, not Vimber's warning orange.
const colorKey = key => /^(foreground|background|cursor|cursor_text_color|selection_background|color(?:[0-9]|1[0-5]))$/.test(key);
const filter = (obj, colors) => Object.fromEntries(Object.entries(obj).filter(([key]) => colorKey(key) === colors));

function preset({ id, name, mode, nvim, background, foreground, cursor, selection, ansi, orange, accent }) {
  const roles = {
    orange, blue: accent, magenta: ansi[5],
    red: ansi[1], green: ansi[2], yellow: ansi[3],
  };
  if (nvim === 'gruvbox') {
    [roles.red, roles.green, roles.yellow, , roles.magenta] = ansi.slice(9);
  }
  const values = { background, foreground, cursor, cursor_text_color: background, selection_background: selection };
  ansi.forEach((hex, i) => { values['color' + i] = hex; });
  return { id, name, mode, nvim, values, roles };
}

export const BUILTINS = palettes.map(preset);
export let CLASSIC;
localize(() => {
  CLASSIC = { id: 'classic', name: tr('Vimber Classic'), mode: 'dark', values: {} };
});
const DEFAULT = { dark: 'tokyonight-moon', light: 'catppuccin-latte' };
const aliases = new Map([
  ['tokyonight', 'tokyonight-moon'], ['catppuccin', 'catppuccin-mocha'], ['gruvbox', 'gruvbox-dark'],
  ['everforest', 'everforest-dark'], ['default', 'classic'],
]);
const normalize = s => s.normalize('NFD').replace(/[\u0300-\u036f\s·_-]/g, '').toLowerCase();
export const matchesTheme = (item, query) =>
  [item.id, item.name, item.mode === 'light' ? tr('Light mode') : tr('Dark mode')].some(x => normalize(x).includes(normalize(query)));

export function findTheme(catalog, name) {
  const id = aliases.get(name.toLowerCase()) || name;
  return catalog.find(t => t.id === id) || catalog.find(t => normalize(t.id) === normalize(id))
    || catalog.find(t => normalize(t.name) === normalize(id));
}

// Only .conf color settings are read here, with no include expansion. A theme
// someone shares cannot change motion, opacity, fonts or Neovim commands.
export function localThemes(files) {
  const themes = [], issues = [];
  for (const { name, text } of files) {
    if (typeof text !== 'string') {
      issues.push(name + ` ${tr('Read failed or file exceeds 32 KiB')}`);
      continue;
    }
    const lines = text.split(/\r?\n/).map((text, i) => ({ text, line: i + 1, file: name, included: true }))
      .filter(line => colorKey(line.text.trim().split(/\s/, 1)[0]));
    const { values, errors } = parseConfig(lines);
    const { background, foreground } = values;
    if (errors.length || !background || !foreground || background === foreground) {
      issues.push(errors[0] || name + ` ${tr('Foreground and background must be different')}`);
      continue;
    }
    const mode = lightBackground(background) ? 'light' : 'dark';
    const fallback = BUILTINS.find(t => t.id === DEFAULT[mode]);
    themes.push({ id: 'file:' + name, name, mode, local: true, values: {
      ...fallback.values, cursor: foreground, cursor_text_color: background, ...values,
    } });
  }
  return { themes, issues };
}

export function catalogFor(config, local = []) {
  const file = filter(config, true);
  const result = [CLASSIC, ...local, ...BUILTINS];
  if (Object.keys(file).length) result.unshift({
    id: 'config', name: tr('My configuration'), mode: lightBackground(file.background) ? 'light' : 'dark', values: file,
  });
  return result;
}

// Old profiles resolve to the app's original config (or classic) without
// creating a preference. Missing local themes cannot break startup.
export function preferences(saved, catalog) {
  const valid = (id, mode) => catalog.some(t => t.id === id && (!mode || t.mode === mode));
  const configured = valid('config') ? 'config' : 'classic';
  return {
    fixed: valid(saved?.fixed) ? saved.fixed : configured,
    dark: valid(saved?.dark, 'dark') ? saved.dark : DEFAULT.dark,
    light: valid(saved?.light, 'light') ? saved.light : DEFAULT.light,
    system: saved?.system === true, nvim: saved?.nvim === true,
  };
}

export function activeTheme(saved, catalog, systemMode) {
  const prefs = preferences(saved, catalog);
  return catalog.find(t => t.id === prefs[prefs.system ? systemMode : 'fixed']);
}

export function editorTheme(saved, catalog, systemMode) {
  if (saved?.nvim !== true) return null;
  const theme = activeTheme(saved, catalog, systemMode);
  return theme.nvim ? theme.id : null;
}

export function withoutColors(values) {
  return filter(values, false);
}

export function appearance(config, overrides, theme, preview = false) {
  const vars = preview ? withoutColors(overrides) : overrides;
  const values = { ...withoutColors(config), ...theme.values, ...vars };
  if (theme.roles) {
    values.roles = { ...theme.roles };
    ['red','green','yellow','orange','magenta','blue'].forEach((name,i) => {
      if (vars['color' + (i + 1)]) values.roles[name] = vars['color' + (i + 1)];
    });
  }
  return values;
}
