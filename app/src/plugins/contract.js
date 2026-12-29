import { tr } from '../i18n.js';
export const hostCommands = new Set('ls help language q w noh fps set colorscheme colo motion settings keys config appearance keymaps add rm new b shutdown resume rename restart kill plugins mobile mcp showall hideall only copy fork origin md mdpath link unlink note plan stop delete arrange registers draft drafts draftedit draftcancel clone send checked template check group'.split(' '));
const hostKeys = new Set('fbntmxehpoacsdl');
export const isHostCommand = command => hostCommands.has(command);
export const name = /^[a-z][a-z0-9-]{0,39}$/;
export const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const text = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
export const required = (ok, msg) => { if (!ok) throw new Error(msg); };
export const reserved = k => ['constructor', 'prototype', '__proto__'].includes(k);

export function fields(value, allowed, scope) {
  required(record(value), scope + ` ${tr('Must be an object')}`);
  for (const k of Object.keys(value)) required(allowed.includes(k), scope + ` ${tr('Unsupported')} ` + k);
}

export function identity({ id, version, view, command, keys }) {
  required(text(id, 40) && name.test(id) && !reserved(id), tr('id must be a short name starting with a lowercase letter'));
  required(text(version, 24) && /^\d+\.\d+(\.\d+)?$/.test(version), tr('version must specify an exact release'));
  fields(view, ['slot', 'kind', 'title', 'icon'], 'view');
  required(text(view.title, 36), tr('Missing or overly long view title'));
  required(text(command, 40) && name.test(command) && !isHostCommand(command), tr('Invalid command or conflict with Vimber'));
  fields(keys, ['open'], 'keys');
  required(keys.open == null || (typeof keys.open === 'string' && /^<Space>[a-z]$/.test(keys.open) && !hostKeys.has(keys.open.at(-1))), tr('Invalid shortcut or conflict with Vimber'));
  required(view.slot === 'sidebar.top', tr('Unsupported plugin location'));
}
