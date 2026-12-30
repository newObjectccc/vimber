import Ajv from 'ajv';
import nacl from 'tweetnacl';
import { builtinAgents } from '../agent-status.js';
import { catalog, batchNames, pluginTool } from './catalog.js';
import { shownPaths } from '../visibility.js';
import { isConsensus, supported } from '../consensus.js';

export const limits = Object.freeze({ operations: 24, pending: 12, expiresSeconds: 900, retainedReceipts: 200 });
const problems = {
  WORKSTATION_CHANGED: ['The issue, run or change cursor is stale.', 'Read workstation_list_changes again without a cursor. Do not replay a prior suggestion.'],
  WORKSTATION_UNAVAILABLE: ['Work Station could not read or save the requested data.', 'Check the connected account and Work Station state in Vimber.'],

  ACCESS_DENIED: [
    'This grant cannot use that tool or project.',
    'Use get_capabilities. Ask the user to check the desktop grant.',
  ],
  WORKSPACE_HIDDEN: [
    'The granted project is hidden.',
    'Ask the user to show the project with the sidebar eye. Then read it again.',
  ],
  SESSION_UNAVAILABLE: [
    'Session is missing, archived or outside this grant.',
    'Use get_capabilities or list_sessions. Never guess IDs.',
  ],
  CONSENSUS_UNAVAILABLE: [
    'No readable document matches this ID. It may be unlinked.',
    'Refresh list_consensus. Ask the user to check the link.',
  ],
  DOCUMENT_UNAVAILABLE: [
    'Saved Markdown cannot be read.',
    'Restore the file from :mdpath or ask the user to check the document.',
  ],
  DOCUMENT_TOO_LARGE: [
    'The saved document exceeds 256 KiB.',
    'Ask the user to split the file in nvim. No text was silently truncated.',
  ],
  INVALID_MARKDOWN: [
    'Expected plain, non-empty UTF-8 Markdown.',
    'Use a heading and text without NUL or terminal control characters.',
  ],
  DOCUMENT_CHANGED: [
    'The saved document has changed.',
    'Read get_consensus again from offset 0 and reconcile the changes. Use a new requestId.',
  ],
  EDITOR_OPEN: [
    'The document editor is open or cannot be checked.',
    'Ask the user to save and close the canvas nvim editor. Read get_consensus again.',
  ],
  DOCUMENT_WRITE_FAILED: [
    'The document could not be written.',
    'Check storage space and permissions in the app data directory. Re-read the document.',
  ],
  CANVAS_CHANGED: [
    'The project changed after the snapshot.',
    'Read get_canvas again. Rebuild the proposal with its revision and a new requestId.',
  ],
  LIST_CHANGED: [
    'The matching entries or their order changed between pages.',
    'Discard previous pages. Restart at offset 0 with the same filters and no listRevision.',
  ],
  SESSION_CHANGED: [
    'The target conversation or its input has changed.',
    'Check get_session and review the original terminal. Do not send blindly.',
  ],
  SESSION_BUSY: [
    'The target cannot receive a message safely.',
    'Use get_session. Wait for idle or ask the user to resolve the original terminal first.',
  ],
  DRAFT_PRESENT: [
    'The target already contains a draft or an external edit.',
    'Ask the user to finish or clear their draft. No text was overwritten.',
  ],
  DELIVERY_UNCERTAIN: [
    'The previous submission may already have reached the CLI.',
    'Do not retry. Ask the user to inspect the original session and :checked in Vimber.',
  ],
  DELIVERY_REFUSED: [
    'CLI input or ownership could not be verified. No new submission was confirmed.',
    'Inspect the session, clear any partial text and re-read get_session before a new request.',
  ],
  UNSAFE_MESSAGE: [
    'Expected plain text without terminal commands or control characters.',
    'Start with a sentence, not / ! @ > or a command flag. Use the original terminal for commands.',
  ],
  AGENT_UNAVAILABLE: [
    'The requested built-in agent is unavailable.',
    'Use get_capabilities to choose an installed CLI or install it and reopen the desktop.',
  ],
  HISTORY_UNAVAILABLE: [
    'No verified local conversation is available for this card.',
    'Check get_session. Complete a turn in the original CLI and retry list_turns.',
  ],
  TURN_CHANGED: [
    'The selected turn is missing, incomplete or has changed.',
    'Read list_turns and choose a complete turnRevision.',
  ],
  FORK_FAILED: [
    'The verified history could not be forked.',
    'Check agent availability and list_turns. Use the desktop fork dialog to inspect the source.',
  ],
  NO_CHANGE: [
    'This edit would not change the project.',
    'Read the current state. If it already matches the goal, stop.',
  ],
  GROUP_INCOMPLETE: [
    'This edit includes only part of a group or contains a private member.',
    'Choose all visible and folded members from get_canvas, or adjust the group on the desktop.',
  ],
  POSITION_OCCUPIED: [
    'One or more positions overlap a card or reserved area.',
    'Use get_canvas dimensions and gap. Try arrange_canvas to find space automatically.',
  ],
  REQUEST_ID_CONFLICT: [
    'This requestId was used with different input.',
    'Check list_proposals for the original result. Use a new requestId only for a different intent.',
  ],
  PROPOSAL_UNAVAILABLE: [
    'No retained proposal matches this client and ID.',
    'Use list_proposals for this client and verify the canvas before proposing changes.',
  ],
  PROPOSAL_FINAL: [
    'This proposal has already left the pending state.',
    'Read get_proposal. Cancellation cannot reverse an approved effect.',
  ],
  QUEUE_FULL: [
    'The pending proposal limit was reached.',
    'Use list_proposals to cancel obsolete items or ask the user to review the queue.',
  ],
  EXPIRED: [
    'The proposal expired or the app restarted.',
    'Re-read the project before creating a new proposal with a new requestId.',
  ],
  SAVE_FAILED: [
    'The desktop could not save this change.',
    'Check disk space and permissions. Inspect :mcp and re-read the project before retrying.',
  ],
  INTERRUPTED: [
    'The app restarted before saving the outcome.',
    'Do not retry. Ask the user to verify the terminal, canvas and files.',
  ],
  DESKTOP_BUSY: [
    'The desktop is completing another operation.',
    'Wait for it to finish. For a proposal, check list_proposals with the original requestId before retrying.',
    true,
  ],
  INTERNAL_ERROR: [
    'The desktop could not complete the operation.',
    'Check :mcp and list_proposals. Verify the project before retrying.',
  ],
};
export class Fault extends Error {
  constructor(code, options = {}) {
    const [message, next, retryable = false] = problems[code] || problems.INTERNAL_ERROR;
    super(options.message || message);
    this.code = code;
    this.next = options.next || next;
    this.retryable = retryable;
    this.field = options.field;
    this.operation = options.operation;
  }
  response() {
    const { code, message, field, operation, retryable, next } = this;
    return {
      ok: false,
      error: { code, message, retryable, ...(field && { field }), ...(operation && { operation }) },
      next,
    };
  }
}
export function fail(code, options) {
  throw new Fault(code, options);
}
export function invalid(field, message, next = 'Correct this field using tools/list, then retry.') {
  fail('INVALID_ARGUMENT', { field, message, next });
}
export const safeError = (e, fallback = 'INTERNAL_ERROR') =>
  e instanceof Fault ? e : new Fault(typeof e === 'string' && Object.hasOwn(problems, e) ? e : fallback);
export const success = (data, next) => ({ ok: true, data, next });
export const toolResult = (body) => ({
  content: [{ type: 'text', text: JSON.stringify(body) }],
  structuredContent: body,
  isError: !body.ok,
});
export const plainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ajv = new Ajv({ strict: true, ownProperties: true, allErrors: false });
const validators = new Map();
export function validate(def, args) {
  if (!validators.has(def.name)) validators.set(def.name, ajv.compile(def.inputSchema));
  const check = validators.get(def.name);
  if (check(args)) return;
  let problem = check.errors[0];
  const index = problem.instancePath.match(/^\/operations\/(\d+)/)?.[1];
  if (index !== undefined) {
    const branch = batchNames.indexOf(args.operations[index]?.op);
    if (branch < 0)
      fail('INVALID_ARGUMENT', {
        field: 'operations[' + index + '].op',
        operation: Number(index) + 1,
        message: 'Unknown operation.',
        next: 'Choose an operation from ' + batchNames.join(', ') + '.',
      });
    problem = check.errors.find((e) => e.schemaPath.includes('/oneOf/' + branch + '/')) || problem;
  }
  const { instancePath, params, message } = problem;
  const path = instancePath.slice(1).replaceAll('/', '.');
  const missing = params.missingProperty || params.additionalProperty;
  const field = [path, missing].filter(Boolean).join('.').slice(0, 120) || 'arguments';
  const values = params.allowedValues?.join(', ');
  const detail = params.additionalProperty ? 'is not accepted' : params.missingProperty ? 'is required' : message;
  fail('INVALID_ARGUMENT', {
    field,
    message: field + ' ' + detail + (values ? ' (' + values + ')' : '') + '.',
    next: 'Correct this field using tools/list, then retry.',
    ...(index !== undefined && { operation: Number(index) + 1 }),
  });
}

export const definition = (name) => catalog.find((d) => d.name === name) || pluginTool(name);
export function hash(value) {
  const json = JSON.stringify(value, (_, v) =>
    plainObject(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]])
        )
      : v
  );
  return Array.from(nacl.hash(new TextEncoder().encode(json)).slice(0, 24), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}
export function getWorkspace(ctx, grant, id) {
  const list = ctx.state.workspaces.filter((w) => w.mcpId === id);
  if (!id || !grant.projects.includes(id) || list.length !== 1) fail('ACCESS_DENIED');
  const w = list[0];
  if (!shownPaths(ctx.state).includes(w.path)) fail('WORKSPACE_HIDDEN');
  return w;
}
export function getSession(ctx, grant, w, id) {
  const found = ctx.state.cards.filter((c) => !c.kind && c.ws === w.path && c.id === id);
  if (found.length !== 1 || (grant.role === 'session' && grant.session !== id)) fail('SESSION_UNAVAILABLE');
  return found[0];
}
export function documents(ctx, grant, w, id) {
  const sid = grant.role === 'session' ? grant.session : id;
  if (grant.role === 'session' && (!sid || (id && id !== sid))) fail('SESSION_UNAVAILABLE');
  const c = sid && getSession(ctx, grant, w, sid);
  return ctx.state.cards.filter(
    (n) => n.ws === w.path && isConsensus(n) && (!c || (supported(c) && c.consensus?.includes(n.id)))
  );
}
export function getDocument(ctx, grant, w, id) {
  const docs = documents(ctx, grant, w).filter((n) => n.id === id);
  if (docs.length !== 1) fail('CONSENSUS_UNAVAILABLE');
  return docs[0];
}
export function revision(ctx, w) {
  const cards = ctx.state.cards
    .filter((c) => c.ws === w.path)
    .map((c) => [
      c.id,
      c.kind,
      c.agent,
      c.x,
      c.y,
      c.group,
      c.title,
      c.sid,
      c.startedAt,
      c.cwd,
      c.consensus,
      c.linkVersion,
      c.planned,
      c.deliveryPending,
      !!c.draft,
      c.stationRun,
      c.fork?.parent,
      c.reviewOf,
    ]);
  const groups = ctx.state.groups.filter((g) => g.ws === w.path);
  return 'canvas-' + hash([w.mcpId, cards, groups]);
}
export function checkRevision(ctx, w, expected) {
  if (revision(ctx, w) !== expected) fail('CANVAS_CHANGED');
}
export function slicePage(items, args, key, defaultLimit = 25) {
  const { offset = 0, limit = defaultLimit } = args;
  if (offset > items.length)
    invalid('offset', 'Offset is past the end. Restart at 0 or use the returned nextOffset.');
  return {
    [key]: items.slice(offset, offset + limit),
    total: items.length,
    ...(offset + limit < items.length && { nextOffset: offset + limit }),
  };
}
export const pageNext = (result, done) =>
  result.nextOffset == null
    ? done
    : 'Continue using offset ' + result.nextOffset + ' with the same filters and ' +
      (result.listRevision ? 'listRevision.' : 'any returned revision.');
export function textPage(text, args, key) {
  const result = slicePage(Array.from(text), args, key, 8000);
  return {
    [key]: result[key].join(''),
    totalCharacters: result.total,
    ...(result.nextOffset != null && { nextOffset: result.nextOffset }),
  };
}
export function requireAgent(ctx, agent) {
  if (!builtinAgents.includes(agent) || !ctx.agents().some((a) => a.id === agent && a.available && !a.command?.length))
    fail('AGENT_UNAVAILABLE');
}
export function cleanText(text, doc = false) {
  if (
    !text?.trim() ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text) ||
    /[\ud800-\udfff]/u.test(text)
  )
    fail(doc ? 'INVALID_MARKDOWN' : 'UNSAFE_MESSAGE');
  if (
    !doc &&
    (/^[/!@>]|^-(?! )/.test(text.trim()) || text.includes('\r') || new TextEncoder().encode(text).length > 65536)
  )
    fail('UNSAFE_MESSAGE');
  return text;
}
