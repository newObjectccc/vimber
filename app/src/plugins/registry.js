// API v1. Plugins contribute data to host-owned views. No plugin code runs in
// the WebView. The built-in spec goes through exactly the same resolver.
const hostCommands = new Set('ls help q w noh fps set colorscheme colo motion settings keys config appearance keymaps add rm new b shutdown resume rename restart kill plugins mobile mcp showall hideall only copy fork origin md mdpath link unlink note plan stop delete arrange registers draft drafts draftedit draftcancel clone send checked template check group'.split(' '));
const hostKeys = new Set('fbntmxehpoacsdl');
export const isHostCommand = command => hostCommands.has(command);
const name = /^[a-z][a-z0-9-]{0,39}$/;
const feed = /^file\.[a-z][a-z0-9-]{0,39}$/;
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
const required = (ok, msg) => { if (!ok) throw new Error(msg); };
const reserved = k => ['constructor', 'prototype', '__proto__'].includes(k);

export const SERVICES = Object.freeze({
  'linear.mine': 'Linear',
  'outlook.flagged': 'Outlook',
  'feishu.my_tasks': '飞书',
});

function fields(value, allowed, scope) {
  required(record(value), scope + ' 必须是对象');
  for (const k of Object.keys(value)) required(allowed.includes(k), scope + ' 不支持 ' + k);
}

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
  const { id, api, version, view, command, keys, opts, enabled } = spec;
  required(api === 1, '仅支持 api 1');
  required(text(id, 40) && name.test(id) && !reserved(id), 'id 应为小写字母开头的短名称');
  required(text(version, 24) && /^\d+\.\d+(\.\d+)?$/.test(version), 'version 需要精确版本号');
  fields(view, ['slot', 'kind', 'title', 'icon'], 'view');
  required(view.slot === 'sidebar.top' && ['taskList', 'dailyBrief', 'codeDiff'].includes(view.kind), '不支持的插件视图');
  required(text(view.title, 36), '缺少或过长的视图标题');
  required(['inbox', 'layers', 'bookmark', 'sunrise', 'diff'].includes(view.icon), '未知的图标');
  required(text(command, 40) && name.test(command) && !isHostCommand(command), '命令无效或与应用冲突');
  fields(keys, ['open'], 'keys');
  required(keys.open == null || (typeof keys.open === 'string' && /^<Space>[a-z]$/.test(keys.open) && !hostKeys.has(keys.open.at(-1))), '快捷键无效或与应用冲突');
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
    // Only the shipped view can reach the native Git actions. A local
    // override can customize its entry, but can't hand it to another view.
    required((spec.view.kind === 'codeDiff') === (builtin && spec.id === 'codediff'), 'codeDiff 仅供内置 Codediff 使用');
    for (const p of entries.values()) {
      if (p === previous) continue;
      required(spec.id !== p.id, '重复 id ' + spec.id + '，继承请使用 extends');
      required(spec.command !== p.command, ':' + spec.command + ' 已由 ' + p.id + ' 注册');
      required(!spec.keys.open || spec.keys.open !== p.keys.open, spec.keys.open + ' 已由 ' + p.id + ' 注册');
    }
    const configured = spec.enabled;
    const enabled = Object.hasOwn(switches, spec.id) ? switches[spec.id] : configured;
    const entry = { ...spec, enabled, configured, file, builtin, spec, parent };
    // Keep the published work-station@0.1 inheritance contract in spec.
    // Only the host owns this view. Existing personal brief/list settings
    // and independent derivatives continue to use the v1 templates.
    const customView = override?.view?.kind || ['sources','workflow','sessions','briefPrompt']
      .some(key => Object.hasOwn(override?.opts || {}, key));
    if (builtin && spec.id === 'work-station' && !customView) {
      entry.view = { ...spec.view, kind: 'linearPipeline' };
      entry.opts = { ...spec.opts, sources: ['linear.mine'] };
    }
    entries.set(spec.id, entry);
  };
  for (const { file, content, error, builtin = false } of files) {
    try {
      if (error) throw new Error(error);
      const raw = JSON.parse(content);
      required(record(raw), '请提供插件对象');
      if ('extends' in raw && 'id' in raw) derived.push({file, raw});
      else if ('extends' in raw) patches.push({ file, raw });
      else register(file, normalize(raw), builtin);
    } catch (e) { reject(file, e); }
  }
  // A single inheritance step keeps resolution deterministic and rejects
  // dependency cycles without evaluating scripts or making network calls.
  const bases = new Map([...entries.values()].map(p => [p.id + '@' + p.version, p]));
  for (const { file, raw } of derived) {
    try {
      const { extends: ref, ...patch } = raw;
      fields(patch, ['id', 'version', 'command', 'enabled', 'view', 'keys', 'opts'], '派生插件');
      required(patch.id && patch.version && patch.command, '派生插件需要自己的 id、version 和 command');
      const p = bases.get(ref);
      required(p, '派生插件需要完整的固定版本插件 ' + String(ref));
      required(p.view.kind !== 'codeDiff', 'Codediff 不支持派生');
      const base = { ...p.spec, keys: {} };
      register(file, validate(merge(base, patch)), false, undefined, ref);
    } catch (e) { reject(file, e); }
  }
  for (const { file, raw } of patches) {
    try {
      const { extends: ref, ...patch } = raw;
      fields(patch, ['enabled', 'view', 'keys', 'command', 'opts'], '继承配置');
      const p = [...entries.values()].find(x => x.id + '@' + x.version === ref);
      required(p, '找不到固定版本 ' + String(ref));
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

export function targetFor(spec, project, workspaces, current) {
  const mapping = spec.opts.workspaceByProject;
  if (!project || !Object.hasOwn(mapping, project)) return { path: current || workspaces[0]?.path || '' };
  const target = mapping[project];
  const found = workspaces.filter(w => w.path === target || w.name === target);
  if (found.length === 1) return { path: found[0].path, mapped: true };
  return { path: '', warning: `${project} 映射到「${target}」，${found.length ? '有多个同名项目' : '尚未找到此项目'}，请选择目录。` };
}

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
