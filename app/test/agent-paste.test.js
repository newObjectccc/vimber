import './fixtures/zh-CN.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { agentPasteKey } from '../src/agent-paste.js';
import { guide } from '../src/keys.js';

const paste = clipboardData => ({ isTrusted: true, clipboardData });
const png = { kind: 'file', type: 'image/png' };
const text = { kind: 'string', type: 'text/plain' };

test('one native image paste maps to just Ctrl+V, even with text or multiple representations', () => {
  for (const data of [
    { items: [png] },
    { files: [{ type: 'image/tiff' }] },
    { items: [text, { kind: 'string', type: 'text/uri-list' }, png], files: [png] },
    { items: [png, { kind: 'file', type: 'image/jpeg' }] },
  ]) {
    for (const agent of ['codex', 'claude', 'grok', 'droid', 'pi'])
      assert.equal(agentPasteKey(paste(data), agent), '\x16');
  }
});

test('ordinary text, rich text, paths and other files stay with xterm', () => {
  for (const data of [
    null, {}, { items: [text] }, { items: [text, { kind: 'string', type: 'text/html' }] },
    { items: [{ kind: 'string', type: 'image/png' }] },
    { files: [{ name: 'picture.png', type: 'application/pdf' }] },
  ]) assert.equal(agentPasteKey(paste(data), 'codex'), null);
});

test('synthetic or consumed events and unrelated programs never request a clipboard read', () => {
  const event = paste({ items: [png] });
  assert.equal(agentPasteKey({ ...event, isTrusted: false }, 'codex'), null);
  assert.equal(agentPasteKey({ ...event, defaultPrevented: true }, 'codex'), null);
  for (const agent of ['custom', 'nvim', 'yazi', undefined]) assert.equal(agentPasteKey(event, agent), null);
  for (const mode of ['login', 'question', 'permission']) assert.equal(agentPasteKey(event, 'grok', mode), null);
});

test('Codex shows the live queue shortcut and only changes paste handling inside the question editor', () => {
  const rt = { mode: 'session', toks: [], view: { tool: 'agent' } };
  const ctx = { agent: 'codex', pendingQuestions: 2 };
  const keys = () => new Map(guide(rt, ctx).keys);
  assert.equal(keys().get('⇧←'), '回答问题');
  assert.ok(keys().has('⌘V'));
  ctx.inputMode = 'question';
  ctx.questionIndex = 1;
  assert.equal(keys().get('⇧←'), '下一题');
  assert.equal(keys().get('⇧→'), '回到输入框');
  assert.ok(!keys().has('⌘V'));
  ctx.questionIndex = 2;
  assert.equal(keys().get('⇧→'), '上一题');
  assert.ok(!keys().has('⇧←'));
  ctx.pendingQuestions = 3;
  assert.equal(keys().get('⇧←'), '下一题');
  rt.view.tool = 'nvim';
  assert.ok(!keys().has('⇧→'));
});

test('the paste hint follows the active agent input, including in-card sessions and key overrides', () => {
  const hint = (ctx = {}, view = {}, rt = {}) => guide(
    { mode: 'session', toks: [], view: { tool: 'agent', ...view }, ...rt },
    { agent: 'codex', ...ctx },
  ).keys.some(([key, label]) => key === '⌘V' && label === '粘贴图片');
  assert.ok(hint());
  assert.ok(hint({}, { inCard: true }));
  assert.ok(!hint({ agent: 'custom' }));
  assert.ok(!hint({ agent: 'grok', inputMode: 'login' }));
  assert.ok(!hint({ copying: true }));
  assert.ok(!hint({ pasteMapped: true }));
  assert.ok(!hint({}, {}, { ctrlBackslash: true }));
  for (const tool of ['nvim', 'yazi', 'draft', 'config', 'markdown']) assert.ok(!hint({}, { tool }));
});
