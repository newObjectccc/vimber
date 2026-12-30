// Optional integration probe. Supply the official TypeScript SDK via NODE_PATH.
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const assert = require('node:assert/strict');
(async () => {
  const transport = new StdioClientTransport({
    command: process.argv[2],
    args: ['--mcp'],
    env: {
      HOME: process.env.HOME,
      VIM_CANVAS_HOME: process.env.VIM_CANVAS_HOME,
      VIM_CANVAS_MCP_TOKEN: process.env.VIM_CANVAS_MCP_TOKEN,
    },
  });
  const client = new Client({ name: 'vim-canvas-sdk-probe', version: '1.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 28);
    assert.equal(tools.find(t => t.name === 'send_message').annotations.idempotentHint, false);
    const [{ resources }, { prompts }, caps, workspaces] = await Promise.all([
      client.listResources(),
      client.listPrompts(),
      client.callTool({ name: 'get_capabilities', arguments: {} }),
      client.callTool({ name: 'list_workspaces', arguments: {} }),
    ]);
    assert.equal(resources.length, 1);
    assert.equal(prompts.length, 3);
    assert.equal(caps.structuredContent.data.role, 'planner');
    const w = workspaces.structuredContent.data.workspaces[0];
    assert.equal(w.name, 'atlas');
    const snapshot = await client.callTool({ name: 'get_canvas', arguments: { workspaceId: w.workspaceId } });
    assert.equal(snapshot.structuredContent.data.cards.length, 2);
    const query = { workspaceId: w.workspaceId, needsAttention: false, unread: false, limit: 1 };
    const first = await client.callTool({ name: 'list_sessions', arguments: query });
    const { listRevision, nextOffset, sessions } = first.structuredContent.data;
    assert.ok(listRevision && nextOffset === 1);
    assert.equal(sessions[0].attentionReason, null);
    const page = await client.callTool({
      name: 'list_sessions',
      arguments: { ...query, listRevision, offset: nextOffset },
    });
    assert.notEqual(page.structuredContent.data.sessions[0].sessionId, sessions[0].sessionId);
    const bad = await client.callTool({
      name: 'get_session',
      arguments: { workspaceId: w.workspaceId, sessionId: 'missing' },
    });
    assert.equal(bad.isError, true);
    assert.equal(bad.structuredContent.error.code, 'SESSION_UNAVAILABLE');
    console.log(
      'PASS official SDK discovery, concurrent resources/prompts, validated outputs and actionable errors'
    );
  } finally {
    await client.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
