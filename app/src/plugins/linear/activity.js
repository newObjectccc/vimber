import { changePreview, stableText } from './markdown.js';
import { deadline, dayKey } from '../deadlines.js';
import { statusLabel } from '../inbox.js';

export const LINEAR = 'linear.mine';
export const isStation = spec => spec?.view.kind === 'linearPipeline';

export const priority = ['无优先级', '紧急', '高', '中', '低'];
export const roles = ['work', 'check'];
export const labels = { work: '执行', check: '验收', consensus: '共识', acceptance: '验收' };

// A local change detector, not an identifier. The layout never needs a
// second copy of a description or a comment to compare successive snapshots.
function fingerprint(text = '') {
  let n = 0;
  for (let i = 0; i < text.length; i++) n = (Math.imul(n, 31) + text.charCodeAt(i)) | 0;
  return n + '/' + text.length;
}

const lines = text => (text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 32);

export function mark(item) {
  const { code, title, priority, stage, due, comments, commentId } = item;
  const body = stableText(item.body);
  return { code, title, priority, stage, due, comments, commentId, body: fingerprint(body),
    lines: lines(body).map(fingerprint), reply: fingerprint(stableText(item.lastComment)) };
}

export function changes(previous, item, next = item && mark(item)) {
  if (!previous) return ['新分给我'];
  if (!item) return ['已离开我的未完成列表'];
  const result = [];
  if (previous.priority !== next.priority) result.push('优先级 ' + priority[previous.priority] + ' → ' + priority[next.priority]);
  if (previous.due !== next.due) result.push('截止日 ' + (previous.due || '未定') + ' → ' + (next.due || '已移除'));
  if (previous.stage !== next.stage) result.push((previous.stage || '未标记') + ' → ' + (next.stage || '未标记'));
  if (previous.title !== next.title) result.push('标题已改，原为「' + previous.title + '」');
  if (previous.body !== next.body) {
    const current = lines(stableText(item.body));
    const line = previous.lines && current.find(s => !previous.lines.includes(fingerprint(s)));
    const changed = line && changePreview(line);
    if (changed === '图片已更新') result.push('需求图片已更新');
    else result.push(changed ? '需求有变 · ' + changed.slice(0,64) + (changed.length > 64 ? '…' : '') : '需求描述已改');
  }
  if (next.comments > (previous.comments ?? 0)) result.push(`${next.comments - (previous.comments ?? 0)} 条新评论`);
  else if (next.commentId && (previous.commentId !== next.commentId || previous.reply !== next.reply)) result.push('评论已更新');
  return result;
}

export function watch(data, state) {
  const feed = data.feeds.find(f => f.source === LINEAR);
  const items = feed ? [...data.items, ...data.hidden].filter(i => i.source === LINEAR && i.account === feed.account) : [];
  // First sync is a baseline. A failed refresh never replaces it.
  if (feed && state.linearWatch?.account !== feed.account) {
    state.linearWatch = { account: feed.account, seen: Object.fromEntries(items.map(i => [i.id, mark(i)])) };
  }
  const seen = feed ? state.linearWatch.seen : {};
  const rows = new Map();
  for (const item of items) {
    const previous = seen[item.id], next = mark(item);
    // Upgrade old fingerprints only when the cached original still matches.
    // Preserve unrelated unread changes, including priority and new replies.
    if (previous && previous.body !== next.body && previous.body === fingerprint(item.body)) {
      previous.body = next.body;
      previous.lines = next.lines;
    }
    if (previous && previous.reply !== next.reply && previous.reply === fingerprint(item.lastComment)) previous.reply = next.reply;
    rows.set(item.id, { id:item.id, item, updates:changes(previous, item, next), launches:[] });
  }
  for (const [id, previous] of Object.entries(seen)) {
    if (!rows.has(id)) rows.set(id, { id, item: { id, code: previous.code, title: previous.title }, removed: true, updates: changes(previous), launches: [] });
  }
  for (const launch of data.launches || []) {
    const { issue: id, code, title } = launch;
    if (!rows.has(id)) rows.set(id, { id, item: { id, code, title }, removed: true, updates: [], launches: [] });
    rows.get(id).launches.push(launch);
  }
  return [...rows.values()];
}

export function acknowledge(state, row) {
  const seen = state.linearWatch?.seen;
  if (!seen || !row?.updates.length) return;
  if (row.removed) delete seen[row.id];
  else seen[row.id] = mark(row.item);
  row.updates = [];
}

export function urgency(item, now) {
  const due = deadline(item, now);
  if (due?.overdue) return '已逾期';
  if (due && dayKey(due.at) === dayKey(now)) return '今天截止';
  if (item.priority === 1) return '紧急';
  if (item.priority === 2) return '高优先级';
  return '';
}

const attention = new Set(['waiting', 'blocked', 'error', 'interrupted', 'verify']);
export function sessionInfo(launch, role, host) {
  const leg = launch[role];
  const card = host.byId(leg.card) || host.state.archive.find(c => c.id === leg.card);
  if (leg.startedAt && !card) return { role, leg, status:'missing', alert:true, label:'未找到会话卡' };
  const status = card && leg.startedAt ? host.status(card) : 'planned';
  if (card && !card.sid && host.sessionWarning?.(card)) {
    return { role, leg, card, status, alert:true, warning:host.sessionWarning(card), label:'查看终端' };
  }
  const detail = card && host.detail(card);
  return { role, leg, card, status, alert: attention.has(status) || status === 'exited',
    label: !leg.startedAt ? '未启动' : detail || statusLabel[status] || '已启动' };
}

// A finished CLI turn is not evidence of a passing test. Surface the actual
// answer, including a blocked result, without classifying it as a verdict.
export function runInfo(launch, host) {
  const [work, check] = roles.map(r => sessionInfo(launch, r, host));
  const problem = [work, check].find(x => x.alert);
  const sent = work.leg.startedAt && check.leg.startedAt;
  if (!sent || launch.error) return { alert: true, text: work.leg.startedAt ? '验收未启动' : '请核对启动记录' };
  if (problem) return { alert: true, text: labels[problem.role] + ' · ' + problem.label };
  if (check.status === 'done') return { result: true, text: '验收有回复' };
  if (work.status === 'done') return { text: '执行有回复' };
  if (work.status === 'working') return { text: '执行中' };
  if (check.status === 'working') return { text: '验收会话运行中' };
  return { text: '查看两个会话' };
}

export function ranked(rows, host, filter = '', now = Date.now()) {
  const query = filter.trim().toLocaleLowerCase();
  return rows.filter(({item}) => !query || [item.code, item.title, item.body].some(s => s?.toLocaleLowerCase().includes(query)))
    .map(row => {
      const run = row.launches[0];
      const info = run && runInfo(run, host);
      const risk = !row.removed && urgency(row.item, now);
      const rank = info?.alert ? 0 : row.updates.length ? 1 : run ? 2 : risk ? 3 : 4;
      return { ...row, rank, info, risk };
    }).sort((a, b) => a.rank - b.rank || (b.launches[0]?.at || 0) - (a.launches[0]?.at || 0) ||
      (a.item.priority || 5) - (b.item.priority || 5) || (b.item.updated || '').localeCompare(a.item.updated || ''));
}

export function nextStep(row, docs, launch) {
  if (!row) return '';
  if (launch) return 'result';
  if (row.removed) return 'seen';
  if (!docs) return 'project';
  if (!docs.consensus.body.trim()) return 'consensus';
  if (!docs.acceptance.body.trim()) return 'acceptance';
  return 'launch';
}
