import { tr, localize, language } from '../../i18n.js';
// These are data contracts. This file also runs in the offline package tools.
import { identity, fields, record, required, text } from '../contract.js';

export const BUNDLE_BYTES = 256 * 1024;
export const DATA_BYTES = 64 * 1024;
export const byteLength = value => new TextEncoder().encode(value).length;

export let capabilities;
localize(() => {
  capabilities = {
    'projects.read': [tr('Project names'), tr('Project list and current selection, excluding directory paths')],
    'agents.read': [tr('Agents'), tr('Configured agent names and availability, excluding launch commands')],
    'sessions.read': [tr('Current project sessions'), tr('Session titles, agents, status and times, excluding conversation text')],
    'canvas.read': [tr('Canvas layout'), tr('Session card positions in this project. Requires session read access.')],
    'sessions.open': [tr('View session'), tr('Open a read-only session via a system button. Requires session read access.')],
    'terminal.open': [tr('Start interacting'), tr('Interact after confirming each time. Can’t send keys. Requires session read access.')],
    'files.pick': [tr('Choose a text file'), tr('Only the chosen UTF-8 file’s name and text, up to 64 KB')],
    'network.read': [tr('Request public data'), tr('Read these fixed HTTPS URLs after each confirmation. No credentials or redirects.')],
    storage: [tr('Save preferences'), tr('Up to 64 KB, private to this plugin and removed on uninstall')],
  };
});
export const subscriptions = {
  'project.changed': 'projects.read',
  'agents.changed': 'agents.read',
  'sessions.changed': 'sessions.read',
  'session.finished': 'sessions.read',
  'canvas.changed': 'canvas.read',
};
export const needsSessions = ['canvas.read','sessions.open','terminal.open'];

function unique(values, validate, label) {
  required(Array.isArray(values) && values.length <= 16 && new Set(values).size === values.length &&
    values.every(v => typeof v === 'string' && validate(v)), label + ` ${tr('has duplicate or unsupported values')}`);
}

export function validateGrants(permissions, grants) {
  unique(grants, g => permissions.includes(g), tr('Authorize'));
  required(!grants.some(g => needsSessions.includes(g)) || grants.includes('sessions.read'), tr('Also allow access to current project sessions'));
  return grants;
}

export function publicEndpoint(value) {
  if (!text(value, 1024) || !/^https:\/\/[^/?@\s\\#]+(?:[/?][^\s\\#]*)?$/.test(value) ||
      /[\u202a-\u202e\u2066-\u2069]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !!url.hostname;
  } catch { return false; }
}

export function panelManifest(m) {
  fields(m, ['api','id','version','view','command','keys','description','locales','permissions','events','endpoints'], tr('Plugin manifest'));
  required(m.api === 2, tr('Standalone panels require api 2'));
  identity(m);
  required(!/[\u202a-\u202e\u2066-\u2069]/.test(m.view.title + m.description), tr('UI text contains direction control characters'));
  required(m.view.kind === 'panel', tr('This package requires a panel view'));
  required(['inbox','layers','bookmark','sunrise','diff','clock','spark','chart','plugin'].includes(m.view.icon), tr('Unknown icon'));
  required(text(m.description, 200), tr('Use a single line of up to 200 characters for the description'));
  if (Object.hasOwn(m, 'locales')) {
    fields(m.locales, ['zh-CN'], 'locales');
    const labels = m.locales['zh-CN'];
    fields(labels, ['title','description'], 'locales.zh-CN');
    required(text(labels.title, 36) && text(labels.description, 200) &&
      !/[\u202a-\u202e\u2066-\u2069]/.test(labels.title + labels.description), tr('Invalid panel translations'));
  }
  const { permissions, events = [], endpoints = [] } = m;
  unique(permissions, p => Object.hasOwn(capabilities, p), tr('Permission declaration'));
  validateGrants(permissions, permissions);
  unique(events, e => Object.hasOwn(subscriptions, e) && permissions.includes(subscriptions[e]), tr('Events or related permissions'));
  unique(endpoints, publicEndpoint, tr('Fixed HTTPS URL'));
  required(endpoints.length <= 4 && !!endpoints.length === permissions.includes('network.read'), tr('Network permission requires 1–4 fixed HTTPS URLs'));
  // Review, confirmation and transport all use the browser's actual URL.
  return { events, ...m, endpoints:endpoints.map(value => new URL(value).href) };
}

export function unpack(source) {
  required(typeof source === 'string' && byteLength(source) <= BUNDLE_BYTES, tr('Choose a .vimber file up to 256 KB'));
  let bundle;
  try { bundle = JSON.parse(source); } catch { throw Error(tr('Can’t read package. Check the .vimber format.')); }
  fields(bundle, ['manifest','code'], tr('Plugin package'));
  required(typeof bundle.code === 'string' && bundle.code.trim(), tr('Missing main.js in plugin package'));
  panelManifest(bundle.manifest);
  return bundle;
}

export function packageEntry(file, bundle, revision = 'preview', grants = [], enabled = true) {
  return { file, content: JSON.stringify(bundle.manifest), package: { revision, grants, enabled } };
}

// Keep the raw manifest for package comparisons. Only display fields may
// change with the host language. Installation and permissions use stable IDs.
export const panelLabels = m => m.locales?.[language] ?? {title:m.view.title, description:m.description};

export function installedPanel(raw, meta) {
  const spec = panelManifest(raw);
  fields(meta, ['revision','grants','enabled'], tr('Installation details'));
  required(text(meta.revision, 64) && typeof meta.enabled === 'boolean', tr('Incomplete installation details'));
  validateGrants(spec.permissions, meta.grants);
  return { ...spec, package: meta, enabled: meta.enabled };
}
