export const statusLabel = {
  starting: '启动中', working: '忙碌', waiting: '等你回应', done: '本轮结束', idle: '空闲',
  interrupted: '中断', exited: '已退出', saved: '休眠',
  error: '请求失败', blocked: '无法启动', verify: '核对上次发送', planned: '待启动',
};

export function targetFor(spec, project, workspaces, current) {
  const mapping = spec.opts.workspaceByProject;
  if (!project || !Object.hasOwn(mapping, project)) return { path: current || workspaces[0]?.path || '' };
  const target = mapping[project];
  const found = workspaces.filter(w => w.path === target || w.name === target);
  if (found.length === 1) return { path: found[0].path, mapped: true };
  return { path: '', warning: `${project} 映射到「${target}」，${found.length ? '有多个同名项目' : '尚未找到此项目'}，请选择目录。` };
}
