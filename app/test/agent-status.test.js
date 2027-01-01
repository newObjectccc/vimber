import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentState, asItem, needsAttention, resumeCandidate, singleFlight } from '../src/agent-status.js';
import { plain } from '../src/ansi.js';
import { hasUnread, markRead, observeTurn } from '../src/replies.js';
import piStatus from '../src-tauri/hooks/pi-status.mjs';

const now = 2_000_000;
function read(agent, event, screen = '', hook = {}, typed = {}, eventAt = now - 120_000) {
  return agentState({ agent }, { exists: true, activity: now - 60_000, eventAt, event, hook }, now, screen, typed);
}

test('first-run prompts in installed CLIs need attention before any hook has fired', () => {
  for (const [agent, screen] of [
    ['pi', 'Trust this project folder?\n→ Trust\nTrust parent folder\n↑↓ navigate  enter select  escape/ctrl+c cancel'],
    ['claude', 'Syntax theme: Monokai Extended (ctrl+t to disable)'],
    ['claude', 'Security notes:\nPress Enter to continue…'],
    ['claude', '❯ No, exit\nYes, I trust this folder\nEnter to confirm · Esc to cancel'],
    ['droid', 'Trust this folder?\nEnter to confirm'],
  ]) assert.equal(read(agent, null, screen).status, 'waiting');
  assert.deepEqual(read('droid', null, 'Please login with your Factory account to continue.\n> Login\nExit'),
    { status: 'waiting', detail: '等待登录' });
  assert.equal(read('pi', 'SessionStart', 'This project is not trusted. Use /trust to save a trust decision.').status, 'idle');
});

const queue = '• Queued follow-up inputs\n  ? 1 question\n    ⇧← to answer';
const running = '• Working (3m 16s • esc to interrupt)\n';

test('Codex follow-up questions coexist with running and reconnecting, even before a hook', () => {
  const retry = '• Reconnecting... 4/5 (1h 05m 34s • esc to interrupt)\n  └ Request timed out\n';
  const prompt = '\n───────────\n› Ask Codex to do anything\n───────────\n  ← for agents | ? for shortcuts';
  for (const event of ['task_started', null]) {
    const one = read('codex', event, retry + queue + prompt, {}, { answeredAt: now });
    assert.deepEqual(one, { status: 'working', detail: '', pendingQuestions: 1 });
    assert.ok(needsAttention(one.status, one));
    const two = plain(queue.replace('1 question', '\x1b[34m2 questions\x1b[0m'));
    assert.equal(read('codex', event, running + two + prompt).pendingQuestions, 2);
    assert.equal(read('codex', event, running + two.replace('2 questions', '2 questions · 17s') + prompt).pendingQuestions, 2);
  }
  const noActivity = read('codex', null, queue + prompt);
  assert.equal(noActivity.status, 'waiting');
  assert.equal(noActivity.pendingQuestions, 1);
});

test('Codex blocking forms require a live footer and a valid question position', () => {
  const screen = '  Question 1/2 (2 unanswered)\n  Choose?\n  › 1. One\n  2. Two\n' +
    '  tab to add notes | enter to submit answer | ←/→ to navigate questions | esc to interrupt';
  const form = text => read('codex', 'task_started', text);
  const first = form(screen);
  assert.equal(first.status, 'waiting');
  assert.equal(first.inputMode, 'question');
  assert.equal(first.pendingQuestions, 2);
  assert.equal(form(screen.replace('1/2', '3/2')).pendingQuestions, undefined);
  assert.equal(form(screen + '\n› Ask Codex to do anything').pendingQuestions, undefined);
  assert.equal(read('codex', 'task_complete', screen).pendingQuestions, undefined);
  assert.equal(form('Question 2/2 (1 unanswered)\n› Add notes\ntab or esc to clear notes | enter to submit all').questionIndex, 2);
});

test('Codex keeps attention inside the answer editor until the live controls disappear', () => {
  const screen = '• Queued follow-up inputs\n\n';
  const footer = '\n\n  enter submit   ⌃] skip   ⇧→ main prompt';
  const open = screen + '  1 of 2\n  Which build?\n  › 1. Debug\n    2. Release' + footer + '\n  ⇧← next question';
  const current = text => read('codex', 'task_started', running + text);
  assert.deepEqual(current(open), { status: 'working', detail: '', inputMode: 'question', pendingQuestions: 2, questionIndex: 1 });
  const last = screen + '  2 of 2\n  Name?\n\n  Atlas' + footer.replace('main prompt', 'prev question');
  assert.equal(current(last).questionIndex, 2);
  assert.equal(current(last.replace('2 of 2', '2 of 3') + '   ⇧← next question').pendingQuestions, 3);
  assert.equal(current(screen + '  Name?\n\n  Type your answer' + footer).pendingQuestions, 1);
  assert.deepEqual(current(queue), { status: 'working', detail: '', pendingQuestions: 1 });
  assert.deepEqual(current('↪ Re: Name?\n  Atlas\n› Ask Codex to do anything'), { status: 'working', detail: '' });
});

test('short Codex panes keep the question position separate from the visible option number', () => {
  const current = screen => read('codex', 'task_started', screen);
  const footer = '\n  enter submit   ⌃] skip   option 1/3\n  ⇧→ prev question   ⇧← next question';
  const compact = '2 of 4\n  Which UI?\n  › 1. Canvas' + footer;
  assert.deepEqual(current(compact), { status: 'working', detail: '', inputMode: 'question', questionIndex: 2, pendingQuestions: 4 });
  const one = running + '\n  Which build?\n  › 1. Debug\n\n  enter submit   ⌃] skip   ⇧→ main prompt';
  assert.equal(current(one).pendingQuestions, 1);
  for (const answer of ['Type your answer', 'Atlas']) {
    const short = 'Project name?\n  ' + answer + '\n  enter submit   ⌃] skip   ⇧→ main prompt';
    assert.equal(current(short).inputMode, 'question');
  }
  const text = '3 of 3\n  What name?\n  Atlas\n\n  enter submit   ⌃] skip   ⇧→ prev question';
  assert.equal(current(text).questionIndex, 3);
  assert.equal(current(compact + '\n› New message').pendingQuestions, undefined);
  assert.equal(current('Which build?' + footer).pendingQuestions, undefined);
  assert.equal(current('Example\n  enter submit   ⌃] skip   ⇧→ main prompt').pendingQuestions, undefined);
  const single = '• Queued follow-up inputs\n  How many tests passed?\n  8 of 12\n  enter submit   ⌃] skip   ⇧→ main prompt';
  assert.equal(current(single).pendingQuestions, 1);
  assert.equal(read('codex', 'task_complete', compact).pendingQuestions, undefined);
  assert.equal(read('claude', 'task_started', compact).pendingQuestions, undefined);
});

test('compact Codex queue count is only actionable between live activity and the prompt', () => {
  const prompt = '\n─────────\n› Ask Codex to do anything\n─────────';
  const count = '\n  ? 3 questions';
  const current = screen => read('codex', 'task_started', screen);
  assert.equal(current(running + count + prompt).pendingQuestions, 3);
  assert.equal(current(running + count).pendingQuestions, undefined);
  assert.equal(current(count + prompt).pendingQuestions, undefined);
  assert.equal(current(running + count + prompt + '\n• Working (esc to interrupt)').pendingQuestions, undefined);
});

test('Codex follow-up detection ignores other agents, ordinary queued text, old turns and dead panes', () => {
  for (const screen of [
    'Please ask 1 question\n⇧← to answer', '• Queued follow-up inputs\n  › review my changes',
    queue.replace('1 question', '0 questions'), queue.replace('⇧← to answer', 'waiting'),
    '› ' + queue, queue + '\n• Working (esc to interrupt)', 'Example:\n' + queue + '\nEnd example',
    queue + '\n─────────\n› Run another task\n• Working (esc to interrupt)\n› Ask Codex to do anything',
    '• Queued follow-up inputs\n  Which build?\n  enter submit   ⌃] skip   ⇧→ main prompt\n› Next turn',
  ]) assert.equal(read('codex', 'task_started', screen).pendingQuestions, undefined, screen);
  for (const event of ['task_complete', 'turn_aborted', 'error', 'StopFailure', 'Stop', 'SessionEnd'])
    assert.equal(read('codex', event, running + queue).pendingQuestions, undefined, event);
  for (const agent of ['claude', 'grok', 'droid', 'pi', 'custom'])
    assert.equal(read(agent, 'task_started', running + queue).pendingQuestions, undefined, agent);
  for (const snap of [{exists: false}, {exists: true, dead: true}])
    assert.equal(agentState({agent: 'codex'}, snap, now, running + queue).pendingQuestions, undefined);
});

test('Grok shows transport retries without obscuring approvals, cancellation or other failures', () => {
  const retry = { networkRetry: 12 };
  assert.deepEqual(read('grok', 'task_started', 'Ctrl+c:cancel', retry),
    { status: 'working', detail: '正在重连 · 第 12 次' });
  assert.equal(read('grok', 'task_started', 'Enter:approve', retry).status, 'waiting');
  assert.equal(read('grok', 'task_started', 'Enter:send', retry, { interruptedAt: now }).status, 'interrupted');
  assert.equal(read('grok', 'task_complete', '', retry).status, 'done');
  assert.equal(read('grok', 'StopFailure', '', { error: 'network_error' }).detail, '连接失败，请检查网络或代理');
  assert.equal(read('grok', 'StopFailure', '', { error: 'authentication_failed' }).detail, '请检查登录或密钥');
  assert.equal(read('grok', 'StopFailure', '', { error: 'rate_limit' }).detail, '已限流');
  assert.equal(read('codex', 'task_started', '', retry).detail, '');
});

test('Grok recognizes both shortcut bars, a live turn, login and cancellation', () => {
  assert.deepEqual(read('grok', null, '  Sign in with Grok              l\n' + '\n'.repeat(36) + 'Grok Build'),
    { status:'waiting', detail:'等待登录', inputMode:'login' });
  assert.equal(read('grok', 'task_complete', 'Sign in with Grok  l').status, 'done');
  assert.equal(read('grok', 'task_started', 'Enter:approve').status, 'waiting');
  assert.equal(read('grok', 'task_started', 'Running [stop]\n2/4:select │ Tab:next option │ Ctrl+c:cancel').inputMode, 'permission');
  assert.equal(read('grok', 'task_started', 'Waiting for answers… [stop]\nTab:next answer │ Shift+x:dismiss').inputMode, 'question');
  const cancel = { interruptedAt:now - 100 };
  for (const key of ['x', '.']) {
    const footer = 'Shift+Tab:mode  │  Ctrl+' + key + ':shortcuts';
    assert.equal(read('grok', null, footer).status, 'idle');
    assert.equal(read('grok', 'task_complete', 'API Error: 401\n' + footer).status, 'done');
    assert.equal(read('grok', 'task_started', 'Ctrl+c:cancel  │  ' + footer, {}, cancel).status, 'working');
    assert.equal(read('grok', 'task_started', footer, {}, cancel).status, 'interrupted');
    assert.equal(read('grok', 'task_started', footer, {}, cancel, now).status, 'working');
  }
});

test('terminal startup screens distinguish sign-in and animated idle from actual work', () => {
  const screen = 'Xiaomi\n输入消息…(输入/唤起命令)\nBuild · MiMo Auto\n' + '✦\n'.repeat(30);
  const active = { exists:true, activity:now };
  assert.equal(agentState({agent:'mimo'}, active, now, screen).status, 'idle');
  assert.equal(agentState({agent:'mimo'}, active, now, screen + 'Esc to stop').status, 'working');
  assert.equal(agentState({agent:'mine'}, active, now, screen).status, 'working');
  for (const [agent, text] of [
    ['devin', 'How would you like to log in?\n1 Log in with browser'],
    ['cursor-agent', 'Cursor Agent\nPress any key to log in...'],
  ]) assert.deepEqual(read(agent, null, text), { status:'waiting', detail:'等待登录' });
  assert.equal(read('devin', null, 'I will show you how to log in.').status, 'idle');
  assert.equal(read('crush', null, 'Choose a Model\n↑/↓ choose · enter accept').detail, '选择模型');
});

test('quoted buttons and example menus cannot replace a completed turn or an error', () => {
  const review = "Hooks need review\n  1 hook is new or changed.\n› 1. Review hooks\n  2. Trust all and continue\n  3. Continue without trusting (hooks won't run)\n\n  enter confirm · esc skip";
  for (const [agent, event] of [
    ['codex', 'task_complete'], ['claude', 'Stop'], ['pi', 'Stop'], ['grok', 'task_complete'], ['droid', 'Stop'],
  ]) {
    for (const text of ['Update now', '推荐把按钮命名为「立即更新」。', 'Hooks need review', review,
      'The example text is Do you want to proceed?', '› 1. Update now\n  2. Skip\n  enter continue · esc skip']) {
      const transcript = text + '\n────────────\n› Ask Codex\n────────────\n  ? for shortcuts';
      assert.equal(read(agent, event, transcript).status, 'done', agent + ' ' + text);
      assert.equal(read(agent, 'StopFailure', transcript).status, 'error');
    }
    assert.equal(read(agent, event, 'Update now').status, 'done');
    assert.equal(read(agent, event, 'Hooks need review').status, 'done');
  }
  for (const event of [null, 'task_complete']) {
    assert.equal(read('codex', event, review).detail, '请核对 Hook');
    assert.equal(read('codex', event, 'Hooks need review\n1 hook is new or changed.\n› 1. Review hooks').detail, '请核对 Hook');
    assert.equal(read('codex', event, '› 1. Update now\n  2. Skip\n  enter continue · esc skip').detail, '版本提示');
    assert.equal(read('codex', event, '› 1. 立即更新\n  2. 跳过\n  按回车确认 · Esc 跳过').detail, '版本提示');
  }
});

test('provider, trust, path permission and repository questions stay visible until the user responds', () => {
  for (const [agent, panel, detail] of [
    ['kimi', 'Trust this project?\n↑↓ navigate · Enter select · Esc exit\n❯ Trust and continue\n  Exit', '目录信任'],
    ['qwen', '│ Connect a Provider   │\n│ > Qwen Account with Subscription │\n│   Custom Provider   │', '选择服务商'],
    ['qwen', '│ 连接服务商   │\n│ > Qwen 会员账号 │\n│   千问AI平台   │', '选择服务商'],
    ['aider', "No git repo found, create one to track aider's changes (recommended)? (Y)es/(N)o [Yes]:", '等你确认'],
    ['copilot', '│ Allow path access │\n│ Do you want to allow this? │\n│   1. Yes │\n│ ❯ 3. No (Esc) │\n│ ↑/↓ to navigate · enter to select · esc to cancel │\n╰────╯', '等你批准'],
    ['zcode', '╭─model setup required────╮\n│ No available models. Configure a provider or sign in with /login. │\n│ Use /model to view models, or /login to connect a Coding Plan account. │\n╰────╯\n│ Type a prompt', '选择模型'],
  ]) {
    for (const activity of [now, now - 60_000]) {
      const actual = agentState({ agent }, { exists: true, activity }, now, panel, { answeredAt: now });
      assert.deepEqual(actual, { status: 'waiting', detail }, agent);
    }
    assert.notEqual(read(agent, null, 'Example: ' + panel.split('\n')[0]).detail, detail, agent);
    assert.equal(read(agent, null, 'Ready for input').status, 'idle');
  }
});

test('older Qwen failures are only actionable until a new prompt appears', () => {
  const failed = '> test\n✕ [API Error: 401 invalid api key] (Press Ctrl+Y to retry)\n';
  const editor = '────\n>   Type your message or @path/to/file\n────\n? for shortcuts';
  assert.equal(read('qwen', 'Working', failed + editor).status, 'error');
  assert.equal(read('qwen', 'Working', failed + '> retry\n' + editor).status, 'working');
  assert.equal(read('qwen', 'Stop', failed + '> retry\n✦ OK\n' + editor).status, 'done');
});

test('a live terminal approval needs an answer, even if the previous event was Working', () => {
  const popup = '│ Allow path access │\n│ Do you want to allow this? │\n│ ❯ 3. No (Esc) │\n│ ↑/↓ to navigate · enter to select · esc to cancel │\n╰────╯';
  const answered = { answeredAt: now - 1000 };
  assert.equal(read('copilot', 'Working', popup, {}, answered).status, 'waiting');
  assert.equal(read('copilot', 'Working', '● Operation cancelled by user\n❯\n/ commands').status, 'interrupted');
  assert.equal(read('copilot', 'Working', '✗ Authentication failed with provider at localhost\n❯').status, 'error');
  assert.equal(read('copilot', 'Working', '✗ Authentication failed with provider at localhost\n❯ follow up\n❯').status, 'working');
  assert.equal(read('copilot', 'Stop', popup + '\n● The above is an example\n❯').status, 'done');
  for (const agent of ['opencode', 'mimo']) {
    const permission = '┃  △ Permission required\n┃   Allow once   Allow always   Reject    ctrl+f fullscreen  ⇆ select  enter confirm\n┃';
    const question = '┃  3. Type your own answer\n┃  ↑↓ select  enter submit  esc dismiss\n┃';
    assert.equal(read(agent, null, permission, {}, answered).detail, '等你批准');
    assert.equal(read(agent, null, question, {}, answered).detail, '等你回答');
    assert.equal(read(agent, null, '┃  △ Permission required').status, 'idle');
    assert.equal(read(agent, null, '▣  Build · Fixture\ntab agents  ctrl+p commands').status, 'idle');
  }
});

const kimiEditor = '\n╭──────────────╮\n│ >            │\n╰──────────────╯\ncontext: 20%';
const geminiEditor = '\n  ? for shortcuts\n  ────\n  Shift+Tab to accept edits\n  ▄▄▄▄▄▄\n  >   Type your message or @path/to/file\n  ▀▀▀▀▀▀';
const zcodeEditor = '\n╭─ Build ────╮\n│ Type a prompt │\n╰────────────╯';
const crushEditor = '\n  > Ready!\n  :::\n  :::\n  tab focus chat • ctrl+p commands • ctrl+l models • ctrl+c quit';
const aiderEditor = '\n───────────────\n>';
const openCodeEditor = '\n ┃  Build · Fixture Fixture\n tab agents  ctrl+p commands   • OpenCode 1.17.12';
const mimoEditor = '\n ┃  Build · Fixture\n tab 切换模式  ctrl+p 设置   • MiMoCode 0.1.0';
for (const [agent, ready, busy, reply, cancelled, rejected] of [
  ['opencode', 'Ask anything' + openCodeEditor, '▣  Build · Fixture\n■■■⬝⬝  esc interrupt   tab agents  ctrl+p commands',
    '▣  Build · Fixture · 5.3s' + openCodeEditor, '▣  Build · Fixture · interrupted' + openCodeEditor,
    '┃  invalid api key\n▣  Build · Fixture' + openCodeEditor],
  ['mimo', 'Ready' + mimoEditor, '▣  Build · Fixture\n·🛸  esc interrupt    tab 切换模式  ctrl+p 设置',
    '▣  Build · Fixture · 4.1s    █' + mimoEditor, '▣  Build · Fixture · interrupted    █' + mimoEditor,
    '✗ invalid api key\n▣  Build · Fixture' + mimoEditor],
  ['aider', 'Repo-map: disabled' + aiderEditor, '> hi\n   █░   Waiting for local/model',
    '> hi\nOK\nTokens: 684 sent, 4 received. Cost: $0.00011 message, $0.00011 session.' + aiderEditor,
    '> hi\n^C again to exit' + aiderEditor, '> hi\nlitellm.AuthenticationError: invalid api key' + aiderEditor],
  ['crush', '◇ Fixture model\nctrl+p commands • ctrl+l models', '> Working!\n esc cancel • tab focus chat • ctrl+p commands',
    ' │ hi\n  OK\n  ◇ Fixture model 4s ──────────' + crushEditor,
    ' │ hi\n   Canceled' + crushEditor, ' │ hi\n   ERROR  API Error\n   invalid api key' + crushEditor],
  ['kimi', 'No session yet' + kimiEditor, '❯ hi\n🌕 · Tip: ! to run a shell command' + kimiEditor,
    '❯ hi\n● OK\nWorked for 5s · done 9:09 AM' + kimiEditor, '❯ hi\nInterrupted by user' + kimiEditor,
    'Error: [provider.auth_error] invalid api key' + kimiEditor],
  ['gemini', 'Tips for getting started:' + geminiEditor, '  > hi\n  ⠙ Thinking (esc to cancel, 2s)  ? for shortcuts\n  >   Type your message',
    '  > hi\n  ✦ OK' + geminiEditor, '  > hi\n  ℹ Request cancelled.' + geminiEditor,
    '  ✕ [API Error: {"message":"invalid api key"}]' + geminiEditor],
  ['zcode', 'Status\nReady.\nLast  idle' + zcodeEditor, '│ Type to queue input │\n⠦ esc to interrupt',
    'Status\nReady.\nLast  turn turn_36eefc41-6236-42c...' + zcodeEditor,
    'Operation cancelled.\nLast    turn complete' + zcodeEditor, 'Turn failed.\nLast    turn error\nError: invalid api key' + zcodeEditor],
]) {
  test(agent + ' recognizes only a new finished reply, including after a failed or interrupted turn', () => {
    const card = { agent, lastStatus: 'idle', startedAt: now - 1000 };
    let previous, clock = now;
    const poll = screen => {
      clock += 1000;
      const snap = { exists: true, activity: clock - 30000 };
      const state = agentState(card, snap, clock, screen, card, previous);
      observeTurn(card, state.status, state.estimatedAt, clock);
      previous = state;
      return state.status;
    };
    assert.equal(poll(ready), 'idle');
    assert.equal(poll(busy), 'working');
    assert.equal(poll(cancelled), 'interrupted');
    assert.equal(poll(rejected), 'error');
    assert.equal(card.completedAt, undefined);
    assert.equal(poll(busy), 'working');
    assert.equal(poll(reply), 'done');
    assert.equal(card.completedAt, clock);
    assert.equal(hasUnread(card), true);
    const first = card.completedAt;
    markRead(card, clock);
    for (const screen of [reply, '', 'A draft', reply, busy, cancelled, reply]) poll(screen);
    assert.equal(card.completedAt, first);
    assert.equal(hasUnread(card), false);
    previous = undefined;
    assert.equal(poll(reply), 'done');
    assert.equal(hasUnread(card), false);
    assert.equal(poll(busy), 'working');
    assert.equal(poll(reply), 'done');
    assert.ok(card.completedAt > first);
    assert.equal(hasUnread(card), true);
  });

  test(agent + ' ignores startup history and bare transcript text without the editor', () => {
    const card = { agent, lastStatus: 'idle' };
    const snap = { exists: true, activity: now - 30000 };
    const blank = agentState(card, snap, now, '', card);
    const restored = agentState(card, snap, now, reply, card, blank);
    assert.equal(restored.status, 'idle');
    const partial = reply.split(/╭─|\? for shortcuts|─{4,}|> Ready!|ctrl\+p/)[0];
    assert.notEqual(agentState(card, snap, now, partial, card, restored).status, 'done');
    const start = agentState(card, snap, now, ready, card);
    assert.equal(agentState(card, snap, now, reply, card, start).status, 'done');
  });
}

test('long Gemini replies can scroll the first ✦ above the pane, while startup tips never count', () => {
  const snap = { exists: true, activity: now - 60000 };
  const card = { agent: 'gemini' };
  const running = agentState(card, snap, now, '⠇ Thinking (esc to cancel, 2s)   ? for shortcuts', card);
  const body = '   - Progress\n'.repeat(28) + '  The question was Do you want to proceed?\n\n  Complete';
  const done = agentState(card, snap, now, body + geminiEditor, card, running);
  assert.equal(done.status, 'done');
  assert.equal(done.estimatedAt, now);
  card.completedAt = now;
  // Resizing reveals the start of the same answer.
  const expanded = agentState(card, snap, now + 5000, '✦ Response\n' + body + geminiEditor, card, done);
  assert.equal(expanded.estimatedAt, now);
  assert.equal(agentState(card, snap, now, 'Tips for getting started:\n' + body + geminiEditor, card, running).status, 'idle');
  assert.notEqual(agentState(card, snap, now, body, card, running).status, 'done');
});

test('Crush can still show the reply footer while a tall sidebar covers its shortcut strip', () => {
  const snap = { exists: true, activity: now - 60000 };
  const card = { agent: 'crush' };
  const running = agentState(card, snap, now, 'esc cancel • tab focus chat • ctrl+p commands', card);
  const body = '  Response                 Charm™ v0.15.2\n  Do you want to proceed?\n  ◇ Fixture 3s ────────────────  Some title\n';
  const sidebar = '                                  continuation\n'.repeat(5);
  assert.equal(agentState(card, snap, now, body + sidebar, card, running).status, 'done');
  assert.notEqual(agentState(card, snap, now, body + '  │ Next prompt\n' + sidebar, card, running).status, 'done');
  assert.notEqual(agentState(card, snap, now, body.replace('Charm™', 'Example') + sidebar, card, running).status, 'done');
});

test('the first Escape in a two-step cancellation leaves the current turn working', () => {
  const history = 'Do you want to proceed?\n';
  for (const [agent, footer] of [
    ['crush', 'esc press again to cancel • tab focus chat • ctrl+p commands'],
    ['opencode', 'esc again to interrupt   tab agents  ctrl+p commands'],
    ['mimo', 'esc again to interrupt   tab 切换模式  ctrl+p 设置'],
  ]) {
    assert.equal(read(agent, null, history + footer, {}, { interruptedAt: now - 500 }).status, 'working', agent);
  }
});

test('a keypress does not suppress a second approval or one still visible', () => {
  const answered = { answeredAt: now - 500 };
  for (const text of ['Would you like to run this command?', '是否允许执行命令？', '1. Yes\nenter select · esc back']) {
    assert.equal(read('codex', 'task_started', text, {}, answered, 0).status, 'waiting');
    assert.equal(read('codex', 'task_started', text, {}, answered).status, 'waiting');
  }
  assert.equal(read('codex', 'task_started', '• Working (esc to interrupt)', {}, answered).status, 'working');
  assert.equal(read('claude', 'PermissionRequest', '', {}, answered, now - 100).status, 'waiting');
  assert.equal(read('claude', 'PermissionRequest', 'Do you want to proceed?', {}, answered).status, 'waiting');
  assert.deepEqual(read('claude', 'PermissionRequest', 'Enter to select · ↑/↓ to navigate · Esc to cancel',
    { tool_name:'AskUserQuestion' }, answered), { status:'waiting', detail:'等你回答' });
  assert.equal(read('pi', 'UiPrompt', '', {}, answered).status, 'waiting');
  assert.equal(read('droid', 'Notification', '', { notification_type: 'elicitation_dialog' }).status, 'waiting');
});

test('silent turns have no arbitrary timeout and a notification is not a success', () => {
  for (const [agent, event] of [['grok','task_started'], ['codex','task_started'], ['claude','UserPromptSubmit'], ['droid','PostToolUse'], ['pi','Working']]) {
    assert.equal(read(agent, event).status, 'working');
  }
  assert.equal(read('claude', 'SessionStart', '', { source: 'compact' }).status, 'working');
  assert.equal(read('droid', 'Notification', '', { notification_type: 'idle_prompt' }).status, 'idle');
  assert.equal(read('codex', 'turn_aborted', 'esc to interrupt').status, 'interrupted');
});

test('classify failure independently of the screen and prior turns', () => {
  for (const agent of ['claude','pi','droid','codex','grok']) {
    assert.deepEqual(read(agent, 'StopFailure', 'OK', { error: 'authentication_failed' }),
      { status: 'error', detail: '请检查登录或密钥' });
    assert.equal(read(agent, 'StopFailure', '', { error: 'rate_limit' }).detail, '已限流');
    assert.equal(read(agent, 'StopFailure', '', { error: 'unknown backend details' }).detail, '本轮请求失败');
  }
  assert.equal(read('codex', 'task_complete', '', { error: 'request_failed' }).status, 'error');
  assert.equal(read('droid', 'Stop', 'API Error: 401').status, 'error');
  assert.equal(read('droid', 'UserPromptSubmit', 'API Error: 401\n> retry').status, 'working');
  assert.equal(read('pi', 'Stop', 'API Error: 401', { outcome: 'completed' }).status, 'done');
  assert.equal(read('codex', 'task_complete', 'Would you like to run a test?').status, 'done');
  assert.equal(read('claude', 'UserPromptSubmit', 'API Error: 401\nRetrying in 3s').status, 'working');
  assert.equal(read('claude', 'SessionStart', 'Not logged in').status, 'error');
  assert.equal(read('custom', null, 'Error: 401').status, 'idle');
  assert.equal(agentState({}, { exists: true, dead: true, exitCode: 7, event: 'Stop' }, now, '').detail, '退出码 7');
});

test('older Claude uses Stop for errors: only match the most recent turn', () => {
  const screen = '> First\n  ⎿ \u00a0API Error: 401 failure · Please run /login\n>\n';
  assert.deepEqual(read('claude', 'Stop', screen), { status:'error', detail:'请检查登录或密钥' });
  const next = screen + '  > Retry\n⏺ OK';
  assert.equal(read('claude', 'Stop', next).status, 'done');
  assert.deepEqual(read('claude', 'Stop', next + '\n> Next\n  ⎿  API Error: 429'),
    { status:'error', detail:'已限流' });
});

test('attention and bulk resume select different sets of cards', () => {
  const all = ['waiting', 'error', 'blocked', 'working', 'done', 'interrupted', 'saved', 'exited', 'idle', 'starting'];
  assert.deepEqual(all.filter(s => needsAttention(s)), ['waiting', 'error', 'blocked']);
  assert.equal(needsAttention('exited', { exitCode: 0 }), false);
  assert.equal(needsAttention('exited', { exitCode: 7 }), true);
  assert.deepEqual(all.filter(resumeCandidate), ['blocked', 'saved', 'exited']);
});

test('legacy cards with evidence of a prior conversation are never new', () => {
  const card = { id:'one', ws:'/project', agent:'droid', sid:null };
  assert.deepEqual(asItem(card), { id:'one', cwd:'/project', agent:'droid', startedAt:0, sid:null });
  assert.equal(asItem({ ...card, cwd:'/worktrees/job' }).cwd, '/worktrees/job');
  for (const old of [{ archivedAt:500 }, { prompted:true }, { lastStatus:'idle' }, { preview:['a'] }, { startedAt:999 }]) {
    assert.ok(asItem({ ...card, ...old }).startedAt > 0);
  }
});

test('enter and bulk resume await one launch per card; a failed launch can be retried', async () => {
  const pending = new Map();
  let calls = 0;
  const start = id => singleFlight(pending, id, async () => ++calls);
  const [a,b,c] = await Promise.all([start('a'), start('a'), start('b')]);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(calls, 2);
  await assert.rejects(singleFlight(pending, 'a', () => { throw new Error('missing'); }), /missing/);
  assert.equal(await start('a'), 3);
  assert.equal(pending.size, 0);
});

test('Pi extension keeps the first prompt, waits for final settlement and handles retries', t => {
  const folder = mkdtempSync(join(tmpdir(), 'vc-pi-'));
  const original = { VC_STATUS_DIR: process.env.VC_STATUS_DIR, VC_SESSION: process.env.VC_SESSION };
  t.after(() => {
    for (const [key,value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(folder, { recursive: true, force: true });
  });
  Object.assign(process.env, { VC_STATUS_DIR: folder, VC_SESSION:'pi' });
  const handlers = {};
  piStatus({ on: (type, callback) => { handlers[type] = callback; } });
  const emit = (name, event = {}) => handlers[name](event, { sessionManager:{ getSessionId:() => 'fixture' } });
  const frame = (suffix = '') => readFileSync(join(folder, 'pi' + suffix), 'utf8').split('\n');
  emit('session_start');
  emit('input', { text:'first' });
  emit('agent_start');
  const delta = { message: { role: 'assistant',
    content: [{ type: 'thinking', text: 'private' }, { type: 'toolCall', text: 'private' },
      { type: 'text', text: 'hidden', hidden: true }, { type: 'text', text: '答案' }] },
    assistantMessageEvent: { type: 'text_delta' } };
  emit('message_update', delta);
  assert.equal(existsSync(join(folder, 'pi.frame')), false);
  emit('message_end', delta);
  writeFileSync(join(folder, 'pi.watch'), '');
  emit('message_update', { ...delta, assistantMessageEvent: { type: 'thinking_delta' } });
  assert.equal(existsSync(join(folder, 'pi.frame')), false);
  emit('message_update', delta);
  assert.deepEqual(JSON.parse(frame('.frame')[0]), { sid: 'fixture', text: '答案' });
  emit('message_end', delta);
  assert.equal(existsSync(join(folder, 'pi.frame')), false);
  assert.equal(existsSync(join(folder, 'pi.watch')), false);
  emit('ui_prompt_start');
  assert.equal(frame()[0], 'UiPrompt');
  emit('ui_prompt_end');
  assert.equal(frame()[0], 'Working');
  emit('turn_end', { outcome:'error', message:{ errorMessage:'429 transient' } });
  assert.equal(frame()[0], 'Working');
  emit('turn_end', { outcome:'completed' });
  emit('agent_settled');
  assert.equal(frame()[0], 'Stop');
  emit('input', { text:'again' });
  assert.equal(JSON.parse(frame('.prompt')[1]).prompt, 'first');
  emit('agent_start');
  emit('turn_end', { message:{ stopReason:'error', errorMessage:'401 invalid api key (private message)' } });
  emit('agent_settled');
  assert.equal(frame()[0], 'StopFailure');
  assert.deepEqual(JSON.parse(frame()[1]), { session_id:'fixture', error:'authentication_failed' });
  emit('agent_start');
  emit('agent_settled', { aborted: true });
  assert.equal(frame()[0], 'Interrupted');
});
