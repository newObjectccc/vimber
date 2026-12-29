import { tr, localize } from '../i18n.js';
import briefTemplate from '../../plugins/work-station.json' with { type: 'json' };
import { slotFor, reservedViews, resolveBuiltin, canDerive } from './contributions.js';
import { name, text, fields, record, required, reserved, identity } from './contract.js';
import { installedPanel, panelLabels } from './packages/manifest.js';
export { hostCommands, isHostCommand } from './contract.js';

const feed = /^file\.[a-z][a-z0-9-]{0,39}$/;

export let SERVICES;
localize(() => {
  SERVICES = Object.freeze({
    'linear.mine': 'Linear',
    'outlook.flagged': 'Outlook',
    'feishu.my_tasks': tr('Feishu'),
  });
});

function merge(base, patch) {
  const merged = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    required(!reserved(k), `${tr('Unsupported field')} ` + k);
    merged[k] = record(v) ? merge(record(base[k]) ? base[k] : {}, v) : v;
  }
  return merged;
}

function validate(spec) {
  fields(spec, ['api', 'id', 'version', 'view', 'command', 'keys', 'opts', 'enabled'], tr('Plugin'));
  const { api, view, opts, enabled } = spec;
  required(api === 1, tr('Only api 1 is supported'));
  identity(spec);
  required(['taskList', 'dailyBrief'].includes(view.kind) || reservedViews.some(d => d.kind === view.kind), tr('Unsupported plugin view'));
  required(['inbox', 'layers', 'bookmark', 'sunrise', 'diff'].includes(view.icon), tr('Unknown icon'));
  fields(opts, ['sources', 'workspaceByProject', 'agent', 'workflow', 'briefPrompt', 'sessions'], 'opts');
  if (Object.hasOwn(opts,'briefPrompt')) required(text(opts.briefPrompt,400), tr('Planning preferences require a single line of 1–400 characters'));
  if (Object.hasOwn(opts,'sessions')) required(['all','workspace'].includes(opts.sessions), tr('Session scope must be all or workspace'));
  required(Array.isArray(opts.sources) && opts.sources.length <= 16 && new Set(opts.sources).size === opts.sources.length, tr('Check the source list and remove duplicates'));
  for (const s of opts.sources) required(typeof s === 'string' && (Object.hasOwn(SERVICES, s) || feed.test(s)), `${tr('Unknown source')} ` + String(s).slice(0, 50));
  required(record(opts.workspaceByProject), tr('workspaceByProject must be an object'));
  for (const [project, ws] of Object.entries(opts.workspaceByProject)) {
    required(!reserved(project) && text(project, 100) && text(ws, 1024), tr('Invalid project mapping'));
  }
  required(text(opts.agent, 48) && name.test(opts.agent), tr('Invalid agent'));
  required(['implement-then-review', 'implement-only'].includes(opts.workflow), tr('Unknown workflow'));
  required(typeof enabled === 'boolean', tr('enabled must be a boolean'));
  return spec;
}

function normalize(raw) {
  const defaults = { enabled: true, view: { icon: 'inbox' }, keys: {}, opts: { agent: 'codex', workspaceByProject: {}, sources: [], workflow: 'implement-only' } };
  return validate(merge(defaults, raw));
}

// Resolve ordinary manifests, independent views derived from an exact version,
// then one personal override per id. Descendants read the author's base, never
// another view's local changes or key binding. Error isolation is per file.
export function resolvePlugins(files, switches = {}) {
  const issues = [], entries = new Map(), derived = [], patches = [], patched = new Set();
  const reject = (file, err) => issues.push({ file, message: String(err.message || err) });
  const register = (file, spec, builtin, previous, parent = previous?.parent, override) => {
    required(builtin || !slotFor(spec.id), spec.id + ` ${tr('is reserved for an official plugin')}`);
    for (const p of entries.values()) {
      if (p === previous) continue;
      required(spec.id !== p.id, `${tr('Duplicate id')} ` + spec.id + tr('. Use extends to inherit'));
      required(spec.command !== p.command, ':' + spec.command + ` ${tr('already registered by')} ` + p.id + ` ${tr('in this registry')}`);
      required(!spec.keys.open || spec.keys.open !== p.keys.open, spec.keys.open + ` ${tr('already registered by')} ` + p.id + ` ${tr('in this registry')}`);
    }
    const configured = spec.enabled;
    const enabled = !spec.package && Object.hasOwn(switches, spec.id) ? switches[spec.id] : configured;
    const entry = { ...spec, enabled, configured, file, builtin, spec, parent };
    if (spec.package && spec.locales) {
      entry.view = { ...spec.view, get title() { return panelLabels(spec).title; } };
      Object.defineProperty(entry,'description',{enumerable:true, get:() => panelLabels(spec).description});
    }
    resolveBuiltin(entry, override);
    entries.set(spec.id, entry);
  };
  // A newly dropped JSON file cannot impersonate or displace an installed
  // package. Built-in entries always have first claim on reserved capabilities.
  const rank = f => f.builtin ? 0 : f.package ? 1 : 2;
  for (const { file, content, error, builtin = false, package: meta } of [...files].sort((a,b) => rank(a) - rank(b))) {
    try {
      if (error) throw new Error(error);
      const raw = JSON.parse(content);
      required(record(raw), tr('Provide a plugin object'));
      if (meta) register(file, installedPanel(raw, meta), false);
      else if ('extends' in raw && 'id' in raw) derived.push({file, raw});
      else if ('extends' in raw) patches.push({ file, raw });
      else register(file, normalize(raw), builtin);
    } catch (e) { reject(file, e); }
  }
  // A single inheritance step keeps resolution deterministic and rejects
  // dependency cycles without evaluating scripts or making network calls.
  const bases = new Map([...entries.values()].map(p => [p.id + '@' + p.version, p]));
  // Existing declarative children are independent of the optional UI driver.
  // Keep the immutable 0.1 template available without registering its entry.
  if (!entries.has(briefTemplate.id)) {
    const spec = normalize(briefTemplate);
    bases.set(spec.id + '@' + spec.version, { ...spec, spec });
  }
  for (const { file, raw } of derived) {
    try {
      const { extends: ref, ...patch } = raw;
      fields(patch, ['id', 'version', 'command', 'enabled', 'view', 'keys', 'opts'], tr('Plugin variant'));
      required(patch.id && patch.version && patch.command, tr('Variants need their own id, version and command'));
      const p = bases.get(ref);
      required(p, `${tr('Variants require a complete plugin at a pinned version')} ` + String(ref));
      required(canDerive(p), p.view.title + ` ${tr('Variants unsupported')}`);
      const base = { ...p.spec, keys: {} };
      register(file, validate(merge(base, patch)), false, undefined, ref);
    } catch (e) { reject(file, e); }
  }
  for (const { file, raw } of patches) {
    try {
      const { extends: ref, ...patch } = raw;
      fields(patch, ['enabled', 'view', 'keys', 'command', 'opts'], tr('Inherited settings'));
      const p = [...entries.values()].find(x => x.id + '@' + x.version === ref);
      // An absent driver's personal override stays dormant until reinstall.
      if (!p && typeof ref === 'string' && ref.endsWith('@0.1') && slotFor(ref.slice(0,-4))) continue;
      required(p, `${tr('Pinned version not found')} ` + String(ref));
      required(!p.package, tr('Edit standalone plugins in the plugin manager'));
      required(!patched.has(p.id), p.id + ` ${tr('An override already exists')}`);
      register(file, validate(merge(p.spec, patch)), p.builtin, p, p.parent, patch);
      patched.add(p.id);
    } catch (e) { reject(file, e); }
  }
  const plugins = [...entries.values()], active = plugins.filter(p => p.enabled);
  return { plugins, active, issues,
    baseByRef: ref => bases.get(ref)?.spec,
    byCommand: cmd => active.find(p => p.command === cmd),
    byKey: k => active.find(p => p.keys.open === '<Space>' + k),
  };
}

export { targetFor } from '../../plugins/driver-sdk/session.js';

// An explicit local choice is per view. No configuration file is rewritten.
// Fresh objects also let us roll the choice back if the layout save fails.
export function localRouting(spec, state) {
  const local = state.pluginRoutes?.[spec.id];
  if (!local) return spec;
  const workspaceByProject = { ...spec.opts.workspaceByProject, ...local };
  return { ...spec, opts: { ...spec.opts, workspaceByProject } };
}

export function routeChoice(spec, state, project, path) {
  required(!reserved(project) && text(project, 100), tr('Check the project code first'));
  const values = { ...state.pluginRoutes?.[spec.id] };
  if (path === null) delete values[project];
  else {
    required(state.workspaces.some(w => w.path === path), tr('Select an existing workspace first'));
    values[project] = path;
  }
  return { ...state.pluginRoutes, [spec.id]: values };
}
