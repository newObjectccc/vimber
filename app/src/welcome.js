import { esc } from './ansi.js';
import { tr, language } from './i18n.js';
import { shortcut } from './bindings/runtime.js';
import { icon } from './plugins/ui.js';
import { linuxDesktop } from './platform.js';

// No workspace names, paths, environment variables or CLI output go on the clipboard.
export function setupPrompt(tmux, cli) {
  if (linuxDesktop) return [
    tr('I have Vimber on Linux or WSLg. Check the distribution, desktop environment and login shell. Run all tools inside the same Linux distribution.'),
    !tmux && tr('Check for tmux 3.2 or newer. Ask before installing it with my system package manager.'),
    !cli && tr('Find my existing agent CLI or ask which one I want. Use its official instructions and ask before installing.'),
    tr('Let me sign in. Never ask for secrets. Guide me through Rescan, choosing a project and starting a session.'),
  ].filter(Boolean).join(' ');
  return [
    tr('I have Vimber on my Mac. Help me prepare my first local session.'),
    !tmux && tr('Vimber could not find tmux. Check the login shell and the bundled helper first. Ask before installing tmux.'),
    !cli && tr('Find my existing agent CLI or ask which one I want. Use its official instructions and ask before installing.'),
    tr('Let me handle sign-in. Never ask for secrets or disable Mac security. Then guide me through Rescan, choosing a project and starting a session in Vimber.'),
  ].filter(Boolean).join(' ');
}

const action = (name, glyph, label, key = '', disabled = false) =>
  `<button type="button" data-start="${name}"${disabled ? ' disabled' : ''}>${glyph ? icon(glyph, 16) : ''}${esc(label)}${key ? '<kbd>' + esc(key) + '</kbd>' : ''}</button>`;

export function welcome({ project, agents, tmux, scanning, warning }) {
  const count = agents.filter(a => a.available).length;
  const ready = !!count && tmux;
  const issues = [
    !tmux && (linuxDesktop ? tr('Install tmux 3.2 or later in this Linux distribution, then rescan.') :
      tr('Use Vimber Full or install tmux in Terminal with brew install tmux.')),
    !count && tr('Install one agent CLI, such as Codex or Claude Code. Sign in from Terminal, then rescan.'),
  ].filter(Boolean);
  const title = !project ? tr('Open your first project') : ready ? tr('Start your first session') : tr('Finish session setup');
  const check = (found, text) =>
    `<span class="${found ? 'found' : 'missing'}">${icon(found ? 'check' : 'alert', 15)}${esc(text)}</span>`;
  return `<section class="welcome">
    <header><strong>Vimber</strong>${action('language', '', language === 'en' ? '简体中文' : 'English')}</header>
    <h2>${esc(title)}</h2>
    <p>${esc(project || (linuxDesktop ? tr('Choose a Linux folder. Each session opens in that folder.') :
      tr('Choose a folder on this Mac. Each session opens in that folder.')))}</p>
    <div class="start-actions">${!project
      ? action('folder','folder',tr('Choose project folder')) + action('path','',tr('Enter a path'),':add')
      : ready ? action('session','terminal',tr('New session'),shortcut('canvas.new')) : ''}</div>
    <div class="start-tools" role="status">
      ${check(tmux, tmux ? 'tmux' : tr('tmux missing'))}
      ${check(count, count ? tr('Agent CLIs found · {0}', count) : tr('No agent CLI found'))}
      ${action('scan','sync',scanning ? tr('Scanning…') : tr('Rescan'),'',scanning)}
    </div>
    ${issues.map(text => '<p>' + esc(text) + '</p>').join('')}
    ${warning ? '<p class="missing">' + esc(warning) + '</p>' : ''}
    <footer>${!ready ? action('copy','copy',tr('Copy setup prompt for AI')) : ''}
      ${action('plugins','plugin',tr('Plugin manager'),shortcut('menu.plugins'))}</footer>
    <div class="start-keys"><kbd>Tab</kbd> ${tr('Move')}　<kbd>Enter</kbd> ${tr('Select')}</div>
  </section>`;
}
