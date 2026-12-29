import { tr, localize } from '../i18n.js';
// Never place the key in argv, project files, the canvas layout or activity log.
// The desktop receives it once, to copy into a private MCP host configuration.
export function clientConfig(settings, key, format = 'json') {
  const command = settings.command;
  if (!command || !settings.home || !key) throw Error(tr('Verify the app location and create a new grant'));
  const env = { VIM_CANVAS_HOME: settings.home, VIM_CANVAS_MCP_TOKEN: key };
  const config = { command, args: ['--mcp'], env };
  if (format === 'codex')
    return [
      '[mcp_servers.vim_canvas]',
      'command = ' + JSON.stringify(command),
      'args = ["--mcp"]',
      '',
      '[mcp_servers.vim_canvas.env]',
      ...Object.entries(env).map(([k, v]) => k + ' = ' + JSON.stringify(v)),
    ].join('\n');
  if (format === 'stdio') return JSON.stringify({ type: 'stdio', ...config }, null, 2);
  return JSON.stringify({ mcpServers: { vim_canvas: config } }, null, 2);
}

export let roleNames, resultNames, reasonNames;
localize(() => {
  roleNames = { session: tr('Single session · Read only'), reader: tr('Project · Read only'), planner: tr('Project · Proposals') };
  resultNames = {
    pending: tr('Awaiting review'),
    applying: tr('Applying'),
    applied: tr('Applied'),
    failed: tr('Not applied'),
    staged: tr('Draft saved only'),
    rejected: tr('Rejected'),
    cancelled: tr('Canceled'),
    expired: tr('Expired'),
    uncertain: tr('Check result'),
  };
  reasonNames = {
    WORKSPACE_HIDDEN: tr('The project is hidden. Restore it from the sidebar and read the canvas again.'),
    ACCESS_DENIED: tr('Access is no longer valid. Check the client and project.'),
    CANVAS_CHANGED: tr('The canvas changed. The proposal was not applied. Ask the client to read the canvas again.'),
    DOCUMENT_CHANGED: tr('Shared context changed. Read the file again and check the diff.'),
    EDITOR_OPEN: tr('nvim is editing this context. Save and quit before proposing again.'),
    DOCUMENT_UNAVAILABLE: tr('Context not found. Check the file with :mdpath.'),
    DOCUMENT_WRITE_FAILED: tr('Couldn’t write shared context. Check storage and file permissions.'),
    SAVE_FAILED: tr('Save failed. Check disk space, file permissions and the current canvas.'),
    EXPIRED: tr('Proposal expired. Read the canvas again before submitting another.'),
    SESSION_BUSY: tr('This session is busy or awaiting confirmation. Check the original terminal first.'),
    SESSION_CHANGED: tr('Submission blocked because the target session or input changed.'),
    SESSION_UNAVAILABLE: tr('Session not found. Check the project and card.'),
    DRAFT_PRESENT: tr('The session’s unsent draft was preserved.'),
    AGENT_UNAVAILABLE: tr('CLI not found. Check the installation and reopen Vimber.'),
    DESKTOP_BUSY: tr('Wait for the current operation to finish, then return to the canvas and retry.'),
    DELIVERY_REFUSED: tr('This input or session can’t receive a message. Check the original terminal.'),
    DELIVERY_UNCERTAIN: tr('Check the original terminal before clearing the flag with :checked. Do not resend.'),
    FORK_FAILED: tr('Fork failed. Check history and the fork point with :fork on the canvas.'),
    INTERRUPTED: tr('Vimber quit during the operation. Check the canvas and terminal. Do not resend.'),
    PROPOSAL_FINAL: tr('This proposal was already handled. Check history.'),
  };
});
export const outcomeText = (r) =>
  reasonNames[r.reason] ||
  {
    launched: tr('The first message was passed to the new process. Check the canvas for progress.'),
    submitted: tr('Sent to the original session. Waiting for the CLI.'),
    draft_only: tr('Saved to canvas without starting a CLI.'),
  }[r.delivery] ||
  (r.status === 'applied' ? tr('Canvas updated.') : r.status === 'uncertain' ? tr('Check the canvas and original terminal. Do not resend.') : '');
