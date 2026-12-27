import { newId, projectTag } from './wire.js';
import { validProjectRoot } from './settings.js';

const denied = '请在 Mac 的「移动端」里为这台设备指定项目文件夹';
const unavailable = '文件夹已变化或无法访问，请返回上级重新选择';
const changed = '共享范围已变化，请重新选择项目';
const leaf = path => path.slice(path.lastIndexOf('/') + 1);
const label = (root, path) => leaf(root) + path.slice(root.length);
const inside = (root, path) => path === root ||
  path.startsWith(root + '/') && path.slice(root.length + 1).split('/').every(name =>
    name && !name.startsWith('.') && name.trim() === name && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(name));

// Keep the pairing immutable. Only the current session's effective scope can
// change. A second device on the same Mac has its own grants and selection.
export function projectCatalog(state, s) {
  const { scope, projectRoot: root, room } = s.grant;
  const allowed = validProjectRoot(root);
  const paths = new Map();
  const projects = [];
  const idFor = path => s.projectIds.get(path) || projectTag(room, path);
  // Reserve space in the relay envelope for the current conversations. The
  // folder browser can still open any overflow project by its directory.
  let remaining = 96 * 1024, moreProjects = false;
  for (const w of state.workspaces) {
    if (w.path !== scope && !(allowed && inside(root, w.path))) continue;
    const location = w.path === scope ? '配对项目' : label(root, w.path);
    const cost = 80 + 3 * ((w.name?.length || 0) + location.length);
    if (cost > remaining && w.path !== scope && w.path !== s.device.scope) {
      moreProjects = true;
      continue;
    }
    remaining -= cost;
    const id = idFor(w.path);
    paths.set(w.path, id);
    projects.push({ id, name: w.name, location });
  }
  s.projectIds = paths;
  const project = idFor(s.device.scope);
  const current = projects.find(p => p.id === project);
  let workspace = current?.name || '项目未打开';
  if (current && projects.some(p => p !== current && p.name === current.name))
    workspace = s.device.scope === scope ? workspace + '（配对项目）' : current.location;
  return { project, projects, workspace, moreProjects, projectRoot: allowed ? leaf(root) : '' };
}

// Resolve all navigation against the last page of folders issued by this
// device's Mac. The phone never supplies a directory path or a file name.
export async function browseFolders(ctx, s, msg, online) {
  const { projectRoot: root } = s.grant;
  if (!validProjectRoot(root)) throw Error(denied);
  const { folder, query = '', offset = 0 } = msg;
  const path = folder == null ? root : s.folders?.paths.get(folder);
  if (!path || !inside(root, path) || typeof query !== 'string' || query.length > 255 ||
      !Number.isSafeInteger(offset) || offset < 0) throw Error(unavailable);
  const request = s.listing = Symbol();
  const names = await ctx.invoke('pocket_folders', { root, path }).catch(() => { throw Error(unavailable); });
  if (!online() || request !== s.listing) throw Error(changed);
  const needle = query.toLowerCase();
  const matches = names.filter(n => n.toLowerCase().includes(needle)).sort((a, b) => a.localeCompare(b));
  const paths = new Map();
  function entry(path) {
    const id = s.folders?.path === path ? s.folders.id : newId();
    paths.set(id, path);
    return id;
  }
  const id = entry(path);
  const parent = path === root ? null : entry(path.slice(0, path.lastIndexOf('/')));
  const start = offset < matches.length ? offset : 0;
  const items = matches.slice(start, start + 80).map(name => ({ name, id: entry(path + '/' + name) }));
  s.folders = { paths, id, path };
  return { id, parent, name: leaf(path), location: label(root, path), items, total: matches.length, offset: start,
    existing: ctx.state.workspaces.some(w => w.path === path) };
}

export async function openProject(ctx, s, msg, online) {
  const { state } = ctx;
  const grant = s.grant;
  const adding = msg.type === 'addProject';
  const path = adding ? (s.folders && s.folders.id === msg.folder && s.folders.path) :
    msg.target && state.workspaces.find(w => s.projectIds.get(w.path) === msg.target)?.path;
  const exists = () => state.workspaces.some(w => w.path === path);
  const check = () => {
    if (!online() || s.grant !== grant || !path || !adding && !exists()) throw Error(changed);
    if ((adding || path !== grant.scope) && !(validProjectRoot(grant.projectRoot) && inside(grant.projectRoot, path)))
      throw Error(denied);
  };
  check();
  const resolve = async () => {
    const current = await ctx.invoke('resolve_dir', { input: path }).catch(() => null);
    check();
    if (current !== path) throw Error(unavailable);
  };
  if (!adding || exists()) {
    await resolve();
    return { path, added: false };
  }
  return ctx.edit(async () => {
    check();
    await resolve();
    if (exists()) return { path, added: false };
    ctx.registerPath(path);
    if (!await ctx.persist().catch(() => false)) {
      state.workspaces = state.workspaces.filter(w => w.path !== path);
      throw Error('Mac 未能保存项目，请检查磁盘空间后重试');
    }
    check();
    return { path, added: true };
  });
}
