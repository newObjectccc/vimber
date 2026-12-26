// Claude and Droid fixtures for deterministic session and hook tests. All filesystem
// access stays under the temporary HOME. No command from a request is run.
import { randomUUID } from 'node:crypto';
import { mkdirSync, appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.311 (Claude Code)'); process.exit(0); }
const cwd = process.cwd(), { HOME, VC_STATUS_DIR } = process.env;
assert.ok(VC_STATUS_DIR.startsWith(HOME + '/') && cwd.startsWith(HOME + '/'));
const value = key => args[args.indexOf(key) + 1];
const hooks = JSON.parse(readFileSync(value('--settings'))).hooks;
const droid = process.env.VC_AGENT === 'droid';
const sid = droid ? randomUUID() : value('--session-id');
const path = join(HOME, droid ? '.factory/sessions/private-fixture' : '.claude/projects/private-fixture', sid + '.jsonl');
mkdirSync(dirname(path), { recursive: true });
if (droid) appendFileSync(path, JSON.stringify({ type: 'session_start', id: sid, cwd }) + '\n');
function record(role, content) {
  appendFileSync(path, JSON.stringify({ type: droid ? 'message' : role, cwd, sessionId: sid, timestamp: new Date().toISOString(),
    message: { role, content } }) + '\n');
}
function hook(name, payload = {}) {
  const input = JSON.stringify({ hook_event_name: name, cwd, session_id: sid, ...payload });
  return execSync(hooks[name][0].hooks[0].command, { input, timeout: 45000 }).toString();
}
let draft = '', answer = 'ready';
function draw() {
  const row = process.stdout.rows - 2;
  process.stdout.write(`\x1b[2J\x1b[H${droid ? 'Droid' : 'Claude'} test · ${answer}\x1b[${row};1H❯ ${draft}`);
}
process.stdin.setRawMode(true);
process.stdout.write('\x1b[?2004h');
hook('SessionStart');
draw();
process.stdout.on('resize', draw);
process.stdin.setEncoding('utf8');
process.stdin.on('data', text => {
  const input = text.replace(/\x1b\[20[01]~/g, '');
  if (!input.includes('\r')) { draft += input; draw(); return; }
  const prompt = draft;
  draft = '';
  record('user', prompt);
  hook('UserPromptSubmit', { prompt });
  answer = 'LOCAL_REPLY_OK';
  if (!droid && prompt.startsWith('review ')) {
    const raw = hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
    const result = raw ? JSON.parse(raw).hookSpecificOutput.decision.behavior : 'no-decision';
    answer = 'Decision ' + result;
  }
  record('assistant', [{ type: 'thinking', text: 'PRIVATE-FIXTURE' }, { type: 'text', text: answer }]);
  hook('Stop');
  draw();
});
