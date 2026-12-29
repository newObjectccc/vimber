import { tr } from './i18n.js';
import { esc } from './ansi.js';
import { keyHint, shortcut } from './bindings/runtime.js';
import { needsHook, supported } from './consensus.js';

const builtinNames = new Map([
  ['claude', 'Claude Code'], ['codex', 'Codex'], ['droid', 'Droid'], ['pi', 'Pi'], ['grok', 'Grok Build'],
]);

function sections(agents) {
  return [
    [tr('Configured'), agents.filter(a => a.available && !a.detected)],
    [tr('Detected · terminal only'), agents.filter(a => a.available && a.detected)],
    [tr('Unavailable'), agents.filter(a => !a.available)],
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
  if (!agent && id === 'dsh') return tr('DeepSeek Harness not recognized. Check where dsh came from or set its command in agents.json.');
  if (!agent) return tr('{0} not found. Press {1}, then {2} to rescan. Configure other CLIs in agents.json.', id, shortcut('canvas.new'), keyHint('picker.scan','Ctrl+R'));
  return tr('No executable found for {0}. Check the installation path, then press {1} and {2} to rescan.', id, shortcut('canvas.new'), keyHint('picker.scan','Ctrl+R'));
}

export function agentMenu(agents, picker, last, refreshing, warning) {
  const { plan, selected, notice } = picker;
  const ready = agents.filter(a => a.available).length;
  const row = a => {
    const label = a.detected || builtinNames.get(a.id) || a.id;
    // Custom arguments can include private settings. Only show the executable.
    const command = a.detected ? a.command.join(' ') : a.command?.[0] || a.id;
    const hint = !a.available ? a.issue ? tr('Missing tui configuration') : tr('Not found')
      : a.detected ? a.id
      : a.command?.length ? tr('Custom') : tr('Built-in');
    const limits = !a.detected ? ''
      : needsHook(a.id) ? tr('Terminal only. Shared context needs a hook that you add once, see the README. Automatic sending is unavailable.')
      : supported({ agent: a.id }) ? tr('Terminal only. Shared context is supported, see the README for required versions. Automatic sending is unavailable.')
      : tr('Terminal only. Automatic sending and shared context are unavailable.');
    const title = [command, a.issue || limits].filter(Boolean).join('\n');
    const active = selected === a.id;
    return `<button type="button" class="agent-option${active ? ' sel' : ''}" data-cli="${esc(a.id)}"
      title="${esc(title)}" aria-current="${active}" aria-disabled="${!plan && !a.available}">
      <kbd>${esc(a.key || '·')}</kbd><span>${esc(label)}</span>
      ${last === a.id && a.available ? `<small>${tr('Last used')}</small>` : ''}
      <code>${esc(hint)}</code><b aria-hidden="true">${active ? '↵' : ''}</b></button>`;
  };
  const content = sections(agents).map(([title, rows]) =>
    `<section><h4>${title}</h4>${rows.map(row).join('')}</section>`).join('');
  const problem = notice || warning || agents.find(a => a.issue)?.issue;
  const tip = !ready && !plan ? tr('No CLI found. Install one and rescan, or edit agents.json.')
    : plan ? tr('Drafts only. Paste and send manually in terminal-only agents.')
    : agents.some(a => a.detected) ? tr('Press i to reattach. After exit, resume from the CLI.')
    : tr('Installed CLIs are detected automatically. Add other commands to agents.json.');
  return `<div class="agent-top"><h3>${plan ? tr('Choose a draft target') : tr('New session')}</h3><span>${tr('{0}{1} available', picker.refreshed && !refreshing ? `${tr('Refreshed ·')} ` : '', ready)}</span>
    <button type="button" data-rescan title="${tr('Read your login shell’s PATH again and rescan for CLIs ({0})', esc(keyHint('picker.scan','Ctrl+R')))}" ${refreshing ? 'disabled' : ''}>${refreshing ? tr('Scanning…') : tr('↻ Rescan')}</button>
    <button type="button" data-close-picker aria-label="${tr('Deselect')}" title="${tr('Deselect ({0})', esc(shortcut('picker.close')))}">×</button></div>
    <div class="agent-list">${content}</div>
    <div role="status" class="agent-tip${problem ? ' warning' : ''}">${esc(problem || tip)}</div>`;
}
