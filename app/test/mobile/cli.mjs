// Claude and Droid fixtures for deterministic session and hook tests. All filesystem
// access stays under the temporary HOME. No command from a request is run.
import { randomUUID } from 'node:crypto';
import { mkdirSync, appendFileSync, readFileSync, readdirSync } from 'node:fs';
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
let draft = '', answer = 'ready', partial, running;
function draw() {
  const row = process.stdout.rows - 2;
  const stream = !partial ? '' : droid ?
    `\r\n\x1b[48;2;215;95;0m \x1b[48;2;38;38;38m  sample prompt\x1b[0m\r\n\r\n\x1b[1m\x1b[38;2;215;95;0m\x1b[49m⛬\x1b[0m  ${partial}\x1b[${row-2};1H ⠸ Streaming...  (Press ESC to stop)` :
    `\r\n❯ sample prompt\r\n\x1b[38;5;231m\x1b[49m⏺\x1b[39m ${partial}\x1b[${row+2};1Hesc to interrupt`;
  const editor = droid && partial && partial !== 'Legacy editor' && !draft
    ? `\x1b[2mEnter to steer · Ctrl+Enter to queue\x1b[0m\x1b[${row};3H` : draft.replaceAll('\n', '\r\n  ');
  process.stdout.write(`\x1b[2J\x1b[H${droid ? 'Droid' : 'Claude'} test · ${answer}${stream}\x1b[${row};1H❯ ${editor}`);
}
process.stdin.setRawMode(true);
process.stdout.write('\x1b[?2004h');
hook('SessionStart');
draw();
process.stdout.on('resize', draw);
process.stdin.setEncoding('utf8');
process.stdin.on('data', text => {
  if (running && text === '\x1b') {
    clearTimeout(running);
    running = partial = null;
    answer = 'INTERRUPTED';
    draw();
    return;
  }
  const input = text.replace(/\x1b\[20[01]~/g, '');
  if (!input.includes('\r')) { draft += input; draw(); return; }
  submit(draft);
});
if (args.includes('--')) submit(args.at(-1));

async function submit(prompt) {
  if (prompt.startsWith('STEER_TEST_')) {
    assert(droid && running, 'a steering message must arrive before interruption');
    clearTimeout(running);
    running = partial = null;
  }
  draft = '';
  record('user', prompt);
  hook('UserPromptSubmit', { prompt });
  if (prompt.startsWith('TURN_TEST_')) {
    partial = prompt.endsWith('_legacy') ? 'Legacy editor' : 'Waiting for the test';
    draw();
    await new Promise(resolve => { running = setTimeout(resolve, 10000); });
    running = partial = null;
  }
  answer = 'LOCAL_REPLY_OK';
  if (prompt.includes('手机附件：')) {
    const dir = prompt.split('手机附件：').at(-1);
    const root = join(dirname(VC_STATUS_DIR), 'uploads');
    assert.equal(dirname(dir.endsWith('.md') ? dirname(dir) : dir), root);
    if (dir.endsWith('.md')) {
      assert.equal(readFileSync(dir, 'utf8'), 'original reply');
      answer += ' FILE_OK';
    } else {
      assert.equal(readdirSync(dir).length, 12);
      for (let i = 0; i < 10; i++) assert.equal(readFileSync(join(dir, (i + 3) + '-item-' + i + '.txt'), 'utf8'), 'row ' + i);
      assert.equal(readFileSync(join(dir, '1-photo.png')).readUInt32BE(), 0x89504e47);
      assert.deepEqual(readFileSync(join(dir, '2-notes.txt')), Buffer.alloc(230000, 71));
      answer += ' ALL_BYTES_OK\n\n[验收报告](.report/example/index.html)\n\n![截图](.report/example/icon.png)';
      if (process.env.VC_FIXTURE_OTHER_REPORT) answer += '\n[跨项目](<' + process.env.VC_FIXTURE_OTHER_REPORT + '>)';
    }
    for (const part of ['正在查看图片', '正在查看图片和说明。', '正在查看图片和说明。已收到文件。']) {
      partial = part;
      draw();
      await new Promise(resolve => setTimeout(resolve, 900));
    }
    partial = null;
  }
  if (!droid && prompt.startsWith('review ')) {
    const raw = hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
    const result = raw ? JSON.parse(raw).hookSpecificOutput.decision.behavior : 'no-decision';
    answer = 'Decision ' + result;
  }
  record('assistant', [{ type: 'thinking', text: 'PRIVATE-FIXTURE' }, { type: 'text', text: answer }]);
  hook('Stop');
  draw();
}
