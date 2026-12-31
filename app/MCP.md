# Connect an MCP client to Vimber

[简体中文](MCP.zh-CN.md) · [Desktop guide](README.md) · [Work Station sources](plugins/SOURCES.md)

Keep Vimber running. From the canvas or sidebar press `Space M` (uppercase), type `:mcp` or choose **MCP** in the bottom bar. Press `1` to see clients if the panel opens on a pending review.

## Connect local CLIs

1. Put the app in its permanent location and add a project. For an existing grant, select it with `j` or `k` and press `c`. For a new grant, press `n` and check the project directory. The name is optional. The default grants read-only access to the current project without conversation text or Work Station. Choose a card for single-session access. Changes require a proposal grant and desktop approval. Press `Ctrl Enter` or `⌘ Enter` to create the grant.
2. Check the names and personal file paths. Use `Space` to select trusted CLIs, or `a` to select all available entries. Nothing is preselected for a new grant. **Apply changes** (`Ctrl Enter` or `⌘ Enter`) writes one `vim_canvas` server per selected CLI. `r` rescans after installing another CLI.
3. Open a new session or reconnect in the CLI. Honor any trust or tool approval prompts. **Configured** means the file is ready. Ask the CLI to call `get_capabilities` and check **Log** (`4`) for its name and result. A CLI can list the server while blocking calls in an untrusted project.
4. Ask a project reader which sessions need attention, or ask a planner to propose two cards and a shared release checklist for review. Each managed CLI has a separate key and can only query or withdraw its own proposals. All sessions using that CLI's personal configuration share the chosen scope.

### Personal files

| CLI | Default location under the home directory |
| --- | --- |
| Codex, Grok | `.codex/config.toml`, `.grok/config.toml` |
| Claude Code, Droid, Pi | `.claude.json`, `.factory/mcp.json`, `.pi/agent/mcp.json` |
| Kimi Code, GitHub Copilot, Cursor Agent | `.kimi-code/mcp.json`, `.copilot/mcp-config.json`, `.cursor/mcp.json` |
| OpenCode, MiMo Code | `.config/opencode/opencode.json`, `.config/mimocode/mimocode.json` (also existing `.jsonc`) |
| Devin, Crush | `.config/devin/mcp_config.json`, `.config/crush/crush.json` |
| Gemini CLI, Qwen Code, ZCode | `.gemini/settings.json`, `.qwen/settings.json`, `.zcode/cli/config.json` |

Check the path displayed by Vimber when using a custom home directory. DeepSeek Harness, Aider and unknown executables have no automatic setup. For other stdio clients, choose **Manual setup** (`m`) immediately after creating a grant and copy JSON, Codex TOML or a single server with `c`. Only the masked preview is shown. The copied secret is available once during setup. Keep it out of projects, screenshots, chat and logs. Revoke a lost manual key and create a fresh grant.

- Vimber supplies the stdio server via its own executable and `--mcp`. Managed credentials go directly into personal files with mode `0600`. Vimber skips links, unsafe paths, Git repositories and conflicting entries. Review each row after applying a batch. An existing manual `vim_canvas` entry stays untouched.
- Each CLI can use one managed grant at a time. To switch, uncheck it under the old grant, apply, then connect under the new one. After moving Vimber, use **Repair** and apply on missing or moved entries. This rotates the affected credential. Reconnect the CLI.
- **Pause all** stops access and cancels pending proposals. Disconnecting one CLI invalidates its key. Revoking a grant invalidates all its keys. Vimber removes only unchanged entries it created. Check any leftovers manually.

### Keyboard

| Where | Keys |
| --- | --- |
| Panel | `1`–`4` or `h l` switch tabs. `j k` or arrows move between rows. `g G` jump to first or last. |
| Controls | `Tab` / `Shift Tab` move focus. `Enter` / `Space` activate. `Esc` cancels, goes back or closes. Text entry and native selectors keep their own keys. |
| Clients | `n` new, `c` connect, `t` tools, `p` pause or resume, `d` revoke. Pause and revoke open on the safe action. |
| Review | `y` / `x` focus approval or rejection. Only `Enter` or `Space` on that control confirms. |
| Tools and log | `f` focuses the tool filter. `Enter` expands a row. Use `Page Up` / `Page Down` or `Ctrl u` / `Ctrl d` to scroll. |

## Scope and visibility

A workspace is a project directory. Each proposal targets one project. Coordinates are local to that project. Use the sidebar eye to hide or show a project, Option-click to isolate it or `:showall` to restore the full view. Hiding pauses access to project contents and expires pending proposals. Authorized project names, visibility and the client's receipts remain available. Local processes, links, drafts and folders are retained.

A session grant covers the chosen card and its currently linked, saved Markdown. Unlinking or archiving removes access going forward. Project grants cover all shared documents in scope, including unlinked ones. Copies already delivered cannot be recalled. Personal notes, archives, draft bodies, raw terminals, native CLI IDs and absolute project paths are excluded. Titles and allowed messages can still contain sensitive information. MCP permissions do not control independent filesystem access by local programs.

## Client workflow

- Call `get_capabilities({})`, then `tools/list` for effective tools, schemas and constraints. Results include `structuredContent` and JSON text. Success carries `{ok:true,data,next}`. Check `isError`, the result and the suggested next step.
- For project access call `list_workspaces` and `get_canvas`. For session access use the granted IDs. Treat `displayTitle` as a label with a changeable duplicate number. Always choose targets by returned IDs.
- Lists default to 25 items and allow 100. Use `nextOffset`. Keep the canvas `revision` on later pages. Body pages default to 8,000 Unicode code points and allow 16,000. Retain `documentRevision` or `turnRevision` across pages.
- Send `workspaceId`, `revision` and a unique 1–80 character `requestId` with a change. After a lost reply, look up that ID using `list_proposals`. An identical request can retrieve the existing receipt while retained. Reusing the ID for different arguments is rejected.
- On `pending`, wait for desktop review. Check `get_proposal` for status, reason, delivery and new IDs after the user acts. Avoid repeated polling. A successful tool call can still describe a rejected or unexecuted proposal.

### Unread replies and sessions needing attention

Ask a project reader to list unread replies with completion times, then list all sessions needing human input and explain why. In `get_progress` and the progress resource, `unread` counts sessions with an unread reply and `attentionTotal` counts sessions needing attention. These sets can overlap. A working session can have an unread answer from a previous turn and a pending question. `pendingApprovals` counts only this client's proposals in this project.

`attention` previews up to 20 sessions. If `moreAttention` is positive, fetch the full queue from the start. Use these as separate `list_sessions` calls with the project ID from `list_workspaces`.

```json
{ "workspaceId": "PROJECT_ID", "needsAttention": true }
```

```json
{ "workspaceId": "PROJECT_ID", "unread": true }
```

- Filters combine with AND. Pass `false` to exclude a state. You can also match a title, status or the exact `agent` ID on an existing session, including custom CLIs. Launch permissions are unchanged.
- When `list_sessions` or `list_turns` has more pages, pass `nextOffset` as `offset`, keeping the same filters and `listRevision`. On `LIST_CHANGED`, discard earlier pages and restart at offset 0 without `listRevision`. Offsets alone still work but cannot detect changes in membership or order. A list revision neither freezes live status nor authorizes a canvas change.
- `get_session`, session lists, canvas session cards and attention previews include booleans `unread` and `needsAttention`. When known, `completedAt` is the latest turn completion in Unix milliseconds. It can predate the current turn. Omit estimates based on terminal `lastActivity`.
- `attentionReason` is the primary reason, one of `pending_questions`, `waiting`, `blocked`, `error`, `nonzero_exit` or `delivery_uncertain`. It is `null` when no action is needed. Use `nextAction` to guide the user. Never automatically repeat an uncertain delivery.
- MCP reads and desktop jumps with `]u` or `[u` leave replies unread. Opening the reply with `Enter` or successfully attaching with `i` on the desktop clears that session's marker. Reading times remain private.

## Canvas tools

| Scope | Tools | Use |
| --- | --- | --- |
| All | `get_capabilities`, `get_session` | Effective permissions, CLI availability, turn state, draft presence and shared document delivery |
| All | `list_consensus`, `get_consensus` | Allowed documents and saved Markdown by revision |
| Project | `list_workspaces`, `get_canvas` | IDs, visibility, revisions, cards, groups, membership, coordinates and links |
| Project | `list_sessions`, `get_progress` | Count unread and attention items and this client's pending proposals. Filter by title, agent, status, unread and attention. |
| Project | `list_turns` | Verified metadata, newest first. Use only complete cut points. |
| Extra grant | `get_turn` | User and assistant text for a completed turn, excluding tool logs and approval prompts |
| Proposal | `create_session`, `rename_session` | Create a pending card with an optional draft, or change its canvas title |
| Proposal | `create_consensus`, `update_consensus` | Create Markdown, or replace an existing document after reading it and closing the canvas editor. Supply its revision. |
| Proposal | `link_consensus`, `unlink_consensus` | Change delivery on future prompts. Works with Codex, Claude Code, Pi, Droid, Qwen, Copilot, OpenCode and MiMo, and with Kimi, Gemini and ZCode after the user adds a hook. Grok and some others are [not supported yet](README.md#clis-that-support-shared-context). |
| Proposal | `group_cards`, `ungroup_cards` | Preserve positions. Select complete existing groups. Handle personal notes on the desktop. |
| Proposal | `arrange_canvas`, `place_cards` | Auto-arrange by columns or specify top-left positions. Swaps are allowed, collisions are rejected. |
| Proposal | `propose_changes` | Up to 24 compatible steps in one project. Sending, forking and replacing existing files require separate review. |
| Proposal | `send_message` | Send once to a verified idle prompt or launch an empty pending card with the message. Login, trust and approvals stay with the user. |
| Proposal | `fork_session` | Create a pending independent session in the same folder. Use visible text for Codex, Claude and Pi or a handoff draft for Droid and Grok Build. |
| Proposal | `dispatch_task`, `request_review` | Choose `draft` or `start`. A review specifies source, criteria and evidence and shares the original folder. Read-only instructions do not change OS permissions. |
| Proposal | `list_proposals`, `get_proposal`, `cancel_proposal` | Only the client's own proposals, receipts and pending cancellations. Approval is desktop-only. |

Reading a missing or unlinked resource with `resources/read` returns `-32602` under MCP `2026-07-28` and `-32002` under earlier supported versions. Neither reply includes resource contents. Refresh `resources/list` to check access.

### Example batch

Replace the IDs and call `propose_changes`. The aliases refer to earlier operations in this proposal.

```json
{
  "workspaceId": "REPLACE-WITH-WORKSPACE-ID",
  "revision": "REPLACE-WITH-CANVAS-REVISION",
  "requestId": "release-qa-01",
  "operations": [
    { "op": "create_session", "agent": "codex", "title": "Implement the API", "alias": "dev" },
    { "op": "create_session", "agent": "pi", "title": "Check regressions", "alias": "qa" },
    { "op": "create_consensus", "markdown": "# Release checklist\n\nKeep a rollback plan.", "alias": "rules" },
    { "op": "link_consensus", "sessionId": "$dev", "consensusId": "$rules" },
    { "op": "link_consensus", "sessionId": "$qa", "consensusId": "$rules" },
    { "op": "group_cards", "cardIds": ["$dev", "$qa", "$rules"], "name": "Release QA" },
    { "op": "arrange_canvas", "cardIds": ["$dev", "$qa", "$rules"], "columns": 2 }
  ]
}
```

After approval read real IDs from `aliases`. In `get_session.consensusDelivery`, `supplied` indicates complete text and `excerpt` an excerpt. OpenCode and MiMo read the files themselves and send no receipt: `live` means they read the full text on every prompt, `on_demand` that a long document is only offered as a command. `inactive`, `next_prompt`, `check_hooks`, `restart_required`, `setup_required` and `reopen_required` come with a next step. Inspect them before assuming the CLI has the latest document.

### Receipts and recovery

Canvas proposals deduplicate only while the receipt is retained. Write tools set `idempotentHint` to `false`. If a reply is lost, look up the original `requestId` with `list_proposals`. A missing receipt can mean the request is still in flight or the record was evicted. Verify the canvas, file or original terminal and never automatically resubmit. Check Work Station suggestions in Work Station itself.

| Result | Next step |
| --- | --- |
| `pending` or `applying` | Wait for review or execution. Query the same receipt. Cancelling transport alone may leave the proposal pending. Confirm `cancelled` or reject it on the desktop. |
| `applied` | Read the new canvas. `draft_only` leaves the session pending, `launched` created the process and `submitted` sent input to an existing CLI. Verify the task separately. |
| `uncertain` | Inspect the original terminal, files and canvas before doing anything else. Never resend automatically. Use `:checked` on the desktop after verifying. |
| `rejected`, `cancelled`, `expired` or `failed` | Respect the decision. Read `reason` and `next` and obtain a fresh intent before retrying. |
| `WORKSPACE_HIDDEN` or `ACCESS_DENIED` | Check visibility and scope. Use granted IDs only. |
| `CANVAS_CHANGED`, `DOCUMENT_CHANGED` or `TURN_CHANGED` | Reread the snapshot, preserve local edits and plan again with a new request ID. |
| `DRAFT_PRESENT`, `SESSION_BUSY`, `SESSION_CHANGED` or `DELIVERY_REFUSED` | Inspect the original card, draft, terminal and prompt. Leave questions to the user. |
| `APP_OFFLINE` or `CREDENTIAL_MISSING` | Verify the data directory, pause state, app location and configuration. Reconnect. |
| `SAVE_FAILED` or `DOCUMENT_WRITE_FAILED` | Check free space and folder permissions, then inspect the receipt, canvas and file. |

One client may have 12 pending proposals and one desktop 24. Proposals expire after 15 minutes or on restart. Interrupted applications require review. Hiding a project, revoking a client or pausing expires affected proposals. Compare current and proposed layouts in the desktop review. Check card IDs, duplicate numbers, working directories, exact input and affected linked sessions.

## Local records

The default directory is `~/.vim-canvas/`, overridable with `VIM_CANVAS_HOME`. `mcp-clients.json` stores scopes and credential digests. `mcp-receipts.json` retains the latest 200 receipts, with names, identifiers, argument fingerprints, times and outcomes. Review bodies stay in memory. Accepted drafts and layout use `state.json`, documents use `consensus/` and forks follow the [desktop storage rules](README.md#forks). The current run keeps up to 80 recent call summaries. Protect these private local files. Their content has no extra encryption at rest.

Each `--mcp` request is one line of UTF-8 JSON up to 256 KiB. Reading Markdown allows up to 256 KiB. Parameter limits also apply to edits. Launch text may be visible in process arguments, so keep secrets out. Undo cannot recall messages, external effects or replaced disk content. Visibility, terminal keys, stop, deletion and grants remain desktop actions.

## Work Station

Choose one visible project, connection, account and team or group for a reader or planner. Work Station access is opt-in. UI filters do not extend permissions. Disabling the driver, hiding the project or switching accounts affects availability. Existing clients do not gain new tools automatically.

- Start `workstation_list_changes` without a cursor. While `hasMore` is true, pass `nextCursor` back as `cursor` to read the rest of the snapshot. Keep the final cursor for incremental reads, separately for each authorized scope. Treat it as opaque. Multiple changes to one task can coalesce.
- On `WORKSTATION_CHANGED` during pagination, discard the partial result and rebuild the baseline without a cursor. Do not treat the whole baseline as new notifications. If progress could not be saved, keep the last successful cursor and retry after storage is available.
- `workstation_get_issue` accepts a version. Request `commentOffset:0` explicitly for discussion and continue with `nextOffset`.
- `workstation_get_run` returns linked work and sessions in the selected project.
- `workstation_propose` lets planners submit a reason, issue version and unique request ID. An identical replay returns the original suggestion. A user reviews it in Work Station. Proposals cannot dispatch automatically.

Source credentials, raw attachment URLs and remote writes are excluded. Treat external text as untrusted. Press `Space w` then `w` for the built-in on-call workflow. Use `t` to preview and Enter to configure it without issuing an MCP credential. Older Linear grants stay scoped to Linear. Grant [other sources](plugins/SOURCES.md) separately.

## Test from the app directory

Use isolated test profiles and a local E2E build. Keep this binary out of releases.

```sh
npm test
npm run build
(cd src-tauri && cargo test --release --lib --locked --features e2e,tauri/custom-protocol)
(cd src-tauri && cargo build --release --locked --features e2e,tauri/custom-protocol)
python3 -B test/mcp/run.py --output "$(mktemp -d)"
python3 -B test/mcp/run.py --keyboard --output "$(mktemp -d)"
# With Codex and Claude Code installed, test automatically configured clients against a local model fixture.
python3 -B test/mcp/run.py --keyboard --hosts codex claude --output "$(mktemp -d)"
```

See the [tool catalog](src/mcp/catalog.js), [service](src/mcp/service.js) and [stdio transport](src-tauri/src/mcp/stdio.rs).
