import { tr, localize } from './i18n.js';
export let statusLabel;
localize(() => {
  statusLabel = {
    starting: tr('Starting', '启动中'), working: tr('Busy', '忙碌'), waiting: tr('Needs a response', '等你回应'), done: tr('Turn complete', '本轮结束'), idle: tr('Idle', '空闲'),
    interrupted: tr('Interrupted', '中断'), exited: tr('Exited', '已退出'), saved: tr('Suspended', '休眠'),
    error: tr('Failed', '请求失败'), blocked: tr('Failed to start', '无法启动'), verify: tr('Check last delivery', '核对上次发送'), planned: tr('Not started', '待启动'),
  };
});

export function targetFor(spec, project, workspaces, current) {
  const mapping = spec.opts.workspaceByProject;
  if (!project || !Object.hasOwn(mapping, project)) return { path: current || workspaces[0]?.path || '' };
  const target = mapping[project];
  const found = workspaces.filter(w => w.path === target || w.name === target);
  if (found.length === 1) return { path: found[0].path, mapped: true };
  return { path: '', warning: tr('{0} maps to “{1}”. {2}. Choose a folder.', '{0} 映射到「{1}」，{2}，请选择目录。', project, target, found.length ? tr('Multiple projects share this name', '有多个同名项目') : tr('Project not found', '尚未找到此项目')) };
}
