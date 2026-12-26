// Never place the key in argv, project files, the canvas layout or activity log.
// The desktop receives it once, to copy into a private MCP host configuration.
export function clientConfig(settings, key, format = 'json') {
  const command = settings.command;
  if (!command || !settings.home || !key) throw Error('请确认应用安装位置后重新创建授权');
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

export const roleNames = { session: '单会话只读', reader: '项目只读', planner: '项目可提案' };
export const resultNames = {
  pending: '待审阅',
  applying: '正在应用',
  applied: '已应用',
  failed: '未应用',
  staged: '仅保存了草稿',
  rejected: '已拒绝',
  cancelled: '已取消',
  expired: '已过期',
  uncertain: '请核对结果',
};
export const reasonNames = {
  WORKSPACE_HIDDEN: '项目已隐藏。请从左栏恢复后重新读取画布。',
  ACCESS_DENIED: '授权已失效，请重新检查客户端与项目。',
  CANVAS_CHANGED: '画布已变化，原提案未应用。请让客户端重新读取画布。',
  DOCUMENT_CHANGED: '共识已变化，请重新读取文件并核对差异。',
  EDITOR_OPEN: '共识正由 nvim 编辑。请保存并退出后重新提案。',
  DOCUMENT_UNAVAILABLE: '找不到共识。用 :mdpath 核对原文件。',
  DOCUMENT_WRITE_FAILED: '共识写入失败。请检查存储空间与文件权限。',
  SAVE_FAILED: '保存失败。请核对磁盘空间、文件权限和当前画布。',
  EXPIRED: '提案已过期，请重新读取画布后再提案。',
  SESSION_BUSY: '会话正在工作或等待确认，请先回到原终端查看。',
  SESSION_CHANGED: '目标会话或输入框已有变化，已阻止提交。',
  SESSION_UNAVAILABLE: '找不到原会话，请核对项目和卡片。',
  DRAFT_PRESENT: '原会话有未发送草稿，已保留。',
  AGENT_UNAVAILABLE: '找不到指定的 CLI，请检查安装后重开应用。',
  DESKTOP_BUSY: '请等当前操作结束，回到画布后重试。',
  DELIVERY_REFUSED: '输入框或会话不符合发送条件，请在原终端核对。',
  DELIVERY_UNCERTAIN: '请先检查原终端，确认后再用 :checked 解除标记。请勿重发。',
  FORK_FAILED: '分叉失败，请从画布用 :fork 核对会话历史与分叉点。',
  INTERRUPTED: '操作过程中桌面已退出，请核对画布和终端。请勿重发。',
  PROPOSAL_FINAL: '提案已经处理，请查看记录。',
};
export const outcomeText = (r) =>
  reasonNames[r.reason] ||
  {
    launched: '首条内容已交给新进程，请在画布查看进度。',
    submitted: '已提交到原会话，等待 CLI 响应。',
    draft_only: '已保存到画布，未启动 CLI。',
  }[r.delivery] ||
  (r.status === 'applied' ? '画布已更新。' : r.status === 'uncertain' ? '请核对画布和原终端，请勿重发。' : '');
