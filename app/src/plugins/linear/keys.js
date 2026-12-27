import { folderKeys } from './folders.js';
import { needsPreview } from './markdown.js';

const move = [['j k', '选 Issue'], ['/', '搜索']];
const back = [['Esc', '返回'], ['?', '帮助']];
const file = [['c', '共识'], ['t', '验收'], ['p', '项目'], ['e a', '切换 Agent']];
const sessions = [['1 2', '执行 / 验收会话'], ['v', '画布']];
const choice = { consensus: '写共识', acceptance: '写验收', project: '选项目', seen: '移除提醒' };

export function guide(s) {
  const show = (keys, name = 'LINEAR', color = 'blue') => ({ keys, name, color });
  if (s.h.dialog.open && s.h.dialog.querySelector?.('[data-ls-folder]')) return show(folderKeys, 'PATH');
  if (s.h.dialog.open) return show([['Tab', '切换'], ['⌘↵', '确认'], ['Esc', '取消']]);
  if (s.referencing) return show([['j k', '滚动'], ['⌃d u', '翻页'], ['Esc', '回到编辑']], 'READ');
  if (s.edit) {
    const normal = s.mode === 'normal';
    return show([['Esc', normal ? '保存并返回' : '普通模式'], ...(normal ? [['i','插入'],[':w','保存']] : []),
      ...(s.hasReference ? [['⌘I','对照资料']] : []), ['⌘S', '保存并返回'], ['⌘↵', s.edit.doc === 'consensus' ? '写验收用例' : '回到流程'], ['⌘/', '帮助']],
      s.mode.toUpperCase(), normal ? 'blue' : 'green');
  }
  if (s.job) return show([['Esc', '取消授权']]);
  if (s.picking) return show([['j k', '选择项目'], ['Enter','确认'], ['Esc','返回']]);
  if (s.searching) return show([['↑ ↓','选择'], ['Enter','定位'], ['Esc','清除搜索']]);
  if (!s.feed && !s.rows.length) return show([['Enter','授权 Linear'], ...back]);
  const sync = s.feed?.connected ? [['r','刷新']] : [['⇧L','授权 Linear']];
  if (!s.row) return show([...(s.query ? [['/', '搜索']] : []), ...sync,...back]);
  const more = s.row.updates.length ? [['m','已读']] : [];
  const item = s.row.item;
  if (!s.row.removed && (item.body || item.lastComment) && (s.launch || needsPreview(item)))
    more.unshift(['l',s.expanded ? '收起详情' : '展开详情']);
  if (s.launch) {
    const retry = s.launch.work.startedAt && !s.launch.check.startedAt;
    return show([...move,...sessions,...(retry ? [['⌘↵','只启动验收']] : []),
      ...(s.row.launches.length > 1 ? [['[ ]','切换轮次']] : []),...(!s.row.removed ? [['n', '再开一轮']] : []),
      ...more, ['⌃d u','滚动'], ...back], 'FLOW');
  }
  if (s.row.removed) return show([...move,...more,...back]);
  const next = s.docError ? ['Enter','重新读取'] : s.step === 'launch' ? ['⌘↵', '启动'] : ['Enter',choice[s.step] || '下一步'];
  return show([...move, next, ...file,...more,['o','原文'], ...sync, ['⌃d u','滚动'], ...back]);
}

export const helpRows = [
  ['Work Station  Enter  r  ⇧L  ⇧D','首次授权 Linear · 刷新 · 重新授权 · 断开'],
  ['j k  /  m  l  o', '选择 Issue · 搜索 · 已读 · 展开详情 · Linear 原文'],
  ['p  c  t  e  a', '选择项目 · 共识 · 验收 · 切换执行和验收 Agent'],
  ['添加项目  ↑ ↓  ⌃n ⌃p  Tab  ⌃w  Enter', '选择文件夹 · 进入 · 上级 · 添加并选择'],
  ['编辑  Esc  :w  :wq  ⌘S', '普通模式/返回 · 保存 · 保存返回 · 保存返回'],
  ['编辑  ⌘I  ⌘Enter', '对照资料 · 共识切到验收 · 验收回到流程'],
  ['流程  ⌘Enter', '启动两个会话 · 仅验收启动失败时补启动验收'],
  ['1  2  v  n  [ ]', '执行会话 · 验收会话 · 画布 · 再开一轮 · 查看前后轮次'],
  ['⌃d  ⌃u  Esc', '详情向下/向上滚动 · 返回'],
];

export function keyboard(s, e) {
  // Return true to reserve the event from the canvas leader handler, even
  // when the browser/editor must still perform its default action.
  if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return true;
  const k = e.key;
  const escape = k === 'Escape' || (e.ctrlKey && k === '[');
  const run = (op, repeat = false) => {
    e.preventDefault();
    if (!e.repeat || repeat) s.action(op);
    return true;
  };
  if (s.edit) {
    if (s.referencing) {
      if (escape || k === 'q' || (e.metaKey && k === 'i')) return run('resume-edit');
      if (e.ctrlKey && ['u','d'].includes(k)) return run(k === 'd' ? 'scroll-down' : 'scroll-up', true);
      if (!e.metaKey && !e.altKey && !e.ctrlKey && ['j','k'].includes(k)) return run(k === 'j' ? 'line-down' : 'line-up', true);
    }
    return true;
  }
  if (s.job && escape) return run('cancel');
  if (s.searching || e.target.matches?.('[data-ls-search]') && !e.target.readOnly) {
    if (escape) return run('clear');
    if (k === 'Enter') return run('located');
    if (k === 'ArrowDown' || k === 'ArrowUp') return run(k === 'ArrowDown' ? 'down' : 'up', true);
    return true;
  }
  if (k === 'Enter' && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey) {
    if (s.picking || s.sending || s.job) return run('ignore');
    if (s.launch && (!s.launch.work.startedAt || s.launch.check.startedAt)) {
      e.preventDefault();
      return true;
    }
    return run(s.launch ? 'listener' : 'launch');
  }
  if (s.picking && k === 'Tab') return run(e.shiftKey ? 'up' : 'down', true);
  if (!e.metaKey && !e.altKey && e.ctrlKey && ['u','d'].includes(k)) return run(k === 'd' ? 'scroll-down' : 'scroll-up', true);
  if (escape) return run('back');
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (k === 'j' || k === 'ArrowDown') return run('down', true);
  if (k === 'k' || k === 'ArrowUp') return run('up', true);
  if (k === 'Enter') {
    if (e.target.tagName === 'BUTTON' && !s.picking) {
      if (e.repeat) e.preventDefault();
      return true;
    }
    if (s.picking) return run('choose');
    if (!s.feed && !s.rows.length) return run('connect');
    if (!s.row) return run(s.feed?.connected ? 'sync' : 'connect');
    if (s.target && !s.docs) return run(s.docError ? 'reload' : 'consensus');
    if (s.step === 'launch') return run('ready');
    if (s.launch) return run(s.launch.check.startedAt ? 'check-session' : 'work-session');
    return run(s.step);
  }
  if (s.picking) return k === 'q' ? run('back') : true;
  const op = ({ '/':'search', p:'project', c:'consensus', t:'acceptance', e:'work', a:'check',
    m:'seen', l:'expand', o:'original', r:'sync', L:'connect', D:'disconnect',
    '1':'work-session', '2':'check-session', v:'canvas', n:'new', '[':'older', ']':'newer' })[k];
  if (op) return run(op);
  return false;
}
