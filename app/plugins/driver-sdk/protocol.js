import { tr } from './i18n.js';
// Driver API v1. This module is shared by the offline builder and the host.
export const FORMAT = 'vimber-driver/1';
export const DOMAIN = 'Vimber driver v1\n';
export const LIMIT = 512 * 1024;
export const bytes = value => new TextEncoder().encode(value);
export const versionOK = version => typeof version === 'string' &&
  /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(version);

export function validatePayload(p) {
  if (p?.api !== 1 || p.serviceVersion !== 1) throw Error(tr('A different Vimber plugin API version is required', '需要其他版本的 Vimber 插件接口'));
  if (typeof p.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(p.id) ||
      p.entry?.api !== 1 || p.entry.id !== p.id || p.entry.view?.slot !== 'sidebar.top' ||
      typeof p.service !== 'string' || !versionOK(p.version))
    throw Error(tr('Invalid official plugin ID, version or entry point', '官方插件标识、版本或入口无效'));
  if (typeof p.code !== 'string' || !p.code.trim() || typeof p.css !== 'string')
    throw Error(tr('No loadable UI module', '缺少可加载的界面模块'));
  return p;
}
