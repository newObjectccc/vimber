// Agent events describe the turn. Process existence, pending decisions and
// the ability to resume are independent. Screen matching is only a fallback.
const ASKING_TOOLS = /^(AskUser|AskUserQuestion|ExitPlanMode|ExitSpecMode)$/i;
const APPROVAL = /Do you want to (proceed|make this edit|create|run)|Would you like to (run|apply|make)|Allow command\?|Press enter to confirm|\(y\/n\)|\[y\/N\]|❯ 1\. Yes|是否(?:允许|批准|执行|继续)|允许(?:执行|运行|此操作)|确认执行/i;
const MENU = /enter (select|continue) · esc|按回车(?:选择|确认)|回车确认.*取消/i;
const TRUST = /trust this (?:project )?folder|trust parent folder|Do you trust|是否信任|信任此目录/i;
const LOGIN = /please log ?in with your factory account|select (?:a |your )?login method|sign in (?:with|to) (?:chatgpt|claude|a factory custom deployment)|选择登录方式/i;
const SETUP = /(?:press )?enter to (?:confirm|continue|start)|choose the text style|select (?:a |your )?theme|按回车(?:键)?继续/i;
const UPDATES = /(?:update available|new version available|update now|发现新版本|立即更新)/i;
const BUSY = /esc to (interrupt|stop|cancel)|按 Esc (?:中断|停止)/i;
const RETRY = /Reconnecting\.{2,}|retrying in \d|正在重试/i;
const SCREEN_ERROR = /^\s*(?:[■✕×❌⏺⎿]\s*)?(?:(?:API )?Error[:：]\s*(?:40[13]|429|5\d\d|invalid api key|unauthorized)|unexpected status (?:40[13]|429|5\d\d)|not logged in|please run \/login|Authentication failed|Invalid API Key|身份验证失败|登录已失效)/i;
// Shared by the reader, mobile host and MCP registry. Hooks are a separate capability.
export const builtinAgents = Object.freeze(['codex', 'claude', 'droid', 'pi', 'grok']);
const result = (status, detail = '') => ({ status, detail });

// Some full-screen TUIs keep painting while they wait for the user. Scope
// these first-run prompts to their CLI, away from normal conversation text.
function terminalStart(agent, screen) {
  if ((agent === 'devin' && /How would you like to log in\?/i.test(screen) && /Log in with browser/i.test(screen)) ||
      (agent === 'cursor-agent' && /Press any key to log in/i.test(screen))) {
    return result('waiting', '等待登录');
  }
  if (agent === 'crush' && /Choose a Model/i.test(screen) && /enter accept/i.test(screen)) {
    return result('waiting', '选择模型');
  }
  if (agent === 'mimo' && /Xiaomi/i.test(screen) && /输入消息|Type a message|Ask anything/i.test(screen)) {
    return result('idle');
  }
}

function failure(reason) {
  if (reason === 'network_error') return result('error', '连接失败，请检查 Mac 网络或代理');
  if (/authenticat|unauthorized|invalid api key|401|403|登录/i.test(reason)) return result('error', '请检查登录或密钥');
  if (/rate_limit|quota|429|limit reached/i.test(reason)) return result('error', '已限流');
  if (/billing|credit|account_on_hold/i.test(reason)) return result('error', '账户或额度异常');
  return result('error', '本轮请求失败');
}

export function grokRetry(snap) {
  const n = snap?.hook?.networkRetry;
  return snap?.event === 'task_started' && Number.isInteger(n) && n > 0 && n <= 9999 ? n : undefined;
}

function fromEvent(event, hook) {
  switch (event) {
    case 'Working': case 'UserPromptSubmit': case 'PostToolUse': case 'task_started': return result('working');
    case 'PreToolUse': return ASKING_TOOLS.test(hook.tool_name || '') ? result('waiting', '等你回答') : result('working');
    case 'UiPrompt': return result('waiting', '等你回答');
    case 'PermissionRequest': return result('waiting', ASKING_TOOLS.test(hook.tool_name || '') ? '等你回答' : '等你批准');
    case 'Notification': {
      const why = hook.notification_type || hook.message || '';
      if (/elicitation/i.test(why)) return result('waiting', '等你回答');
      if (/permission|approval/i.test(why)) return result('waiting', '等你批准');
      return result('idle');
    }
    case 'SessionStart': return result(hook.source === 'compact' ? 'working' : 'idle');
    case 'StopFailure': case 'error': return failure(hook.error || hook.message || '');
    case 'Stop': case 'task_complete': return hook.error ? failure(hook.error) : result('done');
    case 'Interrupted': case 'Interrupt': case 'turn_aborted': return result('interrupted');
    default: return result('idle');
  }
}

export function agentState(card, snap, now, screenText, typed = {}) {
  if (!snap?.exists) return result('saved');
  if (snap.dead) return result('exited', snap.exitCode ? '退出码 ' + snap.exitCode : '');
  const quiet = now - snap.activity;
  const tail = (screenText || '').trimEnd().split('\n').slice(-18).join('\n');
  const { event, hook, eventAt } = snap;
  const current = fromEvent(event, hook || {});
  const codex = card.agent === 'codex';
  const grok = card.agent === 'grok';
  const scripted = builtinAgents.includes(card.agent);
  const menu = MENU.test(tail);
  const busy = BUSY.test(tail);
  const startup = !event || ['SessionStart','SessionEnd'].includes(event);
  if (grok) {
    // Grok's alternate screen keeps the previous reply above the new input.
    // Only the live controls can override the outcome of the previous turn.
    const footer = tail.split('\n').slice(-4).join('\n');
    if (startup && /^\s*Sign in with Grok[ \t]+l[ \t]*$/im.test(screenText || ''))
      return { status:'waiting', detail:'等待登录', inputMode:'login' };
    if (/Tab:next answer|Shift\+x:dismiss/i.test(footer) && /Enter:submit|Waiting for answers/i.test(tail))
      return { status:'waiting', detail:'等你回答', inputMode:'question' };
    // The permission dialog itself advertises Ctrl+C and shows [stop].
    if (/Tab:next option|Enter:(?:confirm|allow|approve)/i.test(footer))
      return { status:'waiting', detail:'等你批准', inputMode:'permission' };
    const retry = grokRetry(snap);
    const active = /Ctrl\+c:cancel/i.test(footer) || (/Esc:cancel/i.test(footer) && /\[stop\]/i.test(tail));
    if (!active && current.status === 'working' && typed.interruptedAt > eventAt && /Enter:send|Ctrl\+[x.]:shortcuts/i.test(footer))
      return result('interrupted');
    if (retry) return result('working', `正在重连 · 第 ${retry} 次`);
    if (active) return result('working');
    if (!event && /Ctrl\+[x.]:shortcuts/i.test(footer)) return result('idle');
  }
  if (codex && /Hooks need review/i.test(tail)) return result('waiting', '请核对 Hook');
  if (current.status === 'error') return current;
  if (UPDATES.test(tail) && (menu || /Update now|立即更新/i.test(tail))) return result('waiting', '版本提示');
  if (startup && LOGIN.test(tail)) return result('waiting', '等待登录');
  if (startup && TRUST.test(tail)) return result('waiting', '目录信任');
  if (startup && (SETUP.test(tail) || (card.agent === 'claude' && /Syntax theme:.*ctrl\+t to disable/i.test(tail)))) return result('waiting', '等你确认');
  if (codex && menu) return result('waiting', '等你选择');
  if (current.status === 'waiting' && /Enter to select · .*Esc to cancel/i.test(tail)) return current;

  // Keypresses aren't acknowledgements. If a live prompt is still visible
  // (or an identical prompt has reappeared), it remains actionable.
  if ((current.status !== 'done' || menu) && APPROVAL.test(tail) && !busy) {
    return result('waiting', '等你确认');
  }
  if (current.status === 'interrupted') return current;
  if ((busy || RETRY.test(tail)) && !['waiting','done'].includes(current.status)) return result('working');
  // Avoid interpreting an earlier turn's errors as the result of a new turn.
  // Use this only when the CLI didn't provide a definitive result.
  if (scripted && (startup || card.agent === 'droid' || (event === 'Stop' && !hook?.outcome))) {
    for (const line of tail.split('\n').reverse()) {
      if (/^\s*[›❯>]\s+\S/.test(line)) break;
      const problem = line.match(SCREEN_ERROR);
      if (problem) return failure(problem[0]);
    }
  }
  if (!event) {
    if (!scripted && !busy) {
      const first = terminalStart(card.agent, screenText || '');
      if (first) return first;
    }
    if (scripted && !card.prompted && card.startedAt > 0 && now - card.startedAt < 3000) return result('starting');
    return result(quiet < 3000 && !codex ? 'working' : 'idle');
  }
  if (current.status === 'waiting' && !codex && event !== 'UiPrompt' && eventAt > 0 && typed.answeredAt > eventAt) {
    return result('working');
  }
  if (current.status === 'working' && !codex && eventAt > 0 && typed.interruptedAt > eventAt && quiet > 1500) {
    return result('interrupted');
  }
  return current;
}

export const deriveStatus = (...args) => agentState(...args).status;
export const needsAttention = (s, exitCode) => ['waiting', 'error', 'blocked'].includes(s) || (s === 'exited' && !!exitCode);
export const isRunning = s => s === 'starting' || s === 'working';
export const unstarted = c => !!c.stationRun && !c.sid && !c.startedAt;
export const sessionLabels = {
  done: '本轮结束',
  waiting: '等待回应', error: '请求失败', blocked: '无法启动', working: '执行中', starting: '启动中',
  planned: '待启动', saved: '休眠', idle: '空闲', interrupted: '已中断', exited: '已退出',
};
export const resumeCandidate = s => ['saved', 'exited', 'blocked'].includes(s);

export function asItem(c) {
  return { id: c.id, agent: c.agent, cwd: c.cwd || c.ws, sid: c.sid || null,
    startedAt: c.startedAt || c.archivedAt || (c.prompted || c.lastStatus || c.preview?.length ? 1 : 0) };
}

// The same pending spawn can be awaited by a background :resume and a user
// entering a card. Don't attach before it completes or replace it twice.
export function singleFlight(pending, id, run) {
  if (!pending.has(id)) pending.set(id, Promise.resolve().then(run).finally(() => pending.delete(id)));
  return pending.get(id);
}
