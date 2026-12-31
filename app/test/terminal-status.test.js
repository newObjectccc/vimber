import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { terminalStatus } from '../src-tauri/hooks/terminal-status.mjs';

test('OpenCode and MiMo only complete a main session after a final reply and its idle event', async t => {
  const dir = mkdtempSync(join(tmpdir(), "vc's terminal "));
  const prior = { ...process.env };
  t.after(() => {
    for (const name of ['VC_AGENT', 'VC_SESSION', 'VC_STATUS_DIR']) {
      if (prior[name] === undefined) delete process.env[name];
      else process.env[name] = prior[name];
    }
    rmSync(dir, { recursive: true, force: true });
  });
  for (const agent of ['opencode', 'mimo']) {
    Object.assign(process.env, { VC_AGENT: agent, VC_SESSION: agent, VC_STATUS_DIR: dir });
    const plugin = await terminalStatus();
    const send = (type, properties = {}) => plugin.event({ event: { type, properties: { sessionID: 'parent', ...properties } } });
    const start = () => plugin['chat.message']({ sessionID: 'parent' });
    const read = () => JSON.parse(readFileSync(join(dir, agent + '.turn'), 'utf8'));
    const message = { role: 'assistant', finish: 'stop', time: { completed: 123 }, text: 'private' };
    await send('session.created', { info: { id: 'parent' } });
    await start();
    await send('session.created', { info: { id: 'child', parentID: 'parent' } });
    await send('message.updated', { info: message, sessionID: 'child' });
    await send('session.idle', { sessionID: 'child' });
    assert.deepEqual(read(), { event: 'Working' });
    await send('permission.asked');
    assert.equal(read().event, 'PermissionRequest');
    await send('permission.replied');
    await send('question.asked');
    assert.equal(read().event, 'UiPrompt');
    await send('question.replied');
    await send('message.updated', { info: { ...message, finish: 'tool-calls' } });
    assert.equal(read().event, 'Working');
    await send('message.updated', { info: message });
    assert.equal(read().event, 'Working');
    await send('session.status', { status: { type: 'idle' } });
    await send('session.idle');
    assert.deepEqual(read(), { event: 'Stop' });
    await start();
    await send('session.idle');
    assert.equal(read().event, 'Interrupted');
    await start();
    await send('session.error', { error: { name: 'APIError' } });
    await send('session.idle');
    assert.equal(read().event, 'StopFailure');
    await start();
    await send('message.updated', { info: { ...message, error: { name: 'MessageAbortedError' } } });
    await send('session.idle');
    assert.equal(read().event, 'Interrupted');
  }
  process.env.VC_SESSION = '../outside';
  assert.deepEqual(await terminalStatus(), {});
});
