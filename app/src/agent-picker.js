import { esc } from './ansi.js';
import { keyHint, shortcut } from './bindings/runtime.js';

const builtinNames = new Map([
  ['claude', 'Claude Code'], ['codex', 'Codex'], ['droid', 'Droid'], ['pi', 'Pi'], ['grok', 'Grok Build'],
]);

function sections(agents) {
  return [
    ['已配置', agents.filter(a => a.available && !a.detected)],
    ['自动发现 · 终端接入', agents.filter(a => a.available && a.detected)],
    ['暂不可用', agents.filter(a => !a.available)],
  ].filter(([, rows]) => rows.length);
}

export function agentChoice(agents, plan, preferred, step = 0) {
  const choices = sections(agents).flatMap(([, rows]) => rows).filter(a => plan || a.available);
  if (!choices.length) return '';
  const index = choices.findIndex(a => a.id === preferred);
  if (index < 0) return choices[step < 0 ? choices.length - 1 : 0].id;
  return choices[(index + step + choices.length) % choices.length].id;
}

export function missingAgent(id, agent) {
  if (agent?.issue) return agent.issue;
  if (!agent && id === 'dsh') return '未识别到 DeepSeek Harness，请检查 dsh 来源或在 agents.json 中指定命令';
  if (!agent) return `未发现 ${id}。按 ${shortcut('canvas.new')} 后用 ${keyHint('picker.scan','Ctrl+R')} 刷新，其他 CLI 可在 agents.json 中配置`;
  return `未找到可执行的 ${id}，请检查安装路径，按 ${shortcut('canvas.new')} 后用 ${keyHint('picker.scan','Ctrl+R')} 刷新`;
}

export function agentMenu(agents, picker, last, refreshing, warning) {
  const { plan, selected, notice } = picker;
  const ready = agents.filter(a => a.available).length;
  const row = a => {
    const label = a.detected || builtinNames.get(a.id) || a.id;
    // Custom arguments can include private settings. Only show the executable.
    const command = a.detected ? a.command.join(' ') : a.command?.[0] || a.id;
    const hint = !a.available ? a.issue ? '缺少 tui 配置' : '未找到'
      : a.detected ? a.id
      : a.command?.length ? '自定义' : '内置';
    const title = [command, a.issue || (a.detected ? '仅接入终端，未启用自动发送和共识注入' : '')].filter(Boolean).join('\n');
    const active = selected === a.id;
    return `<button type="button" class="agent-option${active ? ' sel' : ''}" data-cli="${esc(a.id)}"
      title="${esc(title)}" aria-current="${active}" aria-disabled="${!plan && !a.available}">
      <kbd>${esc(a.key || '·')}</kbd><span>${esc(label)}</span>
      ${last === a.id && a.available ? '<small>上次使用</small>' : ''}
      <code>${esc(hint)}</code><b aria-hidden="true">${active ? '↵' : ''}</b></button>`;
  };
  const content = sections(agents).map(([title, rows]) =>
    `<section><h4>${title}</h4>${rows.map(row).join('')}</section>`).join('');
  const problem = notice || warning || agents.find(a => a.issue)?.issue;
  const tip = !ready && !plan ? '未找到可用的 CLI。安装后重新检测，或配置 agents.json。'
    : plan ? '仅创建草稿。终端接入的 Agent 需手动粘贴发送。'
    : agents.some(a => a.detected) ? '运行时按 i 接回终端，进程退出后需在 CLI 内恢复。'
    : '自动查找已安装的 CLI。其他命令可在 agents.json 中配置。';
  return `<div class="agent-top"><h3>${plan ? '选择草稿目标' : '新会话'}</h3><span>${picker.refreshed && !refreshing ? '已刷新 · ' : ''}${ready} 个可用</span>
    <button type="button" data-rescan title="重新读取登录 Shell 的 PATH 并检测 CLI（${esc(keyHint('picker.scan','Ctrl+R'))}）" ${refreshing ? 'disabled' : ''}>${refreshing ? '检测中…' : '↻ 重新检测'}</button>
    <button type="button" data-close-picker aria-label="取消选择" title="取消选择（${esc(shortcut('picker.close'))}）">×</button></div>
    <div class="agent-list">${content}</div>
    <div role="status" class="agent-tip${problem ? ' warning' : ''}">${esc(problem || tip)}</div>`;
}
