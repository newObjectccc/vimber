import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { agentChoice, agentMenu, missingAgent } from '../src/agent-picker.js';
import { agentName } from '../src/canvas-dom.js';
import { supported } from '../src/consensus.js';
import { availableAgents } from '../src/mobile/cards.js';
import { requireAgent } from '../src/mcp/guards.js';

const agents = [
  { id:'claude', key:'c', available:false, command:[] },
  { id:'codex', key:'x', available:true, command:[] },
  { id:'mine', key:'k', available:true, command:['/bin/mine'] },
  { id:'kimi', key:'', available:true, command:['/dir with "spaces"/kimi'], detected:'Kimi Code' },
  { id:'dsh', key:'s', available:false, command:['/usr/local/bin/dsh','tui'], detected:'DeepSeek Harness', issue:'需要 dsh tui' },
];

test('picker follows the visible order, skips uninstalled CLIs and reaches a keyless option', () => {
  assert.equal(agentChoice(agents, false, 'kimi'), 'kimi');
  assert.equal(agentChoice(agents, false, 'claude'), 'codex');
  assert.equal(agentChoice(agents, false, 'mine', 1), 'kimi');
  assert.equal(agentChoice(agents, false, 'kimi', 1), 'codex');
  assert.equal(agentChoice(agents, false, 'codex', -1), 'kimi');
  assert.equal(agentChoice(agents, false, 'removed', 1), 'codex');
  assert.equal(agentChoice([agents[0]], false, 'claude'), '');
  assert.equal(agentChoice(agents, true, 'claude'), 'claude');
  assert.equal(agentChoice(agents, true, 'kimi', 1), 'claude');
});

test('menu distinguishes local commands and shows a repair path without promising hooks or recovery', () => {
  const html = agentMenu(agents, {selected:'kimi'}, 'kimi');
  for (const text of ['3 个可用', '自动发现', '上次使用', 'Kimi Code', '重新检测', '自定义', '需', 'dsh tui', '暂不可用']) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /agent-option sel" data-cli="kimi"/);
  assert.match(html, /dir with &quot;spaces&quot;\/kimi/);
  assert.match(html, /data-cli="dsh"[^>]+aria-disabled="true"/);
  assert.match(agentMenu(agents, {plan:true}, 'codex'), /data-cli="dsh"[^>]+aria-disabled="false"/);
  assert.match(agentMenu(agents.slice(0,4), {}, 'removed'), /退出后需在 CLI 内恢复/);
  assert.match(agentMenu(agents, {}, 'codex', true, '检测失败'), /检测失败/);
  assert.equal(missingAgent('dsh', agents.at(-1)), '需要 dsh tui');
  assert.match(missingAgent('dsh'), /DeepSeek Harness/);
  assert.match(missingAgent('kimi'), /Ctrl\+R/);
});

test('custom values and warnings are escaped and private arguments stay out of the menu', () => {
  const malicious = { id:'"><img>', key:'<', command:['"><iframe>', '--private-argument'], available:true };
  const html = agentMenu([malicious], {selected:malicious.id}, '', false, '<script>');
  assert.doesNotMatch(html, /<(img|iframe|script)>/);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.doesNotMatch(html, /private-argument/);
  assert.match(agentName({agent:'mimo'}), />MiMo<\/span>/);
  assert.doesNotMatch(agentName({agent:malicious.id}), /<img>/);
});

test('local discovery grants no mobile launch or MCP dispatch, and names the CLIs that can use shared context', () => {
  const ids = ['kimi','zcode','dsh','mimo','devin','cursor-agent','opencode','copilot','crush','aider','gemini','qwen'];
  const ctx = { agents: () => [agents[1], ...ids.map(id => ({id, available:true, command:['/bin/' + id], detected:id}))] };
  assert.deepEqual(availableAgents(ctx), ['codex']);
  assert.doesNotThrow(() => requireAgent(ctx, 'codex'));
  for (const agent of ids) {
    assert.throws(() => requireAgent(ctx, agent), { code:'AGENT_UNAVAILABLE' });
    const menu = agentMenu([{id:agent, available:true, command:[agent], detected:agent}], {}, '');
    assert.match(menu, ['kimi','zcode','gemini'].includes(agent) ? /自行添加一次 hook 后支持共识/
      : supported({ agent }) ? /支持共识（版本要求见 README）/ : /未启用自动发送和共识注入/);
  }
  assert.deepEqual(ids.filter(agent => !supported({ agent })), ['dsh','devin','cursor-agent','crush','aider']);
});
