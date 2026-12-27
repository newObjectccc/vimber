import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../src-tauri/hooks/vc-hook.sh', import.meta.url));

test('Droid suppresses only successful canvas events and keeps the underlying status', t => {
  const home = mkdtempSync(join(tmpdir(), 'vc hooks '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, 'status');
  const run = (event, agent = 'droid') => spawnSync('/bin/sh', [script, event], {
    env: { PATH: '/usr/bin:/bin', VC_STATUS_DIR: dir, VC_SESSION: 'card', VC_AGENT: agent, VC_CONTEXT_VERSION: '1' },
    input: '{}', encoding: 'utf8',
  });
  const failed = result => {
    assert.equal(result.status, 1); // A hook exit of 2 would block submission.
    assert.equal(result.stdout, '');
    assert.ok(result.stderr);
  };
  failed(run('SessionStart')); // status directory missing
  mkdirSync(dir);
  for (const event of ['SessionStart', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd']) {
    const result = run(event);
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), { suppressOutput: true });
    const path = join(dir, event === 'Notification' ? 'card.notice' : 'card');
    assert.equal(readFileSync(path, 'utf8'), event + '\n{}');
  }
  failed(run('UserPromptSubmit')); // consensus worker missing
  assert.equal(readFileSync(join(dir, 'card.prompt'), 'utf8'), 'UserPromptSubmit\n{}');
  assert.equal(run('Stop', 'claude').stdout, '');
  assert.equal(run('UserPromptSubmit', 'claude').status, 0);
});
