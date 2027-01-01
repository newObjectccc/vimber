import { tr, localize } from './i18n.js';
import { terminalTurn } from './terminal-turns.js';
// Agent events describe the turn. Process existence, pending decisions and
// the ability to resume are independent. Screen matching is only a fallback.
const ASKING_TOOLS = /^(AskUser|AskUserQuestion|ExitPlanMode|ExitSpecMode)$/i;
const APPROVAL = /Do you want to (proceed|make this edit|create|run)|Would you like to (run|apply|make)|Allow command\?|Press enter to confirm|\(y\/n\)|\[y\/N\]|❯ 1\. Yes|是否(?:允许|批准|执行|继续)|允许(?:执行|运行|此操作)|确认执行/i;
const MENU = /^(?:enter (?:select|continue|confirm) · esc\b|按回车(?:选择|确认)|回车确认.*取消)/i;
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
function terminalPrompt(agent, screen, tail) {
  if (agent === 'kimi' && /^ *Trust this (?:project|folder)\? *$/im.test(tail) &&
      /^ *❯? *Trust and continue *$/im.test(tail)) {
    return result('waiting', tr('Trust this folder'));
  }
  if (agent === 'qwen' && /^ *│? *(?:Connect a Provider|连接服务商) *│? *$/im.test(screen) &&
      /^ *│? *[>❯›] +(?:Qwen Account|QwenCloud|Alibaba ModelStudio|Third-party Providers|Custom Provider|Qwen 会员账号|千问AI平台)/im.test(screen)) {
    return result('waiting', tr('Select a provider'));
  }
  if (agent === 'aider' && /^No git repo found, create one to track aider's changes.*\(Y\)es\/\(N\)o \[Yes\]: *$/i.test(tail.split('\n').at(-1))) {
    return result('waiting', tr('Needs confirmation'));
  }
  if (agent === 'copilot' && /enter to select · esc to cancel[ \t]*│?\s*(?:╰─+╯)?$/i.test(tail) &&
      /Allow path access|Do you want to allow this\?/i.test(tail)) {
    return result('waiting', tr('Needs your approval'));
  }
  if (agent === 'zcode' && /model setup required/i.test(tail) &&
      /No available models\. Configure a provider or sign in/i.test(tail)) {
    return result('waiting', tr('Select a model'));
  }
  if ((agent === 'devin' && /How would you like to log in\?/i.test(screen) && /Log in with browser/i.test(screen)) ||
      (agent === 'cursor-agent' && /Press any key to log in/i.test(screen))) {
    return result('waiting', tr('Sign-in required'));
  }
  if (agent === 'crush' && /Choose a Model/i.test(screen) && /enter accept/i.test(screen)) {
    return result('waiting', tr('Select a model'));
  }
  if (agent === 'opencode' || agent === 'mimo') {
    const footer = tail.split('\n').slice(-3).join('\n');
    if (/enter +confirm/i.test(footer) && /Allow once +Allow always +Reject/i.test(tail)) {
      return result('waiting', tr('Needs your approval'));
    }
    if (/enter +submit +esc +dismiss/i.test(footer) && /┃.*(?:select|Type your own answer)/i.test(tail)) {
      return result('waiting', tr('Needs your answer'));
    }
  }
  if (agent === 'mimo' && !BUSY.test(tail) && /Xiaomi/i.test(screen) && /输入消息|Type a message|Ask anything/i.test(screen)) {
    return result('idle');
  }
}

function failure(reason) {
  if (reason === 'network_error') return result('error', tr('Connection failed. Check your network or proxy.'));
  if (/authenticat|unauthorized|invalid api key|401|403|登录/i.test(reason)) return result('error', tr('Check your sign-in or API key'));
  if (/rate_limit|quota|429|limit reached/i.test(reason)) return result('error', tr('Rate limited'));
  if (/billing|credit|account_on_hold/i.test(reason)) return result('error', tr('Check your account or quota'));
  return result('error', tr('Request failed'));
}

export function grokRetry(snap) {
  const n = snap?.hook?.networkRetry;
  return snap?.event === 'task_started' && Number.isInteger(n) && n > 0 && n <= 9999 ? n : undefined;
}

// Codex can ask for input without pausing the turn. Only the live queue
// controls are actionable. Questions and answers also appear in the transcript.
const QUEUE_HEADING = 'Queued follow-up inputs';
function codexFollowUp(lines, tail) {
  const start = lines.findLastIndex(line => line.trim().replace(/^•\s*/, '') === QUEUE_HEADING);
  // Short panes can omit the heading. In that layout the count must be
  // directly between the running indicator and the ruled Codex prompt.
  const queue = start < 0 ? tail : lines.slice(start + 1).join('\n').trim();
  const count = start < 0
    ? queue.match(/esc to interrupt\)\s+\?[ \t]*([1-9]\d{0,3}) questions?(?:[ \t]+·[ \t]+\d+s)?\s*\n─{3,}\r?\n›/i)
    : queue.match(/^\?[ \t]*([1-9]\d{0,3}) questions?(?:[ \t]+·[ \t]+\d+s)?[ \t]*\r?\n\s*(?:⇧←|shift\+left) to answer\s*(?=$|─|›)/i);
  if (count) {
    // A subsequent response below a quoted prompt supersedes it.
    if (/^[ \t]*[•↪■]\s/m.test(queue.slice(count.index + count[0].length))) return;
    return { pendingQuestions: Number(count[1]) };
  }

  // The editor footer can wrap. "option 1/3" refers to choices in this
  // question, whereas "2 of 4" above the editor counts queued questions.
  const footer = queue.match(/\n[ \t]*enter submit\s+⌃\] skip\s+(?:option \d+\/\d+\s+)?⇧→ (main prompt|prev question)(\s+⇧← next question)?$/);
  if (!footer) return;
  // Only the top of the editor holds a position. Answers can contain "N of M" too.
  const body = queue.slice(0, footer.index);
  const editor = start < 0 ? body.replace(/^\s*•[^\n]*\n/, '').trimStart() : body;
  const position = editor.match(/^([1-9]\d{0,3}) of ([1-9]\d{0,3})[ \t]*\r?\n/);
  if (!position && (footer[1] !== 'main prompt' || footer[2])) return;
  // A single free-text answer replaces "Type your answer" as the user types.
  if (start < 0 && !position && !/\n {2}\S/.test(editor)) return;
  const questionIndex = Number(position?.[1] || 1);
  const pendingQuestions = Number(position?.[2] || 1);
  if (questionIndex <= pendingQuestions) return { pendingQuestions, questionIndex, inputMode: 'question' };
}

function fromEvent(event, hook) {
  switch (event) {
    case 'Working': case 'UserPromptSubmit': case 'PostToolUse': case 'task_started': return result('working');
    case 'PreToolUse': return ASKING_TOOLS.test(hook.tool_name || '') ? result('waiting', tr('Needs your answer')) : result('working');
    case 'UiPrompt': return result('waiting', tr('Needs your answer'));
    case 'PermissionRequest': return result('waiting', ASKING_TOOLS.test(hook.tool_name || '') ? tr('Needs your answer') : tr('Needs your approval'));
    case 'Notification': {
      const why = hook.notification_type || hook.message || '';
      if (/elicitation/i.test(why)) return result('waiting', tr('Needs your answer'));
      if (/permission|approval/i.test(why)) return result('waiting', tr('Needs your approval'));
      return result('idle');
    }
    case 'SessionStart': return result(hook.source === 'compact' ? 'working' : 'idle');
    case 'StopFailure': case 'error': return failure(hook.error || hook.message || '');
    case 'Stop': case 'task_complete': return hook.error ? failure(hook.error) : result('done');
    case 'Interrupted': case 'Interrupt': case 'turn_aborted': return result('interrupted');
    default: return result('idle');
  }
}

export function agentState(card, snap, now, screenText, typed = {}, previous) {
  if (!snap?.exists) return result('saved');
  if (snap.dead) return result('exited', snap.exitCode ? `${tr('Exit code')} ` + snap.exitCode : '');
  const quiet = now - snap.activity;
  const lines = (screenText || '').trimEnd().split('\n');
  const tail = lines.slice(-18).join('\n');
  const { event, hook, eventAt } = snap;
  const current = fromEvent(event, hook || {});
  const codex = card.agent === 'codex';
  const grok = card.agent === 'grok';
  const scripted = builtinAgents.includes(card.agent);
  let sample;
  // A finished answer can quote an entire menu. The live selection hint is
  // the final line, never part of the history above a new prompt.
  const menu = MENU.test(lines.at(-1).trim());
  const busy = BUSY.test(tail);
  const startup = !event || ['SessionStart','SessionEnd'].includes(event);
  // The blocking form has different controls from the background queue.
  // Only a footer at the live edge can activate it, never quoted history.
  if (codex && (startup || current.status === 'working') &&
      /(?:tab to add notes\s*\|\s*enter to submit (?:answer|all)\s*\|\s*(?:←\/→ to navigate questions\s*\|\s*)?esc to interrupt|tab or esc to clear notes\s*\|\s*enter to submit (?:answer|all))\s*$/i.test(tail)) {
    const form = lines.findLast(line => /^\s*Question \d+\/\d+ \(\d+ unanswered\)\s*$/.test(line));
    const [, page, total, left] = form?.match(/(\d+)\/(\d+) \((\d+) unanswered/) || [];
    if (+page > 0 && +page <= +total && +left > 0 && +left <= +total) {
      return { ...result('waiting', tr('Needs your answer')), inputMode: 'question', questionIndex: +page, pendingQuestions: +total };
    }
  }
  if (codex && (!event || event === 'SessionStart' || current.status === 'working') &&
      (screenText?.includes(QUEUE_HEADING) || tail.includes('⌃] skip') || (busy && tail.includes(' question')))) {
    const questions = codexFollowUp(lines, tail);
    if (questions) {
      const running = current.status === 'working' || busy || RETRY.test(tail);
      return { ...result(running ? 'working' : 'waiting'), ...questions };
    }
  }
  if (grok) {
    // Grok's alternate screen keeps the previous reply above the new input.
    // Only the live controls can override the outcome of the previous turn.
    const footer = tail.split('\n').slice(-4).join('\n');
    if (startup && /^\s*Sign in with Grok[ \t]+l[ \t]*$/im.test(screenText || ''))
      return { status:'waiting', detail:tr('Sign-in required'), inputMode:'login' };
    if (/Tab:next answer|Shift\+x:dismiss/i.test(footer) && /Enter:submit|Waiting for answers/i.test(tail))
      return { status:'waiting', detail:tr('Needs your answer'), inputMode:'question' };
    // The permission dialog itself advertises Ctrl+C and shows [stop].
    if (/Tab:next option|Enter:(?:confirm|allow|approve)/i.test(footer))
      return { status:'waiting', detail:tr('Needs your approval'), inputMode:'permission' };
    const retry = grokRetry(snap);
    const active = /Ctrl\+c:cancel/i.test(footer) || (/Esc:cancel/i.test(footer) && /\[stop\]/i.test(tail));
    if (!active && current.status === 'working' && typed.interruptedAt > eventAt && /Enter:send|Ctrl\+[x.]:shortcuts/i.test(footer))
      return result('interrupted');
    if (retry) return result('working', tr('Reconnecting · attempt {0}', retry));
    if (active) return result('working');
    if (!event && /Ctrl\+[x.]:shortcuts/i.test(footer)) return result('idle');
  }
  if (current.status === 'error') return current;
  if (codex && /Hooks need review/i.test(tail) &&
      (menu || /(?:^|\n) *›? *(?:\d+\. )?(?:Review hooks|Continue without trusting)[^\n]*$/i.test(tail))) {
    return result('waiting', tr('Check the hook'));
  }
  if (menu && UPDATES.test(tail)) return result('waiting', tr('Version notice'));
  if (!scripted) {
    const prompt = terminalPrompt(card.agent, screenText || '', tail);
    if (prompt && (prompt.status === 'waiting' || !event)) return prompt;
    // Older Qwen versions do not emit StopFailure. Only inspect the latest
    // turn above the idle editor, never an error preceding a retry.
    if (card.agent === 'qwen' && current.status === 'working' && !busy) {
      const editor = lines.findLastIndex(l => /^ *> +Type your message\b/.test(l));
      if (editor > 0) {
        const row = lines.slice(0, editor).findLast(l => /^ *(?:> |✦ |✕ )/.test(l))?.trim();
        if (row?.startsWith('✕ [API Error:')) return failure(row);
      }
    }
    // Copilot can finish a failed or cancelled request without agentStop.
    if (card.agent === 'copilot' && current.status === 'working' && !/ctrl\+c interrupt/i.test(tail)) {
      const line = lines.findLast(l => /^ *(?:❯ +\S|✗ |● )/.test(l))?.trim();
      if (line?.startsWith('✗ Authentication failed with provider')) return failure('authentication_failed');
      if (line === '● Operation cancelled by user') return result('interrupted');
    }
    if (!event) {
      sample = terminalTurn(card, lines, tail, previous, now);
      if (sample?.error) return { ...failure(sample.error), terminalTurn: sample.terminalTurn };
      if (sample?.status) return { detail: '', ...sample };
    }
  }
  if (startup && LOGIN.test(tail)) return result('waiting', tr('Sign-in required'));
  if (startup && TRUST.test(tail)) return result('waiting', tr('Trust this folder'));
  if (startup && (SETUP.test(tail) || (card.agent === 'claude' && /Syntax theme:.*ctrl\+t to disable/i.test(tail)))) return result('waiting', tr('Needs confirmation'));
  if (codex && menu) return result('waiting', tr('Waiting for selection'));
  if (current.status === 'waiting' && /Enter to select · .*Esc to cancel/i.test(tail)) return current;

  // Keypresses aren't acknowledgements. If a live prompt is still visible
  // (or an identical prompt has reappeared), it remains actionable.
  if ((current.status !== 'done' || menu) && APPROVAL.test(tail) && !busy) {
    return result('waiting', tr('Needs confirmation'));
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
    if (scripted && !card.prompted && card.startedAt > 0 && now - card.startedAt < 3000) return result('starting');
    return { ...result(quiet < 3000 && !codex ? 'working' : 'idle'), ...sample };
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
// The desktop and MCP must agree even when the CLI is still working.
export function attentionReason(status, snap) {
  if (snap?.pendingQuestions > 0) return 'pending_questions';
  if (status === 'waiting' || status === 'error' || status === 'blocked') return status;
  return status === 'exited' && snap?.exitCode ? 'nonzero_exit' : null;
}
export const needsAttention = (status, snap) => attentionReason(status, snap) !== null;
export const isRunning = s => s === 'starting' || s === 'working';
export const unstarted = c => !!c.stationRun && !c.sid && !c.startedAt;
export let sessionLabels;
localize(() => {
  sessionLabels = {
    done: tr('Turn complete'),
    waiting: tr('Awaiting input'), error: tr('Failed'), blocked: tr('Failed to start'), working: tr('Working'), starting: tr('Starting'),
    planned: tr('Not started'), saved: tr('Suspended'), idle: tr('Idle'), interrupted: tr('Interrupted'), exited: tr('Exited'),
  };
});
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
