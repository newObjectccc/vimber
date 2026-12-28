export const hostCommands = new Set('ls help q w noh fps set colorscheme colo motion settings keys config appearance keymaps add rm new b shutdown resume rename restart kill plugins mobile mcp showall hideall only copy fork origin md mdpath link unlink note plan stop delete arrange registers draft drafts draftedit draftcancel clone send checked template check group'.split(' '));
const hostKeys = new Set('fbntmxehpoacsdl');
export const isHostCommand = command => hostCommands.has(command);
export const name = /^[a-z][a-z0-9-]{0,39}$/;
export const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const text = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
export const required = (ok, msg) => { if (!ok) throw new Error(msg); };
export const reserved = k => ['constructor', 'prototype', '__proto__'].includes(k);

export function fields(value, allowed, scope) {
  required(record(value), scope + ' 必须是对象');
  for (const k of Object.keys(value)) required(allowed.includes(k), scope + ' 不支持 ' + k);
}

export function identity({ id, version, view, command, keys }) {
  required(text(id, 40) && name.test(id) && !reserved(id), 'id 应为小写字母开头的短名称');
  required(text(version, 24) && /^\d+\.\d+(\.\d+)?$/.test(version), 'version 需要精确版本号');
  fields(view, ['slot', 'kind', 'title', 'icon'], 'view');
  required(text(view.title, 36), '缺少或过长的视图标题');
  required(text(command, 40) && name.test(command) && !isHostCommand(command), '命令无效或与应用冲突');
  fields(keys, ['open'], 'keys');
  required(keys.open == null || (typeof keys.open === 'string' && /^<Space>[a-z]$/.test(keys.open) && !hostKeys.has(keys.open.at(-1))), '快捷键无效或与应用冲突');
  required(view.slot === 'sidebar.top', '不支持的插件位置');
}
