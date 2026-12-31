import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { EditHistory } from '../src/canvas.js';
import { catalog, pluginCatalog } from '../src/mcp/catalog.js';
import { createService } from '../src/mcp/service.js';
import { hash, limits, revision } from '../src/mcp/guards.js';
import { markRead, observeTurn } from '../src/replies.js';

const ajv = new Ajv({ strict: true, ownProperties: true });
const results = new Map(catalog.map((t) => [t.name, ajv.compile(t.outputSchema)]));
const w = { mcpId: 'project-A', name: 'Atlas', path: '/private/atlas' };
const b = { mcpId: 'project-B', name: 'hidden project', path: '/private/b' };
const ids = { workspaceId: w.mcpId },
  target = { ...ids, sessionId: 'c1' };
const base = {
  ws: w.path,
  agent: 'codex',
  title: 'API',
  x: 0,
  y: 0,
  draft: '',
  startedAt: 500,
  sid: 'native-private',
  preview: ['private terminal'],
};
const grants = [
  { id: 'main', role: 'planner', projects: [w.mcpId], name: 'A', history: true },
  { id: 'second', role: 'planner', projects: [w.mcpId], name: 'B', history: false },
  { id: 'viewer', role: 'reader', projects: [w.mcpId], name: 'C', history: false },
  { id: 'own', role: 'session', projects: [w.mcpId], name: 'D', session: 'c1', history: false },
];
const turns = [
  {
    id: 'native-turn',
    seal: 'turn-v1',
    complete: true,
    messages: [
      { role: 'user', text: 'private question' },
      { role: 'assistant', text: 'private answer' },
    ],
  },
];
const docText = '# 规则\n🍀不要误发';
const choices = {
  create_session: { title: 'Documentation', agent: 'pi', draft: 'Document the API' },
  rename_session: { sessionId: 'c1', title: 'New name' },
  create_consensus: { markdown: '# Rules\nKeep data local.' },
  link_consensus: { sessionId: 'c2', consensusId: 'md1' },
  unlink_consensus: { sessionId: 'c1', consensusId: 'md1' },
  group_cards: { cardIds: ['c1', 'c2'], name: 'Release' },
  ungroup_cards: { cardIds: ['c1', 'c2'] },
  arrange_canvas: { cardIds: ['c1', 'c2'], columns: 1 },
  place_cards: {
    positions: [
      { cardId: 'c1', x: 400, y: 0 },
      { cardId: 'c2', x: 0, y: 0 },
    ],
  },
  propose_changes: {
    operations: [
      { op: 'create_session', title: 'API tests', agent: 'codex', alias: 'dev' },
      { op: 'create_consensus', alias: 'rules', markdown: '# Alignment\nTogether' },
      { op: 'link_consensus', sessionId: '$dev', consensusId: '$rules' },
      { op: 'group_cards', cardIds: ['$dev', '$rules'], name: 'Milestone' },
      { op: 'arrange_canvas', cardIds: ['$dev', '$rules'], columns: 2 },
    ],
  },
  update_consensus: { consensusId: 'md1', documentRevision: hash(docText), markdown: '# New text' },
  send_message: { sessionId: 'c1', message: 'Confirm tests.' },
  fork_session: { sessionId: 'c1', turnRevision: 'turn-v1', agent: 'droid', title: 'handoff' },
  dispatch_task: { agent: 'pi', task: 'Write tests', title: 'QA', mode: 'start', consensusIds: ['md1'] },
  request_review: {
    agent: 'claude',
    sourceSessionId: 'c1',
    title: 'Review',
    criteria: 'Check rollback',
    evidence: 'src/foo.js',
    mode: 'draft',
  },
};
function fixture() {
  const state = {
    workspaces: [w, b],
    ws: w.path,
    cur: 'c1',
    groups: [],
    archive: [],
    cards: [
      { ...base, id: 'c1', consensus: ['md1'] },
      { ...base, x: 400, id: 'c2', title: 'Other session', sid: 'private sid 2' },
      { kind: 'markdown', id: 'md1', title: '规则', ws: w.path, x: 0, y: 300 },
      { kind: 'markdown', id: 'md2', title: 'unlinked secrets', ws: w.path, x: 400, y: 300 },
      { kind: 'note', id: 'private', title: 'private title', body: 'private body', ws: w.path, x: 800, y: 0 },
      { ...base, id: 'other', ws: b.path, title: 'secret in B' },
    ],
    templates: [],
    marks: {},
    batches: {},
  };
  const docs = new Map([
    ['md1', docText],
    ['md2', 'unlinked secrets'],
  ]);
  const changes = [];
  const ctx = {
    state,
    rt: {},
    files: new Map(),
    snaps: new Map(),
    edits: new EditHistory(),
    token: 'ticket',
    records: [],
    agents: () => ['codex', 'claude', 'pi', 'droid', 'grok'].map((id) => ({ id, available: true })),
    statusOf: (c) => (c.planned ? 'planned' : c.status || 'done'),
    sessionRule: () => ({}),
    approval: async (f) => f(),
    position() {},
    focusWorkspace() {},
    persist: async () => true,
    async invoke(command, p) {
      if (ctx.fail === command) throw ctx.problem || 'DISK_ERROR';
      switch (command) {
        case 'mcp_document':
          return { markdown: docs.get(p.note.id), revision: hash(docs.get(p.note.id)) };
        case 'mcp_receipts':
          ctx.records = structuredClone(p.records);
          return;
        case 'mcp_commit':
          changes.push('canvas');
          return p.documents.map(({ note, content }) => {
            docs.set(note.id, content);
            return { id: note.id, title: content.split('\n')[0].slice(2) };
          });
        case 'mcp_replace':
          if (hash(docs.get(p.note.id)) !== p.revision) throw 'DOCUMENT_CHANGED';
          docs.set(p.note.id, p.content);
          changes.push('save');
          return { id: p.note.id, title: 'New text' };
        case 'review_delivery':
          return ctx.token;
        case 'deliver_draft':
          changes.push('submit');
          return { launched: p.target.fresh, sid: 'new', startedAt: 600 };
        case 'fork_history':
          return { turns };
        case 'create_forks':
          assert.equal(p.choice.seal, 'turn-v1');
          changes.push('fork');
          return {
            cards: [{ id: 'fork-1', agent: p.choice.targets[0].agent, cwd: w.path, fork: { method: p.choice.targets[0].method, parent: 'c1' } }],
          };
        default:
          throw new Error(command);
      }
    },
  };
  const settings = { profiles: structuredClone(grants), paused: false };
  const api = createService(ctx, settings);
  const rpc = (method, params = {}, profile = 'main') => api.dispatch({ method, params, profile });
  const call = async (name, args = {}, profile = 'main') => {
    const result = await rpc('tools/call', { name, arguments: args }, profile);
    assert.ok(!result.error, JSON.stringify(result.error));
    const body = result.result.structuredContent;
    assert.equal(result.result.isError, !body.ok);
    assert.deepEqual(JSON.parse(result.result.content[0].text), body);
    const valid = results.get(name);
    assert.ok(valid(body), JSON.stringify(valid.errors));
    if (!body.ok) assert.ok(body.next && body.error.message && body.error.code);
    return body;
  };
  const write = (name, args = choices[name], key = 'intent-1') => ({
    ...ids,
    revision: revision(ctx, w),
    requestId: key,
    ...args,
  });
  return { ctx, api, settings, docs, changes, state, rpc, call, write };
}

test('MCP catalog: every schema compiles, validates responses, documents next steps, rejects unknown fields and honors role scope', async () => {
  const { rpc, call } = fixture();
  const names = async (p) => (await rpc('tools/list', {}, p)).result.tools.map((t) => t.name);
  assert.deepEqual(await names('own'), ['get_capabilities', 'get_session', 'list_consensus', 'get_consensus']);
  assert.equal((await names('main')).length, 28);
  assert.equal((await names('viewer')).length, 9);
  assert.equal((await names('second')).length, 27);
  assert.equal((await rpc('tools/call', { name: 'execute' })).error.code, -32602);
  for (const t of catalog) {
    assert.ok(t.title && t.description.length > 35);
    assert.equal(t.inputSchema.additionalProperties, false);
    ajv.compile(t.inputSchema);
    assert.equal((await call(t.name, { bogus: 'x' })).error.code, 'INVALID_ARGUMENT', t.name);
    if (!(await names('own')).includes(t.name))
      assert.equal((await call(t.name, {}, 'own')).error.code, 'ACCESS_DENIED', t.name);
    if (!(await names('viewer')).includes(t.name))
      assert.equal((await call(t.name, {}, 'viewer')).error.code, 'ACCESS_DENIED', t.name);
  }
});

test('host-side cancellation leaves the desktop proposal pending until its own receipt changes', async () => {
  const { call, write, state, changes } = fixture();
  const initial = structuredClone(state);
  const tool = catalog.find((t) => t.name === 'cancel_proposal');
  assert.ok(tool.annotations.destructiveHint && !tool.annotations.readOnlyHint);
  assert.match(tool.description, /get_proposal/);
  const pending = await call('create_consensus', write('create_consensus'));
  assert.equal(pending.data.status, 'pending');
  assert.match(pending.next, /reject/);
  const id = { proposalId: pending.data.proposalId };
  assert.equal((await call('get_proposal', id)).data.status, 'pending');
  assert.equal((await call('cancel_proposal', id)).data.status, 'cancelled');
  assert.equal((await call('get_proposal', id)).data.status, 'cancelled');
  assert.deepEqual(state, initial);
  assert.deepEqual(changes, []);
});

test('bounded deduplication never advertises blind write retries or treats an absent receipt as proof', async () => {
  const { api, write, call, changes } = fixture();
  for (const tool of [...catalog, ...pluginCatalog]) {
    if (!tool.annotations.readOnlyHint) assert.equal(tool.annotations.idempotentHint, false, tool.name);
  }
  const args = write('send_message');
  const first = (await call('send_message', args)).data;
  assert.equal((await api.decide(first.proposalId, true)).delivery, 'submitted');
  assert.equal((await call('send_message', args)).data.proposalId, first.proposalId);
  // Fill the journal without editing the canvas. The original revision remains valid.
  for (let i = 0; i < limits.retainedReceipts; i++) {
    const next = await call('rename_session', write('rename_session', choices.rename_session, 'rename-' + i));
    await call('cancel_proposal', { proposalId: next.data.proposalId });
  }
  const lookup = await call('list_proposals', { requestId: args.requestId });
  assert.equal(lookup.data.total, 0);
  assert.match(lookup.next, /do not (automatically )?resubmit/i);
  assert.deepEqual(changes, ['submit']);
  assert.equal(api.queue.pending.length, 0);
});

test('progress flags a working Codex session once without exposing or answering questions', async () => {
  const { ctx, state, call, changes } = fixture();
  state.cards[0].status = 'working';
  ctx.snaps.set('c1', { pendingQuestions: 2, screen: 'private question' });
  const progress = (await call('get_progress', ids)).data;
  assert.equal(progress.working, 1);
  assert.deepEqual(progress.attention.map(s => s.sessionId), ['c1']);
  assert.equal(progress.attention[0].attentionReason, 'pending_questions');
  assert.equal(progress.attention[0].needsAttention, true);
  assert.match(progress.attention[0].nextAction, /original Codex terminal/);
  assert.doesNotMatch(JSON.stringify(progress), /private question/);
  ctx.snaps.delete('c1');
  assert.deepEqual((await call('get_progress', ids)).data.attention, []);
  assert.deepEqual(changes, []);
});

test('MCP returns the desktop reply state across tools and resources without reading on the user’s behalf', async () => {
  const { state, ctx, call, rpc } = fixture();
  const [c, other] = state.cards;
  const at = 1798603200000;
  observeTurn(c, 'done', at, at + 500);
  Object.assign(c, { status: 'working', readThrough: at - 1000 });
  ctx.snaps.set(c.id, { activity: at + 173000, pendingQuestions: 1, screen: 'private question' });
  // Neither a restored read cutoff nor malformed/tombstoned entries are a completion.
  other.readThrough = at;
  other.completedAt = -5;
  for (const card of state.cards.slice(2)) card.completedAt = at + 1;
  state.archive.push({ ...c, id: 'shelved', completedAt: at + 2 });
  const before = structuredClone(state);
  const resource = async () => {
    const uri = (await rpc('resources/list', {}, 'viewer')).result.resources[0].uri;
    return JSON.parse((await rpc('resources/read', { uri }, 'viewer')).result.contents[0].text);
  };
  const check = async (unread) => {
    const canvas = (await call('get_canvas', ids, 'viewer')).data;
    const session = (await call('get_session', target, 'own')).data;
    const progress = (await call('get_progress', ids, 'viewer')).data;
    const filter = { ...ids, unread, needsAttention: true, status: 'working' };
    const list = (await call('list_sessions', filter, 'viewer')).data;
    assert.equal(list.total, 1);
    assert.equal(session.lastActivity, at + 173000);
    assert.equal(progress.unread, Number(unread));
    assert.equal(progress.total, 2);
    assert.deepEqual(await resource(), progress);
    for (const row of [canvas.cards.find(x => x.id === c.id), list.sessions[0], session, progress.attention[0]]) {
      assert.equal(row.unread, unread);
      assert.equal(row.completedAt, at);
      assert.equal(row.needsAttention, true);
      assert.equal(row.attentionReason, 'pending_questions');
    }
    assert.doesNotMatch(JSON.stringify([canvas, session, list, progress]), /readThrough|private|shelved|secret in B/);
    const md = canvas.cards.find(x => x.id === 'md1');
    for (const key of ['unread', 'completedAt', 'needsAttention', 'attentionReason']) assert.ok(!(key in md));
    const quiet = (await call('list_sessions', { ...ids, unread: false, needsAttention: false })).data.sessions;
    assert.equal(quiet.length, 1);
    assert.equal(quiet[0].sessionId, other.id);
    assert.equal(quiet[0].attentionReason, null);
    assert.ok(!('completedAt' in quiet[0]));
    return canvas.revision;
  };
  const original = await check(true);
  assert.deepEqual(state, before);
  markRead(c, at + 180000);
  assert.equal(await check(false), original);
  observeTurn(c, 'done', at + 190000, at + 191000);
  assert.equal((await call('list_sessions', { ...ids, unread: true })).data.sessions[0].completedAt, at + 190000);
  assert.equal((await call('list_sessions', { ...ids, unread: 'false' })).error.field, 'unread');
  assert.equal((await call('list_sessions', { ...ids, needsAttention: 1 })).error.field, 'needsAttention');
  assert.equal((await call('list_sessions', { ...ids, unread: true }, 'own')).error.code, 'ACCESS_DENIED');
  state.shownWorkspaces = [];
  assert.equal((await call('list_sessions', { ...ids, unread: true })).error.code, 'WORKSPACE_HIDDEN');
});

test('the attention preview and filtered pages agree beyond 20, including failed exits and uncertain sends', async () => {
  const { state, ctx, call, rpc } = fixture();
  state.cards = Array.from({ length: 22 }, (_, i) => ({
    ...base, id: 'a' + i, x: 400 * i, title: 'Check ' + i, status: i < 20 ? 'waiting' : 'exited',
  }));
  Object.assign(state.cards[0], { status: 'done', deliveryPending: true, completedAt: 1000 });
  state.cards[1].status = 'blocked';
  state.cards[2].status = 'error';
  ctx.snaps.set('a20', { exitCode: 1 });
  ctx.snaps.set('a21', { exitCode: 0 });
  const args = { ...ids, needsAttention: true, limit: 20 };
  const progress = await call('get_progress', ids);
  assert.equal(progress.data.attentionTotal, 21);
  assert.equal(progress.data.moreAttention, 1);
  assert.equal(progress.data.unread, 1);
  assert.match(progress.next, /needsAttention/);
  const first = (await call('list_sessions', args)).data;
  assert.equal(first.total, 21);
  assert.equal(first.nextOffset, 20);
  assert.ok(first.listRevision);
  assert.deepEqual(first.sessions, progress.data.attention);
  assert.deepEqual(first.sessions.slice(0, 4).map(x => x.attentionReason),
    ['delivery_uncertain', 'blocked', 'error', 'waiting']);
  const next = { ...args, offset: first.nextOffset, listRevision: first.listRevision };
  const last = (await call('list_sessions', next)).data;
  assert.equal(last.nextOffset, undefined);
  assert.deepEqual(last.sessions.map(x => x.sessionId), ['a20']);
  assert.equal(last.sessions[0].attentionReason, 'nonzero_exit');
  assert.match(last.sessions[0].nextAction, /exit/i);
  const failed = (await call('get_session', { ...ids, sessionId: 'a20' })).data;
  assert.equal(failed.needsAttention, true);
  assert.ok(!('exitCode' in failed));
  assert.deepEqual((await call('list_sessions', { ...ids, needsAttention: false })).data.sessions.map(x => x.sessionId), ['a21']);
  ctx.snaps.set('a21', { exitCode: 1 });
  ctx.snaps.set('a20', { exitCode: 0 });
  assert.equal((await call('list_sessions', next)).error.code, 'LIST_CHANGED');
  const updated = (await call('list_sessions', { ...args, offset: 20 })).data;
  assert.deepEqual(updated.sessions.map(x => x.sessionId), ['a21']);
  const prompt = (await rpc('prompts/get', { name: 'review_progress' })).result.messages[0].content.text;
  for (const field of ['needsAttention', 'unread', 'listRevision', 'nextOffset']) assert.ok(prompt.includes(field));
});

test('read filters accept the exact CLI on a card without expanding launch permissions', async () => {
  const { state, call, write } = fixture();
  state.cards[0].agent = 'qwen';
  const rows = (await call('list_sessions', { ...ids, agent: 'qwen' })).data;
  assert.deepEqual(rows.sessions.map(x => x.sessionId), ['c1']);
  const launch = await call('create_session', write('create_session', { title: 'New', agent: 'qwen' }));
  assert.equal(launch.error.field, 'agent');
});

test('turn pages can detect live history shifting while unpinned offsets remain supported', async () => {
  const { ctx, call } = fixture();
  const history = [1, 2, 3, 4].map(i => ({ ...turns[0], seal: 'rev-' + i }));
  ctx.invoke = async () => ({ turns: history });
  const args = { ...target, limit: 2 };
  const first = (await call('list_turns', args)).data;
  const next = { ...args, offset: first.nextOffset, listRevision: first.listRevision };
  assert.ok(first.listRevision);
  assert.deepEqual((await call('list_turns', next)).data.turns.map(t => t.number), [2, 1]);
  history.push({ ...turns[0], seal: 'rev-5' });
  assert.equal((await call('list_turns', next)).error.code, 'LIST_CHANGED');
  assert.deepEqual((await call('list_turns', { ...args, offset: 2 })).data.turns.map(t => t.number), [3, 2]);
});

test('MCP queries paginate, restrict history and omit private notes, drafts, cli ids, terminal contents and other projects', async () => {
  const { call, state } = fixture();
  state.cards[0].draft = 'private draft';
  for (const [name, args] of Object.entries({
    get_capabilities: {},
    list_workspaces: {},
    get_progress: ids,
    get_session: target,
    get_canvas: ids,
    list_sessions: ids,
    list_consensus: ids,
    get_consensus: { ...ids, consensusId: 'md1' },
    list_turns: target,
  })) {
    const body = await call(name, args);
    assert.ok(body.ok, JSON.stringify(body));
    assert.doesNotMatch(JSON.stringify(body), /private|secret in B|hidden project|native-turn/);
    if (args.workspaceId)
      assert.equal((await call(name, { ...args, workspaceId: b.mcpId })).error.code, 'ACCESS_DENIED');
  }
  assert.match((await call('get_turn', { ...target, turnRevision: 'turn-v1' })).data.text, /private answer/);
  assert.equal(
    (await call('get_turn', { ...target, turnRevision: 'turn-v1' }, 'second')).error.code,
    'ACCESS_DENIED'
  );
  const first = (await call('get_canvas', { ...ids, limit: 1 })).data;
  assert.equal(first.total, 4);
  assert.equal(first.nextOffset, 1);
  assert.equal((await call('get_canvas', { ...ids, offset: 1, revision: first.revision })).data.cards.length, 3);
  const doc = { ...ids, consensusId: 'md1' };
  const page = (await call('get_consensus', { ...doc, limit: 6 })).data;
  const more = (
    await call('get_consensus', { ...doc, offset: page.nextOffset, documentRevision: page.documentRevision })
  ).data;
  assert.equal(page.markdown + more.markdown, docText);
  assert.equal((await call('get_consensus', { ...doc, offset: 1 })).error.code, 'INVALID_ARGUMENT');
  assert.equal(
    (await call('get_consensus', { ...doc, offset: 1, documentRevision: 'stale' })).error.code,
    'DOCUMENT_CHANGED'
  );
  const searched = (await call('list_sessions', { ...ids, query: 'other', status: 'done', agent: 'codex' })).data;
  assert.equal(searched.total, 1);
  assert.equal(searched.sessions[0].sessionId, 'c2');
});

test('MCP resources and prompts follow the grant and recheck a disconnect even during a read', async () => {
  const { api, state, rpc, call, ctx, settings } = fixture();
  const metadata = (await rpc('resources/list', {}, 'own')).result;
  assert.equal(metadata.resources.length, 1);
  const uri = metadata.resources[0].uri;
  assert.equal((await rpc('resources/read', { uri }, 'own')).result.contents[0].text, docText);
  assert.equal((await rpc('resources/read', { uri: uri.replace('md1', 'md2') }, 'own')).error.code, -32002);
  assert.equal((await call('get_session', { ...ids, sessionId: 'c2' }, 'own')).error.code, 'SESSION_UNAVAILABLE');
  for (const name of ['get_capabilities', 'get_session', 'list_consensus', 'get_consensus']) {
    const args =
      name === 'get_capabilities'
        ? {}
        : name === 'get_session'
          ? target
          : name === 'get_consensus'
            ? { ...ids, consensusId: 'md1' }
            : ids;
    const result = await call(name, args, 'own');
    assert.ok(result.ok);
    assert.doesNotMatch(JSON.stringify(result), /unlinked|c2"|md2"|private/);
  }
  const before = ctx.invoke;
  ctx.invoke = async (...args) => {
    state.cards[0].consensus = [];
    return before(...args);
  };
  assert.equal(
    (await call('get_consensus', { ...ids, consensusId: 'md1' }, 'own')).error.code,
    'CONSENSUS_UNAVAILABLE'
  );
  assert.deepEqual((await rpc('resources/list', {}, 'own')).result.resources, []);
  assert.equal((await rpc('resources/read', { uri }, 'own')).error.code, -32002);
  assert.equal((await rpc('prompts/list', {}, 'own')).result.prompts.length, 1);
  assert.equal((await rpc('prompts/list')).result.prompts.length, 3);
  assert.equal((await rpc('prompts/get', { name: 'plan_project' })).result.messages[0].role, 'user');
  assert.equal((await rpc('prompts/get', { name: 'plan_project' }, 'own')).error.code, -32602);
  state.shownWorkspaces = [];
  assert.equal((await call('get_session', target)).error.code, 'WORKSPACE_HIDDEN');
  assert.deepEqual((await rpc('resources/list')).result.resources, []);
  settings.paused = true;
  assert.equal((await call('get_capabilities')).error.code, 'ACCESS_DENIED');
  assert.doesNotMatch(JSON.stringify(api.calls), /private|md1|md2|question/);
});

for (const [name, args] of Object.entries(choices))
  test(
    'MCP proposal ' + name + ' is side-effect free until approval, scoped, replay-safe and accurately reported',
    async () => {
      const { state, api, call, write, changes, ctx, docs } = fixture();
      if (name === 'ungroup_cards') {
        state.groups.push({ id: 'g1', ws: w.path, name: 'old', folded: false });
        state.cards[0].group = state.cards[1].group = 'g1';
      }
      const payload = write(name, args),
        before = structuredClone(state);
      const r = await call(name, payload);
      assert.ok(r.ok, JSON.stringify(r));
      assert.equal(r.data.status, 'pending');
      const id = r.data.proposalId;
      assert.deepEqual(state, before);
      assert.deepEqual(changes, []);
      assert.equal((await call(name, payload)).data.proposalId, id);
      assert.equal((await call(name, { ...payload, revision: 'different' })).error.code, 'REQUEST_ID_CONFLICT');
      assert.equal((await call('list_proposals', { requestId: payload.requestId })).data.total, 1);
      assert.equal((await call('get_proposal', { proposalId: id }, 'second')).error.code, 'PROPOSAL_UNAVAILABLE');
      assert.equal(
        (await call('cancel_proposal', { proposalId: id }, 'second')).error.code,
        'PROPOSAL_UNAVAILABLE'
      );
      assert.equal((await api.decide(id, true)).status, 'applied');
      const after = (await call('get_proposal', { proposalId: id })).data;
      assert.equal(after.status, 'applied');
      assert.equal((await call(name, payload)).data.status, 'applied');
      assert.equal((await call('cancel_proposal', { proposalId: id })).error.code, 'PROPOSAL_FINAL');
      assert.ok(changes.length);
      assert.equal(
        changes.filter((op) => op === 'submit').length,
        Number(['send_message', 'dispatch_task'].includes(name))
      );
      assert.doesNotMatch(JSON.stringify(ctx.records), /private|Rules|New text|Write tests|Review|ticket/);
      assert.deepEqual(
        state.cards.find((c) => c.ws === b.path),
        before.cards.find((c) => c.ws === b.path)
      );
      switch (name) {
        case 'create_session':
          assert.equal(state.cards.at(-1).draft, args.draft);
          break;
        case 'rename_session':
          assert.equal(state.cards[0].title, args.title);
          break;
        case 'create_consensus':
          assert.equal(docs.get(after.consensusIds[0]), args.markdown);
          break;
        case 'link_consensus':
          assert.deepEqual(state.cards[1].consensus, ['md1']);
          break;
        case 'unlink_consensus':
          assert.deepEqual(state.cards[0].consensus, []);
          break;
        case 'group_cards':
          assert.equal(state.groups[0].name, args.name);
          break;
        case 'ungroup_cards':
          assert.equal(state.groups.length, 0);
          break;
        case 'place_cards':
          assert.equal(state.cards[0].x, 400);
          break;
        case 'arrange_canvas':
          assert.equal(state.cards[0].x, state.cards[1].x);
          break;
        case 'propose_changes': {
          const c = state.cards.find((c) => c.id === after.aliases.dev);
          assert.deepEqual(c.consensus, [after.aliases.rules]);
          assert.ok(c.group);
          assert.equal(ctx.edits.undo.length, 1);
          ctx.edits.apply(state, false, () => {});
          assert.equal(state.cards.length, before.cards.length);
          break;
        }
        case 'update_consensus':
          assert.equal(docs.get('md1'), args.markdown);
          break;
        case 'send_message':
          assert.equal(after.delivery, 'submitted');
          break;
        case 'fork_session':
          assert.match(state.cards.at(-1).draft, /private answer/);
          break;
        case 'dispatch_task':
          assert.equal(after.delivery, 'launched');
          assert.deepEqual(state.cards.at(-1).consensus, ['md1']);
          break;
        case 'request_review':
          assert.equal(after.delivery, 'draft_only');
          assert.equal(state.cards.at(-1).reviewOf, 'c1');
          break;
      }
    }
  );

test('Grok creation and fork are proposals, with handoff text saved for review', async () => {
  for (const name of ['create_session', 'fork_session']) {
    const { state, api, call, write, changes } = fixture();
    const reply = await call(name, write(name, { ...choices[name], agent:'grok' }));
    assert.equal(reply.data?.status, 'pending', JSON.stringify(reply));
    assert.deepEqual(changes, []);
    assert.equal((await api.decide(reply.data.proposalId, true)).status, 'applied');
    const child = state.cards.at(-1);
    assert.equal(child.agent, 'grok');
    assert.ok(child.planned && !child.sid && child.draft);
    if (name === 'fork_session') {
      assert.equal(child.fork.method, 'draft');
      assert.match(child.draft, /private answer/);
    }
    assert.ok(!changes.includes('submit'));
  }
});

test('MCP lists Grok as installed without offering unsupported automatic context', async () => {
  const { state, call, write } = fixture();
  state.cards[1].agent = 'grok';
  const caps = await call('get_capabilities');
  assert.ok(caps.data.agents.some(a => a.agent === 'grok' && a.available));
  const link = await call('link_consensus', write('link_consensus'));
  assert.match(link.error.message, /automatic consensus/);
  const turns = await call('list_turns', { ...ids, sessionId:'c2' });
  assert.ok(turns.ok, JSON.stringify(turns));
});

test('every proposal requires a visible grant and a fresh revision, including during desktop review', async () => {
  for (const [name, args] of Object.entries(choices)) {
    const { state, api, call, write, changes, ctx } = fixture();
    if (name === 'ungroup_cards') {
      state.groups.push({ id: 'g1', ws: w.path, name: 'old', folded: false });
      state.cards[0].group = state.cards[1].group = 'g1';
    }
    const input = write(name, args);
    const stale = await call(name, { ...input, revision: 'yesterday' });
    assert.equal(stale.error.code, 'CANVAS_CHANGED', name);
    assert.equal((await call(name, { ...input, workspaceId: b.mcpId })).error.code, 'ACCESS_DENIED', name);
    state.shownWorkspaces = [];
    assert.equal((await call(name, input)).error.code, 'WORKSPACE_HIDDEN', name);
    state.shownWorkspaces = [w.path];
    const { proposalId } = (await call(name, input)).data;
    state.cards[1].x++;
    const receipt = await call('get_proposal', { proposalId });
    assert.equal(receipt.data.status, 'failed', name);
    assert.equal(receipt.data.reason, 'CANVAS_CHANGED', name);
    assert.match(receipt.next, /get_canvas/);
    await assert.rejects(api.decide(proposalId, true), { code: 'PROPOSAL_FINAL' });
    assert.equal((await call(name, input)).data.status, 'failed', name);
    assert.equal(api.queue.plans.size, 0);
    await api.queue.saving;
    assert.equal(ctx.records[0].reason, 'CANVAS_CHANGED');
    assert.deepEqual(changes, [], name);
  }
});

test('hidden, removed and restored projects cannot re-arm a pending send', async () => {
  for (const reason of ['WORKSPACE_HIDDEN', 'ACCESS_DENIED', 'EXPIRED']) {
    const { state, api, call, write, changes } = fixture();
    const { proposalId } = (await call('send_message', write('send_message'))).data;
    if (reason === 'WORKSPACE_HIDDEN') state.shownWorkspaces = [b.path];
    if (reason === 'ACCESS_DENIED') state.workspaces = [{ ...w, mcpId: 'replacement' }, b];
    if (reason === 'EXPIRED') api.queue.records[0].expiresAt = Date.now() - 100;
    api.queue.expire();
    state.shownWorkspaces = [w.path];
    state.workspaces = [w, b];
    assert.equal((await call('get_proposal', { proposalId })).data.reason, reason);
    await assert.rejects(api.decide(proposalId, true), { code: 'PROPOSAL_FINAL' });
    assert.equal(api.queue.pending.length, 0);
    assert.deepEqual(changes, []);
  }
});

test('field and operation diagnostics are actionable and invalid nested edits are atomic', async () => {
  const { state, api, call, write, changes } = fixture();
  const before = structuredClone(state);
  const op = { op: 'create_session', agent: 'pi', title: 'Tests', alias: 'qa' };
  for (const [bad, code, field] of [
    [{ op: 'approve' }, 'INVALID_ARGUMENT', 'op'],
    [{ op: 'link_consensus', sessionId: '$qa' }, 'INVALID_ARGUMENT', 'consensusId'],
    [{ ...op, alias: 'qa', agent: 'bash' }, 'INVALID_ARGUMENT', 'agent'],
    [{ ...op, extra: 'bypass' }, 'INVALID_ARGUMENT', 'extra'],
    [{ ...op, alias: 'qa', title: 'duplicate' }, 'INVALID_ARGUMENT', 'alias'],
    [{ op: 'link_consensus', sessionId: '$notYet', consensusId: 'md1' }, 'INVALID_ARGUMENT', 'alias'],
    [{ op: 'link_consensus', sessionId: '$qa', consensusId: 'private' }, 'CONSENSUS_UNAVAILABLE'],
    [{ op: 'rename_session', sessionId: 'other', title: 'changed' }, 'SESSION_UNAVAILABLE'],
    [{ op: 'place_cards', positions: [{ cardId: '$qa', x: 0, y: 0 }] }, 'POSITION_OCCUPIED'],
  ]) {
    const r = await call('propose_changes', write('propose_changes', { operations: [op, bad] }));
    assert.equal(r.error.code, code, JSON.stringify(bad));
    if (field) assert.ok(r.error.field.endsWith(field), JSON.stringify(r));
    assert.equal(r.error.operation, 2, JSON.stringify(r));
  }
  assert.equal(api.queue.records.length, 0);
  assert.deepEqual(state, before);
  assert.deepEqual(changes, []);
});

test('group boundaries, private spaces, conflicting names, command text and non-actions fail safely', async () => {
  const { state, api, call, write, changes, ctx } = fixture();
  state.groups = [{ id: 'g1', ws: w.path, name: 'old' }];
  state.cards[0].group = state.cards[4].group = 'g1';
  for (const [name, patch, code] of [
    ['group_cards', {}, 'GROUP_INCOMPLETE'],
    ['ungroup_cards', {}, 'GROUP_INCOMPLETE'],
    ['place_cards', {}, 'GROUP_INCOMPLETE'],
    ['arrange_canvas', {}, 'GROUP_INCOMPLETE'],
    ['link_consensus', { sessionId: 'c1' }, 'NO_CHANGE'],
    ['unlink_consensus', { sessionId: 'c2' }, 'NO_CHANGE'],
    ['rename_session', { title: base.title }, 'NO_CHANGE'],
    ['rename_session', { title: ' \t ' }, 'INVALID_ARGUMENT'],
    ['create_consensus', { markdown: '\n \t' }, 'INVALID_MARKDOWN'],
    ['create_consensus', { markdown: '# Docs\u0000' }, 'INVALID_MARKDOWN'],
    ['update_consensus', { documentRevision: 'foreign' }, 'DOCUMENT_CHANGED'],
    ['update_consensus', { markdown: docText }, 'NO_CHANGE'],
    ['fork_session', { turnRevision: 'obsolete' }, 'TURN_CHANGED'],
    ['create_session', { draft: '/approve' }, 'UNSAFE_MESSAGE'],
    ['send_message', { message: '\n !ls' }, 'UNSAFE_MESSAGE'],
    ['send_message', { message: '\x1b[2J' }, 'UNSAFE_MESSAGE'],
    ['send_message', { message: '--help' }, 'UNSAFE_MESSAGE'],
    ['dispatch_task', { task: 'replace\rsend' }, 'UNSAFE_MESSAGE'],
    ['request_review', { criteria: '\x00' }, 'UNSAFE_MESSAGE'],
  ]) {
    const response = await call(name, write(name, { ...choices[name], ...patch }));
    assert.equal(response.error?.code, code, name + JSON.stringify(response));
  }
  ctx.agents = () => [];
  assert.equal((await call('send_message', write('send_message'))).error.code, 'AGENT_UNAVAILABLE');
  assert.equal((await call('create_session', write('create_session'))).error.code, 'AGENT_UNAVAILABLE');
  assert.equal(api.queue.records.length, 0);
  assert.deepEqual(changes, []);
});

test('safe delivery refuses active inputs, lost ownership, decisions and ambiguous turns before queuing', async () => {
  for (const [edit, expected] of [
    [
      ({ state }) => {
        state.cards[0].draft = 'unsent';
      },
      'DRAFT_PRESENT',
    ],
    [
      ({ state }) => {
        state.external = { ids: ['c1'] };
      },
      'DRAFT_PRESENT',
    ],
    [
      ({ state }) => {
        state.cards[0].deliveryPending = true;
      },
      'DELIVERY_UNCERTAIN',
    ],
    [
      ({ state }) => {
        state.cards[0].sid = null;
      },
      'SESSION_CHANGED',
    ],
    [
      ({ state }) => {
        state.cards[0].stationRun = 'run-id';
      },
      'SESSION_BUSY',
    ],
    [
      ({ ctx }) => {
        ctx.sessionRule = () => ({ blocked: true });
      },
      'SESSION_BUSY',
    ],
    [
      ({ ctx }) => {
        ctx.rt.view = { id: 'c1' };
      },
      'SESSION_BUSY',
    ],
    [
      ({ ctx }) => {
        ctx.fail = 'review_delivery';
      },
      'DELIVERY_REFUSED',
    ],
    ...['working', 'waiting', 'starting', 'error', 'exited', 'saved', 'blocked'].map((status) => [
      ({ state }) => {
        state.cards[0].status = status;
      },
      'SESSION_BUSY',
    ]),
  ]) {
    const app = fixture();
    edit(app);
    const result = await app.call('send_message', app.write('send_message'));
    assert.equal(result.error.code, expected);
    assert.equal(app.api.queue.pending.length, 0);
    assert.deepEqual(app.changes, []);
  }
});

test('approval rechecks CLI input, installed agent, file revision, editor and pending consensus links', async () => {
  for (const [name, change, reason] of [
    [
      'send_message',
      ({ ctx }) => {
        ctx.token = 'other';
      },
      'SESSION_CHANGED',
    ],
    [
      'send_message',
      ({ state }) => {
        state.cards[0].status = 'working';
      },
      'SESSION_BUSY',
    ],
    [
      'create_session',
      ({ ctx }) => {
        ctx.agents = () => [];
      },
      'AGENT_UNAVAILABLE',
    ],
    ['update_consensus', ({ ctx }) => ctx.files.set('md1', { editing: true }), 'EDITOR_OPEN'],
    ...['update_consensus', 'send_message', 'link_consensus', 'dispatch_task'].map((name) => [
      name,
      ({ docs }) => docs.set('md1', 'User edit'),
      'DOCUMENT_CHANGED',
    ]),
  ]) {
    const app = fixture();
    const { proposalId } = (await app.call(name, app.write(name))).data;
    change(app);
    const r = await app.api.decide(proposalId, true);
    assert.equal(r.reason, reason, name);
    assert.equal(r.status, 'failed');
    assert.deepEqual(app.changes, []);
  }
});

test('delivery failures distinguish safely staged work from uncertain submission and never repeat', async () => {
  for (const [name, uncertain, status] of [
    ['send_message', true, 'uncertain'],
    ['send_message', false, 'failed'],
    ['dispatch_task', false, 'staged'],
    ['dispatch_task', true, 'uncertain'],
  ]) {
    const { ctx, api, call, write, changes, state } = fixture();
    const args = write(name);
    const { proposalId } = (await call(name, args)).data;
    ctx.fail = 'deliver_draft';
    ctx.problem = { uncertain };
    const r = await api.decide(proposalId, true);
    assert.equal(r.status, status);
    const c = name === 'send_message' ? state.cards[0] : state.cards.at(-1);
    assert.equal(!!c.deliveryPending, uncertain);
    if (name === 'dispatch_task') assert.equal(c.draft, choices.dispatch_task.task);
    assert.equal((await call(name, args)).data.status, status);
    await assert.rejects(api.decide(proposalId, true), { code: 'PROPOSAL_FINAL' });
    assert.deepEqual(changes, name === 'send_message' ? [] : ['canvas']);
    if (uncertain) assert.match((await call('get_proposal', { proposalId })).next, /Do not retry/);
  }
});

test('get_session distinguishes links, old receipts, excerpts and current CLI delivery', async () => {
  const { state, ctx, call } = fixture();
  const c = state.cards[0];
  c.linkVersion = 'a';
  const info = { title: '规则', revision: 'md-2' };
  const snap = { exists: true, contextReady: true };
  ctx.files.set('md1', info);
  ctx.snaps.set('c1', snap);
  const delivery = async () => (await call('get_session', target, 'own')).data.consensusDelivery;
  assert.equal((await delivery())[0].state, 'check_hooks');
  snap.receipt = { version: 'old', files: { md1: 'md-2' } };
  assert.equal((await delivery())[0].state, 'next_prompt');
  snap.receipt.version = 'a';
  assert.equal((await delivery())[0].state, 'supplied');
  snap.receipt.shortened = ['md1'];
  assert.equal((await delivery())[0].state, 'excerpt');
  info.revision = 'md-3';
  assert.equal((await delivery())[0].state, 'next_prompt');
  snap.contextReady = false;
  assert.equal((await delivery())[0].state, 'restart_required');
  for (const [agent, state, next] of [['qwen', 'reopen_required', /new session/], ['kimi', 'setup_required', /only the user/]]) {
    c.agent = agent;
    assert.equal((await delivery())[0].state, state);
    assert.match((await delivery())[0].next, next);
  }
  c.agent = 'opencode';
  snap.contextReady = true;
  snap.sharedFiles = { md1: true };
  assert.equal((await delivery())[0].state, 'live');
  snap.sharedFiles.md1 = false;
  assert.match((await delivery())[0].next, /get_consensus/);
  c.consensus = [];
  assert.deepEqual(await delivery(), []);
});

test('decisions are durable before changes and receipt recovery never replays a pending or interrupted approval', async () => {
  const { ctx, api, settings, call, write, state, changes } = fixture();
  const input = write('create_session');
  ctx.fail = 'mcp_receipts';
  assert.equal((await call('create_session', input)).error.code, 'SAVE_FAILED');
  assert.equal(api.queue.pending.length, 0);
  ctx.fail = null;
  const { proposalId } = (await call('create_session', input)).data;
  const restore = () => createService(ctx, settings, ctx.records);
  assert.equal(restore().queue.records[0].status, 'expired');
  ctx.fail = 'mcp_receipts';
  await assert.rejects(api.decide(proposalId, true), { code: 'SAVE_FAILED' });
  assert.deepEqual(changes, []);
  assert.equal(api.queue.pending.length, 1);
  ctx.fail = null;
  const invoke = ctx.invoke;
  ctx.invoke = async (cmd, p) => {
    if (cmd === 'mcp_receipts' && p.records[0]?.status === 'applied') throw 'SAVE_FAILED';
    return invoke(cmd, p);
  };
  const r = await api.decide(proposalId, true);
  assert.deepEqual(changes, ['canvas']);
  assert.equal(r.status, 'uncertain');
  assert.equal(ctx.records[0].status, 'applying');
  assert.equal((await call('create_session', input)).data.status, 'uncertain');
  const restarted = restore();
  assert.equal(restarted.queue.records[0].status, 'uncertain');
  await assert.rejects(restarted.decide(proposalId, true), { code: 'PROPOSAL_FINAL' });
  assert.equal(state.cards.filter((c) => c.title === choices.create_session.title).length, 1);
  assert.deepEqual(changes, ['canvas']);
});

test('canvas commit errors leave cards and undo history intact; failed approval cannot be retried silently', async () => {
  const { ctx, api, state, call, write, changes } = fixture();
  const before = structuredClone(state);
  const args = write('propose_changes');
  const { proposalId } = (await call('propose_changes', args)).data;
  ctx.fail = 'mcp_commit';
  assert.equal((await api.decide(proposalId, true)).reason, 'SAVE_FAILED');
  assert.deepEqual(state, before);
  assert.equal(ctx.edits.undo.length, 0);
  assert.deepEqual(changes, []);
  assert.equal((await call('propose_changes', args)).data.status, 'failed');
});

test('simultaneous writes serialize, lost replies recover, and cancelling twice is harmless', async () => {
  const { api, ctx, write, call, changes } = fixture();
  const args = write('rename_session');
  const [a, b] = await Promise.all([call('rename_session', args), call('rename_session', args)]);
  assert.equal(a.data.status, 'pending');
  assert.equal(b.error.code, 'DESKTOP_BUSY');
  assert.equal(b.error.retryable, true);
  assert.equal(api.queue.pending.length, 1);
  const { proposalId } = a.data;
  assert.equal((await call('rename_session', args)).data.proposalId, proposalId);
  for (let i = 0; i < 2; i++)
    assert.equal((await call('cancel_proposal', { proposalId })).data.status, 'cancelled');
  assert.equal(ctx.records[0].status, 'cancelled');
  assert.deepEqual(changes, []);
});

test('CLI credentials on the same grant own distinct proposals, including after repair and disconnect', async () => {
  const { ctx, api, settings, call, write, changes } = fixture();
  settings.profiles[0].connections = { codex: 'connection-A', droid: 'connection-B' };
  const invoke = ctx.invoke;
  ctx.invoke = async (cmd, p) => {
    if (cmd !== 'mcp_control') return invoke(cmd, p);
    const profiles = structuredClone(settings.profiles);
    if (p.change.changes.codex) profiles[0].connections.codex = 'connection-C';
    else delete profiles[0].connections.codex;
    return { paused: false, profiles, result: { errors: {}, targets: [] } };
  };
  const from = async (connection, name, args) => {
    const result = await api.dispatch({
      profile: 'main', connection, method: 'tools/call', params: { name, arguments: args },
    });
    const body = result.result.structuredContent;
    assert.ok(results.get(name)(body));
    assert.doesNotMatch(JSON.stringify(body), /connection-[ABC]/);
    return body;
  };
  const args = write('create_session');
  const first = (await from('connection-A', 'create_session', args)).data;
  const second = (await from('connection-B', 'create_session', args)).data;
  assert.notEqual(first.proposalId, second.proposalId);
  const ref = { proposalId: first.proposalId };
  for (const tool of ['get_proposal', 'cancel_proposal']) {
    assert.equal((await from('connection-B', tool, ref)).error.code, 'PROPOSAL_UNAVAILABLE');
    assert.equal((await call(tool, ref)).error.code, 'PROPOSAL_UNAVAILABLE');
  }
  assert.equal(api.queue.pending.length, 2);
  await api.change({ type: 'connect', id: 'main', changes: { codex: true } });
  assert.equal(ctx.records.find(r => r.proposalId === first.proposalId).status, 'cancelled');
  assert.equal((await from('connection-A', 'get_capabilities', {})).error.code, 'ACCESS_DENIED');
  assert.equal((await from('connection-C', 'get_proposal', ref)).error.code, 'PROPOSAL_UNAVAILABLE');
  assert.equal((await from('connection-C', 'create_session', args)).data.status, 'pending');
  await api.change({ type: 'connect', id: 'main', changes: { codex: false } });
  assert.deepEqual(api.queue.pending.map(r => r.proposalId), [second.proposalId]);
  assert.equal((await api.decide(second.proposalId, false)).status, 'rejected');
  assert.equal(api.calls[0].agent, 'droid');
  assert.deepEqual(changes, []);
});

test('pending count, desktop rejection and client pause/revoke are enforced separately', async () => {
  const { ctx, settings, api, call, write, changes } = fixture();
  const invoke = ctx.invoke;
  ctx.invoke = async (cmd, p) => {
    if (cmd !== 'mcp_control') return invoke(cmd, p);
    const { change } = p;
    return { paused: !!change.paused, profiles: settings.profiles.filter((prof) => prof.id !== change.id) };
  };
  const add = (i, profile) =>
    call('create_session', write('create_session', choices.create_session, 'i' + i), profile);
  const first = (await add(0, 'main')).data;
  assert.equal((await api.decide(first.proposalId, false)).status, 'rejected');
  assert.equal((await add(0, 'main')).data.status, 'rejected');
  for (let i = 1; i <= 12; i++) assert.equal((await add(i, 'main')).data.status, 'pending');
  assert.equal((await add(13, 'main')).error.code, 'QUEUE_FULL');
  assert.equal((await add(1, 'second')).data.status, 'pending');
  assert.equal(api.queue.pending.length, 13);
  await api.change({ type: 'revoke', id: 'main' });
  assert.equal(api.queue.pending.length, 1);
  assert.equal((await call('get_capabilities')).error.code, 'ACCESS_DENIED');
  await api.change({ type: 'pause', paused: true });
  assert.equal(api.queue.pending.length, 0);
  assert.equal(api.queue.plans.size, 0);
  assert.equal(ctx.records[0].status, 'cancelled');
  assert.deepEqual(changes, []);
});

test('resource pagination pins the grant and the visible inventory and keeps large documents pageable', async () => {
  const { state, docs, rpc, call } = fixture();
  for (let i = 1; i <= 55; i++)
    state.cards.push({ id: 'more' + i, title: 'More #' + i, kind: 'markdown', ws: w.path, x: 0, y: 400 + i * 240 });
  const first = (await rpc('resources/list')).result;
  assert.equal(first.resources.length, 50);
  const params = { cursor: first.nextCursor };
  assert.equal((await rpc('resources/list', params)).result.resources.length, 8);
  assert.equal((await rpc('resources/list', params, 'viewer')).error.code, -32602);
  state.cards.pop();
  assert.equal((await rpc('resources/list', params)).error.code, -32602);
  const uri = first.resources.find((r) => r.uri.endsWith('/md1')).uri;
  docs.set('md1', '🍀'.repeat(33000));
  assert.equal((await rpc('resources/read', { uri })).error.code, -32602);
  const page = (await call('get_consensus', { ...ids, consensusId: 'md1' })).data;
  assert.equal(page.totalCharacters, 33000);
  assert.equal(page.nextOffset, 8000);
});

test('a grant change during an asynchronous read prevents release of the response body', async () => {
  const { ctx, settings, call, api } = fixture();
  const invoke = ctx.invoke;
  ctx.invoke = async (...args) => {
    const result = await invoke(...args);
    settings.profiles = [];
    return result;
  };
  const response = await call('get_consensus', { ...ids, consensusId: 'md1' });
  assert.equal(response.error.code, 'ACCESS_DENIED');
  assert.doesNotMatch(JSON.stringify([response, api.calls]), /规则|不要误发/);
});

test('display names resolve duplicate sessions, stay stable across moves and never expand a single-card grant', async () => {
  const { call, api, state, write } = fixture();
  state.cards[1].title = base.title;
  const first = await call('get_canvas', ids);
  assert.equal(first.data.cards.find((c) => c.id === 'c2').displayTitle, '#2 API');
  state.cards[1].x = -500;
  const match = (await call('list_sessions', { ...ids, query: '#2 api' })).data.sessions;
  assert.equal(match.length, 1);
  assert.equal(match[0].sessionId, 'c2');
  assert.equal(match[0].title, 'API');
  assert.equal((await call('get_session', target, 'own')).data.displayTitle, 'API');
  const input = write('send_message', { sessionId: 'c2', message: 'Check only this card' });
  const { proposalId } = (await call('send_message', input)).data;
  const plan = api.queue.plans.get(proposalId);
  assert.match(plan.preview[0].title, /#2 API/);
  assert.equal(plan.send.target.id, 'c2');
  assert.equal(plan.send.target.text, input.message);
});

for (const file of ['MCP.md', 'MCP.zh-CN.md']) {
  test(file + ' covers every tool and its read and proposal examples run with real IDs', async () => {
    const { readFileSync } = await import('node:fs');
    const guide = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    for (const t of catalog) assert.ok(guide.includes('`' + t.name + '`'), t.name + ' missing in ' + file);
    const examples = Array.from(guide.matchAll(/```json\n([\s\S]*?)\n```/g), ([, json]) => JSON.parse(json));
    const { api, write, call, changes, state } = fixture();
    state.cards[0].completedAt = 1000;
    state.cards[1].status = 'waiting';
    for (const [filter, id] of [['unread', 'c1'], ['needsAttention', 'c2']]) {
      const query = examples.find((example) => example[filter]);
      assert.ok(query, filter);
      const result = await call('list_sessions', { ...query, ...ids }, 'viewer');
      assert.deepEqual(result.data.sessions.map((s) => s.sessionId), [id]);
    }
    const body = examples.find((example) => example.operations);
    assert.ok(body, 'propose_changes');
    const payload = { ...body, ...write('propose_changes', {}, body.requestId) };
    const proposal = await call('propose_changes', payload);
    assert.equal(proposal.data?.status, 'pending', JSON.stringify(proposal));
    assert.equal(proposal.data.effects.length, 7);
    assert.deepEqual(changes, []);
    const { aliases, delivery } = await api.decide(proposal.data.proposalId, true);
    assert.equal(delivery, 'draft_only');
    for (const id of [aliases.dev, aliases.qa])
      assert.deepEqual(state.cards.find((c) => c.id === id).consensus, [aliases.rules]);
    assert.deepEqual(changes, ['canvas']);
  });
}

test('scoped client configs preserve paths and keep the key out of arguments', async () => {
  const { clientConfig } = await import('../src/mcp/config.js');
  const s = {
    command: '/Applications/我的 "Vim Canvas".app/MacOS/vim-canvas',
    home: "/Users/test/Vim Canvas'目录",
  };
  const key = 'fixture-only';
  const config = JSON.parse(clientConfig(s, key)).mcpServers.vim_canvas;
  assert.deepEqual(config, {
    command: s.command,
    args: ['--mcp'],
    env: { VIM_CANVAS_HOME: s.home, VIM_CANVAS_MCP_TOKEN: key },
  });
  assert.deepEqual(JSON.parse(clientConfig(s, key, 'stdio')), { type: 'stdio', ...config });
  const toml = clientConfig(s, key, 'codex');
  assert.equal(toml.split(key).length, 2);
  assert.ok(toml.includes('command = ' + JSON.stringify(s.command)));
  assert.ok(toml.includes('VIM_CANVAS_HOME = ' + JSON.stringify(s.home)));
  assert.throws(() => clientConfig(s, ''));
});
