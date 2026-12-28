// These are data contracts. This file also runs in the offline package tools.
import { identity, fields, record, required, text } from '../contract.js';

export const BUNDLE_BYTES = 256 * 1024;
export const DATA_BYTES = 64 * 1024;
export const byteLength = value => new TextEncoder().encode(value).length;

export const capabilities = {
  'projects.read': ['项目名称', '项目列表及当前选择，不含目录路径'],
  'agents.read': ['Agent 列表', '已配置的 Agent 名称和可用状态，不含启动命令'],
  'sessions.read': ['当前项目的会话', '会话标题、Agent、状态与时间，不含对话内容'],
  'canvas.read': ['画布布局', '当前项目中会话卡片的位置，需同时允许读取会话'],
  'sessions.open': ['查看会话', '点击系统按钮后打开只读会话，需同时允许读取会话'],
  'terminal.open': ['进入交互', '逐次确认后进入所选会话，不可发送按键，需同时允许读取会话'],
  'files.pick': ['选取文本文件', '仅接收你选中的 UTF-8 文件名与正文，最大 64 KB'],
  'network.read': ['请求公开数据', '逐次确认后读取下列固定 HTTPS 地址，无凭据、无重定向'],
  storage: ['保存偏好', '最多 64 KB，仅本插件可读写，卸载时删除'],
};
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
    values.every(v => typeof v === 'string' && validate(v)), label + ' 有重复或不支持的值');
}

export function validateGrants(permissions, grants) {
  unique(grants, g => permissions.includes(g), '授权');
  required(!grants.some(g => needsSessions.includes(g)) || grants.includes('sessions.read'), '请同时允许读取当前项目的会话');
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
  fields(m, ['api','id','version','view','command','keys','description','permissions','events','endpoints'], '插件清单');
  required(m.api === 2, '独立面板需要 api 2');
  identity(m);
  required(!/[\u202a-\u202e\u2066-\u2069]/.test(m.view.title + m.description), '界面文字含有方向控制字符');
  required(m.view.kind === 'panel', '插件包需要使用 panel 视图');
  required(['inbox','layers','bookmark','sunrise','diff','clock','spark','chart','plugin'].includes(m.view.icon), '未知的图标');
  required(text(m.description, 200), '请用不超过 200 字的一行文字描述插件');
  const { permissions, events = [], endpoints = [] } = m;
  unique(permissions, p => Object.hasOwn(capabilities, p), '权限声明');
  validateGrants(permissions, permissions);
  unique(events, e => Object.hasOwn(subscriptions, e) && permissions.includes(subscriptions[e]), '订阅事件或对应权限');
  unique(endpoints, publicEndpoint, '固定 HTTPS 地址');
  required(endpoints.length <= 4 && !!endpoints.length === permissions.includes('network.read'), '网络权限需声明 1 至 4 个固定 HTTPS 地址');
  // Review, confirmation and transport all use the browser's actual URL.
  return { events, ...m, endpoints:endpoints.map(value => new URL(value).href) };
}

export function unpack(source) {
  required(typeof source === 'string' && byteLength(source) <= BUNDLE_BYTES, '需要 256 KB 以内的 .vimber 文件');
  let bundle;
  try { bundle = JSON.parse(source); } catch { throw Error('无法读取插件包，请检查 .vimber 文件格式'); }
  fields(bundle, ['manifest','code'], '插件包');
  required(typeof bundle.code === 'string' && bundle.code.trim(), '插件包缺少 main.js');
  panelManifest(bundle.manifest);
  return bundle;
}

export function packageEntry(file, bundle, revision = 'preview', grants = [], enabled = true) {
  return { file, content: JSON.stringify(bundle.manifest), package: { revision, grants, enabled } };
}

export function installedPanel(raw, meta) {
  const spec = panelManifest(raw);
  fields(meta, ['revision','grants','enabled'], '安装信息');
  required(text(meta.revision, 64) && typeof meta.enabled === 'boolean', '安装信息不完整');
  validateGrants(spec.permissions, meta.grants);
  return { ...spec, package: meta, enabled: meta.enabled };
}
