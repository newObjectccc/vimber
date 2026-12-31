import { actionNames, pluginTool } from './catalog.js';
import { toolsFor, pluginCall } from './extensions.js';
import { definition, fail, invalid, plainObject, safeError, toolResult, validate } from './guards.js';
import { query } from './queries.js';
import { discover } from './discovery.js';
import { Proposals } from './proposals.js';

export function createService(ctx, settings, records = [], onChange = () => {}) {
  const queue = new Proposals(ctx, records, onChange);
  const calls = [];
  let changing = false;
  function authorize(profile, connection) {
    const client = settings.profiles.find((p) => p.id === profile);
    if (changing) fail('DESKTOP_BUSY');
    if (settings.paused || !client || !['session', 'reader', 'planner'].includes(client.role))
      fail('ACCESS_DENIED');
    if (!connection) return client; // Legacy/manual credential.
    const agent = Object.keys(client.connections || {}).find(id => client.connections[id] === connection);
    if (!agent) fail('ACCESS_DENIED');
    return { ...client, connection, agent };
  }
  function log(profile, method, status, grant) {
    const source = grant?.connection ? { connection: grant.connection, agent: grant.agent } : {};
    calls.unshift({ at: Date.now(), profile, method, status, ...source });
    if (calls.length > 80) calls.length = 80;
    onChange();
  }
  async function call(grant, name, args) {
    const tool = toolsFor(ctx,grant).find((t) => t.name === name);
    if (!tool) fail('ACCESS_DENIED');
    validate(tool, args);
    if (pluginTool(name)) return pluginCall(ctx,grant,name,args,() => authorize(grant.id, grant.connection));
    if (actionNames.includes(name)) return queue.submit(grant, name, args, () => authorize(grant.id, grant.connection));
    if (name === 'cancel_proposal') return queue.decline(grant, args.proposalId);
    if (name === 'get_proposal' || name === 'list_proposals') return queue.read(grant, name, args);
    queue.expire();
    return query(ctx, grant, name, args, queue.owned(grant));
  }
  async function dispatch({ profile, method, params = {}, connection }) {
    const invoking = method === 'tools/call';
    const tool = invoking && definition(params?.name);
    // Only registry names enter the activity view. Neither raw argument
    // values, client-supplied labels nor text responses are recorded.
    const event = tool?.name || (invoking ? 'unknown_tool' : method);
    let grant;
    try {
      grant = authorize(profile, connection);
      if (!plainObject(params)) invalid('params', 'Parameters must be an object.');
      if (invoking && !tool) invalid('name', 'Unknown tool. Use tools/list for the current grant.');
      if (ctx.rt.mcpBusy) fail('DESKTOP_BUSY');
      let result;
      if (method === 'tools/list') {
        if (params.cursor !== undefined) invalid('cursor', 'All available tools fit on one page. Omit cursor.');
        result = { tools: toolsFor(ctx,grant) };
      } else if (invoking) {
        result = toolResult(await call(grant, params.name, params.arguments === undefined ? {} : params.arguments));
      } else {
        result = await discover(ctx, grant, method, params, queue.owned(grant));
      }
      authorize(profile, connection);
      log(profile, event, 'OK', grant);
      return { result };
    } catch (e) {
      const err = safeError(e);
      log(profile, event, err.code, grant);
      if (tool) return { result: toolResult(err.response()) };
      return {
        error: {
          code: method === 'resources/read' && err.code === 'CONSENSUS_UNAVAILABLE' ? -32002 : -32602,
          message: err.message + ' ' + err.next,
          data: err.response(),
        },
      };
    }
  }
  async function change(change) {
    if (changing || queue.writing) fail('DESKTOP_BUSY');
    changing = true;
    try {
      const { issued, result, ...newSettings } = await ctx.invoke('mcp_control', { change });
      const before = settings.profiles.find(p => p.id === change.id)?.connections || {};
      Object.assign(settings, newSettings);
      const after = settings.profiles.find(p => p.id === change.id)?.connections || {};
      const removed = Object.keys(before).filter(id => before[id] !== after[id]);
      if (change.type === 'revoke' || change.paused || removed.length) {
        if (change.type === 'connect') {
          for (const id of removed) queue.revoke(change.id, before[id]);
        } else queue.revoke(change.id);
        // Grant revocation has already succeeded. Old pending receipts
        // expire on restart even if this best-effort journal update fails.
        await queue.save().catch(() => {});
      }
      return result ?? issued;
    } finally {
      changing = false;
      onChange();
    }
  }
  async function decide(id, yes) {
    const record = queue.records.find((r) => r.proposalId === id);
    if (!record) fail('PROPOSAL_UNAVAILABLE');
    const grant = authorize(record.profile, record.connection);
    if (grant.role !== 'planner') fail('ACCESS_DENIED');
    const result = yes
      ? await queue.approve(grant, id, () => authorize(grant.id, grant.connection))
      : await queue.decline(grant, id, 'rejected');
    log(grant.id, record.tool, result.data.status, grant);
    return result.data;
  }
  return { settings, dispatch, queue, calls, change, decide, tools: grant => toolsFor(ctx,grant) };
}
