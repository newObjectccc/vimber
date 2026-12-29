import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentState, asItem, needsAttention, resumeCandidate, singleFlight } from '../src/agent-status.js';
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

test('Grok shows transport retries without obscuring approvals, cancellation or other failures', () => {
  const retry = { networkRetry: 12 };
  assert.deepEqual(read('grok', 'task_started', 'Ctrl+c:cancel', retry),
    { status: 'working', detail: '正在重连 · 第 12 次' });
  assert.equal(read('grok', 'task_started', 'Enter:approve', retry).status, 'waiting');
  assert.equal(read('grok', 'task_started', 'Enter:send', retry, { interruptedAt: now }).status, 'interrupted');
  assert.equal(read('grok', 'task_complete', '', retry).status, 'done');
  assert.equal(read('grok', 'StopFailure', '', { error: 'network_error' }).detail, '连接失败，请检查 Mac 网络或代理');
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
  assert.equal(needsAttention('exited', 0), false);
  assert.equal(needsAttention('exited', 7), true);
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
