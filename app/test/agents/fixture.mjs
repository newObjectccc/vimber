// An interactive CLI fixture. Use only under run.py's isolated HOME and tmux.
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';

const [agent, ...args] = process.argv.slice(2);
const { HOME: home, VC_SESSION: key } = process.env;
if (agent === 'claude' && args.includes('--version')) {
  console.log('2.1.311 (Claude Code)');
  process.exit(0);
}
if (args.includes('--help')) {
  if (existsSync(join(home, 'delay-help'))) await new Promise(resolve => setTimeout(resolve, 1900));
  console.log('  --no-daemon   Use an isolated instance');
  process.exit(0);
}
assert.ok(key && home && process.env.VC_STATUS_DIR.startsWith(home + '/'));
const cwd = process.cwd();
const arg = flag => args.includes(flag) && args[args.indexOf(flag) + 1];
const resume = arg('--resume') || arg('resume') || arg('--session');
const sid = arg('--session-id') || (arg('--session') ? JSON.parse(readFileSync(resume, 'utf8').split('\n')[0]).id : resume) || randomUUID();
const settings = arg('--settings') && JSON.parse(readFileSync(arg('--settings')));
const pi = {};
const ctx = { sessionManager: { getSessionId: () => sid } };
let fd, path, turn, pending = 0;
const record = (name, body = {}) => appendFileSync(fd, JSON.stringify({
  timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: name, turn_id: turn, ...body },
}) + '\n');
const hook = (name, body = {}) => {
  const command = settings.hooks[name][0].hooks[0].command;
  const stdout = execSync(command, {
    input: JSON.stringify({ session_id: sid, hook_event_name: name, cwd, ...body }), encoding: 'utf8',
  });
  // One object may also carry linked Markdown. Claude shares this script.
  const result = stdout ? JSON.parse(stdout) : {};
  assert.equal(result.suppressOutput, agent === 'droid' ? true : undefined, name);
};
const show = line => console.log('\x1b[2J\x1b[H' + agent + ' · ' + line);

if (agent !== 'helper') {
  const [filename, header] = {
    codex: [`.codex/sessions/2026/12/26/rollout-test-${sid}.jsonl`, { type: 'session_meta', payload: { id: sid, source: 'cli', cwd } }],
    claude: [`.claude/projects/fixture/${sid}.jsonl`, { type: 'user', sessionId: sid, cwd }],
    droid: [`.factory/sessions/fixture/${sid}.jsonl`, { type: 'session_start', id: sid, cwd }],
    pi: [`.pi/agent/sessions/fixture/fixture_${sid}.jsonl`, { type: 'session', id: sid, cwd }],
  }[agent];
  path = join(home, filename);
  if (agent === 'codex') assert.ok(args.includes('--no-daemon'));
  if (agent === 'pi' && resume) assert.equal(resume, path);
  if (resume) assert.equal(readFileSync(path, 'utf8').split('\n')[0], JSON.stringify(header));
  else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(header) + '\n', { flag: 'wx' });
  }
  if (agent !== 'codex' || resume) fd = openSync(path, 'a');
  if (settings) hook('SessionStart', { source: resume ? 'resume' : 'startup' });
  if (agent === 'pi') {
    const extension = await import(pathToFileURL(arg('--extension')));
    extension.default({ on: (name, fn) => { pi[name] = fn; } });
    pi.session_start({}, ctx);
  }
}

appendFileSync(join(home, 'launches.jsonl'), JSON.stringify({ agent, key, sid, pid: process.pid, resume: !!resume }) + '\n');
// A deterministic cold start. The driver releases the CLI only after
// the saved conversation was opened and the terminal was reattached.
if (agent === 'codex' && resume) {
  const gate = join(home, 'hold-first-frame');
  while (existsSync(gate)) await new Promise(resolve => setTimeout(resolve, 50));
}
show(resume ? 'resumed' : 'ready');
for await (const line of createInterface({ input: process.stdin, terminal: false })) {
  const cmd = line.trim();
  if (cmd === 'quit') process.exit(7);
  if (cmd === 'yes' && pending) {
    --pending;
  } else if (cmd !== 'finish') {
    if (!['quiet','approve','failure','ok','abort','twin-a','twin-b'].includes(cmd)) continue;
    if (agent === 'codex' && cmd.startsWith('twin-')) {
      // Both new panes must be waiting before either opens a rollout. No
      // directory/mtime based assignment can disambiguate this reliably.
      writeFileSync(join(home, cmd), sid);
      const other = join(home, cmd === 'twin-a' ? 'twin-b' : 'twin-a');
      const deadline = Date.now() + 15000;
      while (!existsSync(other) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      assert.ok(existsSync(other), 'the second Codex was never launched');
    }
    turn = randomUUID();
    if (agent === 'codex') {
      fd ??= openSync(path, 'a');  // A new Codex only holds a rollout after its first message.
      record('task_started'); record('user_message', { message:cmd });
      if (cmd === 'ok') appendFileSync(fd, JSON.stringify({
        type:'response_item', payload:{ type:'message', role:'user', content:[{ type:'input_text', text:cmd }] },
      }) + '\n');
    }
    if (settings) hook('UserPromptSubmit', { prompt: cmd, extra:{ agent_id:'nested' } });
    if (settings && cmd === 'quiet') {
      hook('Stop', { agent_id:'subagent' });
      hook('Notification', { calling_session_id:sid, notification_type:'permission_prompt' });
    }
    if (agent === 'pi') { pi.input({ text: cmd }, ctx); pi.agent_start({}, ctx); }
    if (cmd === 'approve') pending = 2;
  }
  if (cmd === 'quiet') { show('working silently'); continue; }
  if (pending) {
    if (settings) hook('Notification', { notification_type:'permission_prompt' });
    if (agent === 'pi') pi.ui_prompt_start({}, ctx);
    show('Approval ' + (3 - pending) + '\nWould you like to run the following command?\n1. Yes\nenter select · esc back');
    continue;
  }
  const fail = cmd === 'failure', abort = cmd === 'abort' || cmd === 'twin-b';
  show(fail ? '\nAPI Error: 401' : abort ? 'aborted' : 'reply complete');
  if (agent === 'codex') record(abort ? 'turn_aborted' : 'task_complete',
    fail ? { error:{ codex_error_info:{ http_connection_failed:{ http_status_code:401 } } } } : {});
  if (settings) {
    if (fail && agent === 'claude') hook('StopFailure', { error: 'authentication_failed' });
    else hook('Stop');
    hook('Notification', { notification_type: 'idle_prompt' });
  }
  if (agent === 'pi') {
    pi.ui_prompt_end({}, ctx);
    pi.turn_end({ outcome: fail ? 'error' : 'completed', message: fail ? { stopReason: 'error', errorMessage: '401' } : {} }, ctx);
    pi.agent_settled({ aborted: abort }, ctx);
  }
}
