import { esc } from '../ansi.js';
import { sourceName } from './inbox.js';

const paths = {
  chart: 'M4 3v17h17M9 15V9m5 6V4m5 11v-4',
  pull: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  push: 'M12 15V3M7 8l5-5 5 5M4 16v4h16v-4',
  commit: 'M2 12h5m10 0h5M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0',
  split: 'M3 4h18v16H3z M12 4v16M6 9h3m6 3h3M6 12h2m7 3h3',
  unified: 'M3 4h18v16H3z M7 9h10M7 12h6M7 15h8',
  diff: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M7 8h5 M9.5 5.5v5 M12 16h5',
  sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M9 4v16',
  sunrise: 'M2 17h20M4 21h16M6 17a6 6 0 0 1 12 0M12 3v4M3 8l3 3m15-3-3 3',
  spark: 'M10 5c1 6 3 8 8 9-5 1-7 3-8 8-1-5-3-7-8-8 5-1 7-3 8-9ZM19 2v6M16 5h6',
  chevron: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  reply: 'M10 5 3 12l7 7v-4c5 0 8 0 11 4 0-7-4-10-11-10z',
  pin: 'M8 3h8l-1 7 4 4v1H5v-1l4-4zM12 15v6',
  eye: 'M2 12Q12 -4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  inbox: 'M3 13 6.5 4h11l3.5 9v6H3z M3 13h5l2 3h4l2-3h5',
  layers: 'm12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  plugin: 'M4 4h6a3 3 0 1 1 5 0h5v6a3 3 0 1 0 0 5v5h-6a3 3 0 1 0-5 0H4v-6a3 3 0 1 1 0-5z',
  plus: 'M12 5v14 M5 12h14', x: 'm6 6 12 12 M6 18 18 6',
  right: 'M4 12h15m-6-6 6 6-6 6', back: 'M20 12H4m6-6-6 6 6 6',
  external: 'M13 4h7v7M20 4 9 15M9 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-4',
  sync: 'M20 9a8 8 0 0 0-14-3L3 9M3 4v5h5 M4 15a8 8 0 0 0 14 3l3-3m0 5v-5h-5',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v11H3z M3 10h18',
  terminal: 'M3 4h18v16H3z M7 9l3 3-3 3m6 0h4',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  contract: 'M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7',
  shield: 'M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6z M8 12l3 3 5-6',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 20v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  doc: 'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6m-6 4h4',
  mail: 'M2 5h20v14H2z M2 6l10 7L22 6',
  plane: 'm3 8 18-5-6 18-4-9z M11 12 21 3',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l4 2',
  check: 'm5 12 5 5L20 6',
  flow: 'M3 4h6v6H3z M15 14h6v6h-6z M9 7h6a3 3 0 0 1 3 3v4',
  copy: 'M8 8h12v13H8z M4 16V3h11',
  alert: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v6m0 3v.2',
  filter: 'M3 6h18 M6 12h12 M9 18h6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15l6 6',
  link: 'M10 14l4-4 M7 10l-2 2a5 5 0 1 0 7 7l2-2 M10 7l2-2a5 5 0 1 1 7 7l-2 2',
  archive: 'M3 4h18v4H3z M5 8v12h14V8 M10 12h4',
  branch: 'M6 8v8m0 0c0-5 12-1 12-8M3 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 19a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  stop: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  edit: 'm4 15 12-12 5 5-12 12-5 1z M13 6l5 5',
  linear: 'M7 4a9 9 0 0 1 13 13z M4 7l13 13M3 12l9 9',
  play: 'M7 4v16l13-8z',
};

export const icon = (key, size = 16) => `<svg class="vc-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key] || paths.doc}"${key === 'linear' ? ' fill="currentColor"' : ''}/></svg>`;

export function provider(source, label = true) {
  const key = ({ 'linear.mine': 'linear', 'outlook.flagged': 'mail', 'feishu.my_tasks': 'plane', manual: 'edit' })[source] || 'layers';
  return `<span class="vc-source is-${key}">${icon(key)}${label ? `<span>${esc(sourceName(source))}</span>` : ''}</span>`;
}
export const button = (op, text, glyph, cls = '', attrs = '') => `<button type="button" class="vc-button ${cls}" data-op="${op}" ${attrs}>${glyph ? icon(glyph) : ''}${esc(text)}</button>`;
export const small = (op, title, glyph, attrs = '') => button(op, '', glyph, 'quiet square', `title="${esc(title)}" aria-label="${esc(title)}" ${attrs}`);
export const opt = (value, name, selected, disabled = false) => `<option value="${esc(value)}"${selected === value ? ' selected' : ''}${disabled ? ' disabled' : ''}>${esc(name)}</option>`;
export const check = ok => ok ? ' checked' : '';
export const on = ok => ok ? ' on' : '';
export const disable = ok => ok ? ' disabled' : '';
export const key = s => `<kbd>${esc(s)}</kbd>`;
export const time = ms => new Date(ms).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const titleLink = url => url ? `<span class="vc-linkname" title="${esc(url)}">${esc(url.split('/')[2] || url)}</span>` : '';
export const block = (title, body, open = false) => `<details class="vc-block"${open ? ' open' : ''}><summary>${esc(title)}</summary><div>${body}</div></details>`;
export const errorBox = message => `<div class="vc-note warning" role="alert">${icon('alert')}<span>${esc(message)}</span></div>`;
