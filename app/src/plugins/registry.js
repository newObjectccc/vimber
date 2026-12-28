import briefTemplate from '../../plugins/work-station.json' with { type: 'json' };
import { slotFor, reservedViews, resolveBuiltin, canDerive } from './contributions.js';
import { name, text, fields, record, required, reserved, identity } from './contract.js';
import { installedPanel } from './packages/manifest.js';
export { hostCommands, isHostCommand } from './contract.js';

const feed = /^file\.[a-z][a-z0-9-]{0,39}$/;

export const SERVICES = Object.freeze({
  'linear.mine': 'Linear',
  'outlook.flagged': 'Outlook',
  'feishu.my_tasks': '飞书',
});

function merge(base, patch) {
  const merged = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    required(!reserved(k), '不支持字段 ' + k);
    merged[k] = record(v) ? merge(record(base[k]) ? base[k] : {}, v) : v;
  }
  return merged;
}

function validate(spec) {
  fields(spec, ['api', 'id', 'version', 'view', 'command', 'keys', 'opts', 'enabled'], '插件');
  const { api, view, opts, enabled } = spec;
  required(api === 1, '仅支持 api 1');
  identity(spec);
  required(['taskList', 'dailyBrief'].includes(view.kind) || reservedViews.some(d => d.kind === view.kind), '不支持的插件视图');
  required(['inbox', 'layers', 'bookmark', 'sunrise', 'diff'].includes(view.icon), '未知的图标');
  fields(opts, ['sources', 'workspaceByProject', 'agent', 'workflow', 'briefPrompt', 'sessions'], 'opts');
  if (Object.hasOwn(opts,'briefPrompt')) required(text(opts.briefPrompt,400), '整理偏好须为 1 至 400 字的单行文字');
  if (Object.hasOwn(opts,'sessions')) required(['all','workspace'].includes(opts.sessions), '会话范围须为 all 或 workspace');
  required(Array.isArray(opts.sources) && opts.sources.length <= 16 && new Set(opts.sources).size === opts.sources.length, '请检查来源列表或移除重复来源');
  for (const s of opts.sources) required(typeof s === 'string' && (Object.hasOwn(SERVICES, s) || feed.test(s)), '未知来源 ' + String(s).slice(0, 50));
  required(record(opts.workspaceByProject), 'workspaceByProject 必须是对象');
  for (const [project, ws] of Object.entries(opts.workspaceByProject)) {
    required(!reserved(project) && text(project, 100) && text(ws, 1024), '项目映射无效');
  }
  required(text(opts.agent, 48) && name.test(opts.agent), '无效 agent');
  required(['implement-then-review', 'implement-only'].includes(opts.workflow), '未知的工作流');
  required(typeof enabled === 'boolean', 'enabled 必须是布尔值');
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
    required(builtin || !slotFor(spec.id), spec.id + ' 是官方插件保留标识');
    for (const p of entries.values()) {
      if (p === previous) continue;
      required(spec.id !== p.id, '重复 id ' + spec.id + '，继承请使用 extends');
      required(spec.command !== p.command, ':' + spec.command + ' 已由 ' + p.id + ' 注册');
      required(!spec.keys.open || spec.keys.open !== p.keys.open, spec.keys.open + ' 已由 ' + p.id + ' 注册');
    }
    const configured = spec.enabled;
    const enabled = !spec.package && Object.hasOwn(switches, spec.id) ? switches[spec.id] : configured;
    const entry = { ...spec, enabled, configured, file, builtin, spec, parent };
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
      required(record(raw), '请提供插件对象');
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
      fields(patch, ['id', 'version', 'command', 'enabled', 'view', 'keys', 'opts'], '派生插件');
      required(patch.id && patch.version && patch.command, '派生插件需要自己的 id、version 和 command');
      const p = bases.get(ref);
      required(p, '派生插件需要完整的固定版本插件 ' + String(ref));
      required(canDerive(p), p.view.title + ' 不支持派生');
      const base = { ...p.spec, keys: {} };
      register(file, validate(merge(base, patch)), false, undefined, ref);
    } catch (e) { reject(file, e); }
  }
  for (const { file, raw } of patches) {
    try {
      const { extends: ref, ...patch } = raw;
      fields(patch, ['enabled', 'view', 'keys', 'command', 'opts'], '继承配置');
      const p = [...entries.values()].find(x => x.id + '@' + x.version === ref);
      // An absent driver's personal override stays dormant until reinstall.
      if (!p && typeof ref === 'string' && ref.endsWith('@0.1') && slotFor(ref.slice(0,-4))) continue;
      required(p, '找不到固定版本 ' + String(ref));
      required(!p.package, '请在插件管理中修改独立插件');
      required(!patched.has(p.id), p.id + ' 已有一份覆盖配置');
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
  required(!reserved(project) && text(project, 100), '请先核对项目代号');
  const values = { ...state.pluginRoutes?.[spec.id] };
  if (path === null) delete values[project];
  else {
    required(state.workspaces.some(w => w.path === path), '请先选择一个现有工作区');
    values[project] = path;
  }
  return { ...state.pluginRoutes, [spec.id]: values };
}
