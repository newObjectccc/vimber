import { NEW } from '../../src/mobile/attachments.js';

export const names = { claude: 'Claude', codex: 'Codex', droid: 'Droid', pi: 'Pi', grok: 'Grok' };
export const labels = {
  waiting: '待处理', working: '进行中', done: '已完成', error: '请求失败', idle: '空闲',
  blocked: '无法启动', saved: '已休眠', exited: '已退出', interrupted: '已中断', starting: '启动中',
};
export function statusText(card) {
  if (card.approval) return '待审批';
  if (card.status === 'working' && card.networkRetry) return '重连中';
  if (card.status === 'error' && card.connectionFailed) return '连接失败';
  return labels[card.status] || '同步中';
}
export const filters = { all: '全部会话', waiting: '待处理', working: '进行中', drafts: '有草稿', archived: '已收起' };
export const hasDraft = (s, id) => !!(s.drafts[id]?.trim() || s.attachments?.[id]?.length);
export const downloadHint = s => s.download?.stage === 'ready' ? '请先保存或丢弃已下载的安装包。' :
  s.download?.stage === 'saving' ? '正在保存安装包。' :
    s.download?.stage === 'receiving' ? '请先完成或取消安装包下载。' : '';
export const selectedCard = s => s.id === NEW && s.newAgent && s.permissions.manage
  ? { id: NEW, agent: s.newAgent, title: '新会话', fresh: true }
  : s.cards.find(c => c.id === s.id);
export const grantHelp = (s, label) => s.features < 2 ? '请先更新 Mac 上的 Vimber。' :
  `在 Mac 右下角打开「移动端」，点设备旁的「权限」，开启「${label}」并保存。`;

export function timeOf(at) {
  const d = new Date(at);
  if (!at || !Number.isFinite(d.valueOf())) return '';
  const clock = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return new Date().toDateString() === d.toDateString() ? clock : `${d.getMonth()+1}月${d.getDate()}日 ${clock}`;
}

export function relative(at, now) {
  const date = new Date(at);
  if (!at || !Number.isFinite(date.valueOf())) return '';
  const minutes = Math.floor((now - date) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)} 天`;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

// A missing branch (detached checkout or non-Git folder) is distinct from all.
export function filterCards(s, { query = '', status = 'all', branch = null, agent = null } = {}) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return s.cards.filter(c => {
    if (!!c.archived !== (status === 'archived')) return false;
    if (branch !== null && (c.branch || '') !== branch) return false;
    if (agent && c.agent !== agent) return false;
    if (status === 'drafts' && !hasDraft(s, c.id)) return false;
    if (status === 'waiting' && c.status !== 'waiting' && !c.approval) return false;
    if (status === 'working' && !['working', 'starting'].includes(c.status)) return false;
    if (!terms.length) return true;
    const fields = [c.title, c.originalTitle, names[c.agent], c.branch, statusText(c), s.previews[c.id]].join(' ').toLowerCase();
    return terms.every(term => fields.includes(term));
  });
}

// Mirror the Mac's text-only input rules so a rejected draft can be fixed
// before an operation begins. The desktop still validates on every delivery.
export function draftIssue(draft) {
  const text = draft.trim();
  if (new TextEncoder().encode(text).length > 8192) return '消息超过 8 KiB，请分段发送';
  if (/^[\/!@>]|^-(?! )/.test(text)) return '消息开头可能触发 CLI 命令，请调整文字或在 Mac 上发送';
  if (/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(text)) return '请先移除制表符或控制字符';
  return '';
}

export function insertText(draft, start, end, kind, reply = '') {
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const prefix = before && !before.endsWith('\n') ? before + '\n' : before;
  if (kind === 'apk') {
    const request = '请把 Android 安装包放在当前项目里，在最终回复中用反引号写出 APK 的相对路径。Pocket 会显示下载按钮。';
    const rest = draft.slice(start);
    return { text: prefix + request + (rest && !rest.startsWith('\n') ? '\n' : '') + rest, caret: prefix.length + request.length };
  }
  if (kind === 'code') {
    const code = draft.slice(start, end);
    return { text: prefix + '```\n' + code + '\n```\n' + after, caret: prefix.length + 4 + code.length };
  }
  // Quoting should never replace any of the user's existing words.
  const quote = `「${reply.trim().replace(/\t/g, '  ')}」\n`;
  return { text: prefix + quote + draft.slice(start), caret: prefix.length + quote.length };
}
