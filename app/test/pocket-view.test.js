import './fixtures/zh-CN.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoClient } from '../pocket/src/demo.js';
import { draftIssue, filterCards, insertText, relative, statusText } from '../pocket/src/view.js';
import { renderReply, renderUser, webURL } from '../pocket/src/markdown.js';

test('connection details are optional, subordinate to live status and approvals', () => {
  const retry = { status: 'working', networkRetry: 2 };
  assert.equal(statusText(retry), '重连中');
  assert.equal(statusText({ ...retry, approval: true }), '待审批');
  assert.equal(statusText({ ...retry, status: 'done' }), '已完成');
  assert.equal(statusText({ status: 'error', connectionFailed: true }), '连接失败');
  assert.equal(statusText({ status: 'error' }), '请求失败');
  assert.equal(statusText({ status: 'working' }), '进行中');
});

const state = {
  cards: [
    { id: 'first', title: '修复日期', agent: 'codex', branch: 'patch/time', status: 'working' },
    { id: 'next', title: '修复日期', agent: 'claude', branch: 'new/Time', status: 'waiting', approval: true },
    { id: 'third', title: '接入地图', agent: 'pi', status: 'starting' },
  ],
  previews: { first: '跨时区的回归测试' },
  drafts: { next: '继续', first: '  ' },
};
const ids = opts => filterCards(state, opts).map(c => c.id);

test('search combines text, agent, status, branch and preview without changing recency', () => {
  assert.deepEqual(ids({ query: '修复' }), ['first', 'next']);
  assert.deepEqual(ids({ query: '  TIME  cOdEx  修复 ' }), ['first']);
  assert.deepEqual(ids({ query: '跨时区' }), ['first']);
  assert.deepEqual(ids({ query: '待审批', branch: 'new/Time' }), ['next']);
  assert.deepEqual(ids({ query: '修复', agent: 'pi' }), []);
  assert.deepEqual(ids({ query: '  ' }), ['first', 'next', 'third']);
});

test('no branch, drafts, starting and actionable requests have separate filters', () => {
  assert.deepEqual(ids({ branch: null }), ['first', 'next', 'third']);
  assert.deepEqual(ids({ branch: '' }), ['third']);
  assert.deepEqual(ids({ branch: 'new/time' }), []);
  assert.deepEqual(ids({ status: 'drafts' }), ['next']);
  assert.deepEqual(ids({ status: 'working' }), ['first', 'third']);
  assert.deepEqual(ids({ status: 'waiting', agent: 'claude' }), ['next']);
  assert.deepEqual(ids({ status: 'waiting', agent: 'codex' }), []);
  assert.deepEqual(ids({ query: '继续' }), [], 'do not index draft text');
});

test('list time handles clock drift and rolls from minutes to days', () => {
  const now = new Date(2026, 11, 15, 14, 0, 0).getTime();
  const ago = mins => relative(now - mins * 60000, now);
  assert.equal(relative('not a date', now), '');
  assert.equal(ago(-2), '刚刚');
  assert.equal(ago(59), '59 分钟');
  assert.equal(ago(60), '1 小时');
  assert.equal(ago(1440), '1 天');
  assert.equal(ago(10080), '12月8日');
});

test('draft hints agree with the Mac text-only limits in UTF-8 bytes', () => {
  for (const text of ['  /run', '!tool', '@file', '> test', '-v', 'a\tb', 'a\rb', 'a\x00b', 'a\x7fb']) {
    assert.ok(draftIssue(text), text);
  }
  assert.equal(draftIssue('改'.repeat(2730) + 'ab'), '');
  assert.ok(draftIssue('改'.repeat(2731)));
  assert.equal(draftIssue('👋'.repeat(2048)), '');
  assert.ok(draftIssue('👋'.repeat(2049)));
  assert.equal(draftIssue('- 第一点\n- 第二点'), '');
  assert.equal(draftIssue('请解释 `/run`，保留换行。\n第二行。'), '');
});

test('code insertion wraps the selection and puts the caret inside the block', () => {
  const empty = insertText('', 0, 0, 'code');
  assert.deepEqual(empty, { text: '```\n\n```\n', caret: 4 });
  const code = insertText('示例a+b补充', 2, 5, 'code');
  assert.equal(code.text, '示例\n```\na+b\n```\n补充');
  assert.equal(code.text.slice(code.caret), '\n```\n补充');
});

test('quoting never replaces a selection or produces a CLI command prefix', () => {
  const reply = insertText('继续原来的任务', 0, 2, 'quote', '/explain\tcode');
  assert.equal(reply.text, '「/explain  code」\n继续原来的任务');
  assert.equal(reply.text.slice(reply.caret), '继续原来的任务');
  assert.equal(draftIssue(reply.text), '');
  assert.ok(draftIssue(insertText('', 0, 0, 'quote', '字'.repeat(3000)).text));
});

test('code is readable, with copy controls only from the local renderer', () => {
  const html = renderReply('```ts\nconst a = "<img src=x>"\n```');
  assert.match(html, /<span>ts<\/span>/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.equal((html.match(/<button /g) || []).length, 1);
  const raw = renderReply('<button data-copy-code>fake</button>\n![link](https://example.org/img.png)\n```"><video>\n</code><script>fake</script>\n```');
  assert.doesNotMatch(raw, /<(img|video|script|a)\b/);
  assert.equal((raw.match(/<button [^>]*data-copy-code/g) || []).length, 1);
  assert.equal((raw.match(/role="link"/g) || []).length, 1);
  assert.match(raw, /&lt;script&gt;fake/);
});

test('web URLs are inert until tapped, including shared links in user messages', () => {
  for (const render of [renderUser, renderReply]) {
    const html = render('请看[两端进度](https://example.org/docs?a=1&b=2)，还有https://example.net/guide。');
    assert.match(html, /data-web-url="https:\/\/example.org\/docs\?a=1&amp;b=2"[^>]+>两端进度<\/button>/);
    assert.match(html, /data-web-url="https:\/\/example.net\/guide"[^>]+>https:\/\/example.net\/guide<\/button>。/);
    assert.doesNotMatch(html, /<a\b| href=|<img\b/);
    const bad = render('[点击](javascript:bad) [文件](file:///private) [相对](./path) `https://code.org`');
    assert.doesNotMatch(bad, /data-web-url|<a\b|<script/);
  }
  assert.doesNotMatch(renderReply('```\nhttps://example.org\n```'), /data-web-url/);
  for (const url of ['//example.org', 'https://me@example.org', 'intent://test', 'file:///doc',
    'https://tauri.localhost/cmd', 'http://ipc.localhost/', 'data:text/html,test', 'https://foo.com/\n']) {
    assert.equal(webURL(url), null);
  }
  assert.equal(webURL('https://example.org/你好'), 'https://example.org/%E4%BD%A0%E5%A5%BD');
});

test('changing the selected thread keeps each demo draft private to the original card', t => {
  const client = demoClient(() => {}, () => {});
  t.after(() => client.close());
  client.start();
  const [a, b] = client.state.cards.filter(c => c.status === 'done');
  client.select(a.id);
  client.draft('这个草稿属于 Pi');
  client.select(b.id);
  assert.equal(client.state.drafts[b.id], undefined);
  client.draft('这是另一条草稿');
  client.select(a.id);
  assert.equal(client.state.drafts[a.id], '这个草稿属于 Pi');
  assert.ok(client.send());
  assert.equal(client.send(), false);
  assert.equal(client.state.messages.filter(m => m.text === '这个草稿属于 Pi').length, 1);
  assert.equal(client.state.drafts[b.id], '这是另一条草稿');
});

test('the demo presents both decisions as one-time actions and never sends a second one', t => {
  for (const allow of [true, false]) {
    const client = demoClient(() => {}, () => {});
    t.after(() => client.close());
    client.start();
    client.select(client.state.cards[0].id);
    const { token } = client.state.request;
    assert.equal(client.decide('stale-token', allow), false);
    assert.equal(client.decide(token, allow), true);
    assert.equal(client.state.request, null);
    assert.equal(client.decide(token, !allow), false);
    assert.equal(client.state.cards[0].status, 'working');
  }
});
