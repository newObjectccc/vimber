import { resolvePlugins } from '../registry.js';
import { packageEntry, unpack } from './manifest.js';

export const packageCall = (h, op, args = {}) => h.host.invoke('plugin_package', { request:{ op, ...args } });
export const reference = p => ({ id: p.id, revision: p.package.revision });

export async function catalog(h) {
  // A broken package database must not take down the built-ins or v1 views.
  const [legacy, installed] = await Promise.all([
    h.rpc('catalog').catch(e => ({
      files:[{file:'工作台',error:String(e)}], switches:{}, offline:true,
    })),
    packageCall(h, 'catalog').catch(e => [{ file:'独立插件', error: String(e) }]),
  ]);
  return { ...legacy, files: [...legacy.files, ...installed] };
}

// Preview the entire registry. An install cannot silently shadow an existing
// local plugin, its key, a personal override or a disabled entry.
export function previewInstall(files, switches, source) {
  const bundle = unpack(source);
  const { id } = bundle.manifest;
  const before = resolvePlugins(files, switches);
  const prior = before.plugins.find(p => p.id === id);
  if (prior && !prior.package) throw Error('标识 ' + id + ' 已由其他插件使用');
  const candidate = packageEntry(id + '.vimber', bundle);
  const others = files.filter(f => !prior || f.file !== prior.file || f.package?.revision !== prior.package.revision);
  const after = resolvePlugins([...others, candidate], switches);
  const panel = after.plugins.find(p => p.id === id && p.package?.revision === 'preview');
  const conflict = before.plugins.find(p => p !== prior && !after.plugins.some(q => p.file === q.file && p.id === q.id));
  if (!panel || conflict || after.issues.length > before.issues.length) {
    const issue = after.issues.find(i => i.file === candidate.file || !before.issues.some(j => i.file === j.file && i.message === j.message));
    throw Error(conflict ? '与「' + conflict.view.title + '」的命令或快捷键冲突' : issue?.message || '插件与已有配置冲突');
  }
  return { bundle, panel, prior };
}
