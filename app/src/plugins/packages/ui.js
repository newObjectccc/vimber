// Untrusted JSON is converted to a fixed vocabulary. Text is escaped. Only
// host-assigned integer indexes reach the action dispatcher, never an op,
// HTML attribute, CSS selector, URL or IPC command from the plugin.
import { esc } from '../../ansi.js';
import { record, required } from '../contract.js';
import { button, key } from '../ui.js';

const line = (value, limit = 128) => {
  required(typeof value === 'string' && value.trim() && value.length <= limit, '界面文字为空或过长');
  return value;
};
const tones = new Set(['default','muted','accent','success','warning','danger']);

export function compilePanel(ui, context, endpoints) {
  const actions = [], fields = new Set(), keys = new Map();
  const allowed = permission => context.permissions.includes(permission);
  let count = 0;
  function bind(action, title, icon, cls, chord, accessible) {
    const index = actions.push(action) - 1;
    const attrs = 'data-index="' + index + '"';
    if (chord !== undefined) {
      required(typeof chord === 'string' && /^[a-z0-9]$/.test(chord) && chord !== 'q' && !keys.has(chord), '面板按键冲突或不可用');
      keys.set(chord, { index, title });
      return `<button type="button" class="vc-button ${cls}" data-op="panel-action" ${attrs}>${esc(title)}${key(chord)}</button>`;
    }
    const name = accessible ? ' title="' + esc(accessible) + '" aria-label="' + esc(accessible) + '"' : '';
    return button('panel-action', title, icon, cls, attrs + name);
  }
  function list(nodes, depth) {
    required(depth <= 8 && Array.isArray(nodes) && nodes.length <= 400, '界面层级或节点数量超过限制');
    return nodes.map(n => {
      required(record(n) && ++count <= 400, '界面节点无效或超过 400 个');
      const tone = tones.has(n.tone) ? n.tone : 'default';
      switch (n.type) {
        case 'stack': case 'row': case 'grid': case 'panel':
          return `<div class="vp-${n.type}">${list(n.children,depth + 1)}</div>`;
        case 'space': return '<span class="vc-spacer"></span>';
        case 'rule': return '<hr class="vp-rule">';
        case 'heading': case 'text': case 'caption': case 'badge':
          return `<div class="vp-${n.type} vp-${tone}"${n.type === 'heading' ? ' role="heading" aria-level="2"' : ''}>${esc(line(n.text,4096))}</div>`;
        case 'metric':
          return `<div class="vp-metric vp-${tone}"><span>${esc(line(n.label))}</span><strong>${esc(line(String(n.value ?? ''),48))}</strong></div>`;
        case 'field': {
          const name = line(n.name,40);
          required(/^[a-z][a-z0-9-]*$/.test(name) && !fields.has(name) && fields.size < 16, '输入框名称无效、重复或超过 16 个');
          fields.add(name);
          const value = typeof n.value === 'string' ? n.value.slice(0,512) : '';
          return `<label class="vp-field">${esc(line(n.label))}<input type="text" autocomplete="off" spellcheck="false" maxlength="512" data-panel-field="${name}" value="${esc(value)}"></label>`;
        }
        case 'button':
          return bind({ type: 'action', id: line(n.action,256) }, line(n.label,72), '', n.primary === true ? 'primary' : 'outline', n.key);
        case 'session': case 'terminal': {
          const terminal = n.type === 'terminal';
          const permission = terminal ? 'terminal.open' : 'sessions.open';
          if (!allowed(permission) || !allowed('sessions.read')) return '';
          const session = context.sessions.find(s => s.id === n.id);
          required(session, '会话不在当前项目中');
          // Host-controlled accessible names and confirmations identify the real destination.
          const label = terminal ? '进入交互' : '查看';
          return bind({ type:n.type, id:session.id }, label, terminal ? 'terminal' : 'eye', 'quiet vp-target',
            undefined, label + ' · ' + session.title);
        }
        case 'file': return allowed('files.pick') ? bind({ type:'file' }, '选取文本文件…', 'doc', 'outline') : '';
        case 'network': {
          if (!allowed('network.read')) return '';
          required(Number.isInteger(n.index) && n.index >= 0 && n.index < endpoints.length, '未声明此数据源');
          return bind({ type:'network', index:n.index }, '读取 ' + new URL(endpoints[n.index]).host, 'external', 'outline');
        }
        default: throw Error('不支持的面板组件，请检查插件版本');
      }
    }).join('');
  }
  const html = list(ui, 1);
  return { html, actions, keys };
}
