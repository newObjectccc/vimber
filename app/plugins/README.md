# Build a plugin for Vimber

[简体中文](README.zh-CN.md) · [Desktop guide](../README.md)

| Goal | Start here |
| --- | --- |
| Bring tickets, mail or local tasks into Work Station | [Source API v1](SOURCES.md) |
| Write a custom interface, actions and preferences | [Standalone panels, API v2](PANELS.md) |
| Install, update, bundle or maintain a signed official driver | [Official drivers](DRIVERS.md) |
| Create a brief, a task list or a personal override | Use a JSON manifest as described below |

Vimber starts in English. Open **Settings → Language** for Simplified Chinese, or use `:language en` and `:language zh-CN`. The host and updated official drivers share this choice. Node utilities accept `VIMBER_LANGUAGE=zh-CN`. For a bilingual panel use an English manifest, optional `locales["zh-CN"]` and `ctx.language` in `render`. JSON names and imported records remain as the author or user wrote them.

## Try a view

Press `Space P` or enter `:plugins`. Create a variant with the suggested settings. Open **My Focus** with `Space i` or `:focus`. If the ID or key is in use, choose an available one. For a sample with no account, install the example plugin and press `Space r` for Team Triage. Edit a title in `feeds/triage.json` and sync the view. The same item should show the change. Generated examples use the current language and leave existing files alone.

API v1 JSON registers a sidebar view, command, shortcut and preferences. The host owns rendering, permissions, tasks and sessions. Manifests cannot execute scripts, obtain tokens, send keys, spawn processes or access arbitrary services. Enabled entries drive the sidebar, Mac **Plugins** menu, commands, leader hints and help. Reload in the plugin manager after editing. Hover over long sidebar labels. Menu and command access also work without a shortcut.

### Official views

- [Codediff](codediff.json) opens with `Space g` or `:diff`. Press `b` to switch sessions, `w` to inspect worktrees, `B` for local branches and `4` to compare commits against local main. Cross-directory and branch comparisons are read-only. Staging, commits and remote actions stay tied to the session. Branch and worktree changes require a preview and fresh confirmation. A personal `codediff@0.1` override can rename or remap the entry. Only the signed driver can register `codeDiff`.
- [Work Station](work-station.json) opens with `Space w` or `:work`. Pick a source, inspect the issue and check the local destination. Delegate directly or prepare shared context and acceptance documents for an implementation and independent review. The signed default uses `linearPipeline` when appropriate. The compatibility template `work-station@0.1` still supports independent `dailyBrief` variants.
- A daily brief can start with pasted text, connected sources or an offline example. Use `j/k`, Enter, `l` for the original or session, `/` for search and `a` for manual entry. Inspect evidence before acting. Press `g` to review selected summaries and optionally ask the local Codex CLI to organize them. This can send selected data to the model and incur usage. One call covers up to 12 topics and 24 summaries. Suggestions last for the current day and run. Review drafts before copying or dispatching. Organizing alone never sends replies or starts development.

## Files

The default profile is `~/.vim-canvas/`. For isolated tests set `VIM_CANVAS_HOME` and a separate `VIM_CANVAS_SOCKET`. CLI accounts and their own history are managed independently.

```text
~/.vim-canvas/
  plugins/          One JSON manifest or override per file
    personal.json
    focus.json
    triage.json
  feeds/            Complete local task snapshots
    triage.json
  station.sqlite3   Host-managed task data
  state.json        Canvas, preferences, routes and selection
  worktrees/        Optional isolated Git checkouts
```

The host resolves verified drivers and panels, then reads up to 64 visible ordinary `.json` files under `plugins/` in filename order. Use UTF-8 and at most 64 KiB per manifest. Symlinks are rejected. Copy only the desired examples. The two compatibility templates already ship with the app.

## Three manifest patterns

### Override an installed entry

[personal.json](examples/personal.json) keeps identity and history. Only one override per exact base version is allowed. `0.1` and `0.1.0` differ. Objects merge recursively and arrays replace the whole list.

```json
{
  "extends": "work-station@0.1",
  "opts": {
    "workspaceByProject": { "PAY": "checkout" },
    "workflow": "implement-then-review"
  }
}
```

### Derive a new entry

Supply your own ID, version and command. A derived view uses original defaults, independently of personal overrides, local toggles and project selections. The example below inherits its icon and sources. The [focus example](examples/focus.json) also shows how to customize sources.

```json
{
  "extends": "work-station@0.1",
  "id": "focus",
  "version": "1.0",
  "command": "focus",
  "keys": { "open": "<Space>i" },
  "view": { "title": "My Focus" }
}
```

### Define an independent list

Use a full [triage manifest](examples/triage.json) to define a new API v1 view.

```json
{
  "api": 1,
  "id": "triage",
  "version": "1.0",
  "command": "triage",
  "keys": { "open": "<Space>r" },
  "view": { "slot": "sidebar.top", "kind": "taskList", "title": "Team Triage", "icon": "layers" },
  "opts": {
    "sources": ["file.triage"],
    "workspaceByProject": { "WEB": "storefront" },
    "agent": "codex",
    "workflow": "implement-only"
  }
}
```

| Field | Rule |
| --- | --- |
| `api` or `extends` | Use `api:1` for a complete manifest. Reference one pinned `id@version` for inheritance. No cycles or multi-level inheritance. |
| `id`, `command` | 1–40 lowercase letters, digits and hyphens, starting with a letter. Omit the colon and avoid reserved names. |
| `version` | Two or three numeric components, at most 24 characters. Update references when changing it. |
| `keys.open` | `<Space>` and one available lowercase letter. Disabled registrations still reserve names. Check collisions before installing. |
| `view` | `sidebar.top`, a title and kind. Work Station variants default to `dailyBrief`. Set `kind` to `taskList` for a list. |
| `opts.briefPrompt` | Optional editable one-line suggestion of up to 400 UTF-16 units. Cannot start a model call. |
| `opts.sessions` | `all` or `workspace`. Dispatched work still follows the plugin and task scope. |
| `opts.sources` | Up to 16 distinct sources. Manual tasks are shared. Showing a task twice does not duplicate dispatch rights. |
| `opts.workspaceByProject` | Map a project code to a full directory or unique project name. A saved local choice takes precedence. Resolve ambiguous matches manually. |
| `opts.agent` and `opts.workflow` | Default agent `codex`. Choose `implement-only` or `implement-then-review`. Actual CLI and dispatch require confirmation. |
| `enabled` | Defaults to true. A user toggle takes precedence until reset. |

Resolution order is full manifest, derived entry, personal override and local choices. Errors are shown by file. Views sharing a connected source also share its account access.

## Import a local snapshot

Declare `file.triage` in `opts.sources`. Write a complete `feeds/triage.json` in the profile and sync. An external exporter may prepare the file independently.

```json
{
  "api": 1,
  "account": "my-team",
  "items": [
    {
      "id": "WEB-18",
      "title": "Make the search box keyboard accessible",
      "body": "Use arrow keys for suggestions. Esc closes suggestions and keeps the input.",
      "project": "WEB",
      "priority": 2,
      "due": "2026-12-27T10:00:00+08:00",
      "url": "https://example.org/issues/WEB-18",
      "updated": "2026-12-26T08:31:00Z"
    }
  ]
}
```

- Follow the same naming rules as plugin IDs for the filename stem. Use an ordinary UTF-8 file, up to 4 MiB and 2,000 items. Keep `account` stable and within 200 bytes. An empty complete list is valid.
- Require a unique permanent ID and nonempty title. Identity combines account, source and ID. Priority goes from 1 (urgent) to 4 (low), with 0 or omission meaning unset.
- For `due` use a calendar date or a full timestamp with seconds and timezone. A date alone keeps its all-day meaning. Omit unknown dates.
- Versions use normalized records. Controls, invalid URLs and excess lengths are handled by the host. Validate offline to catch lossy input. Remove anything you do not intend to share with an agent.
- When dispatched requirements change, compare both versions before review. Historical acceptance does not hide the new version. Missing access or invalid input can pause work. For credentials and official services see [the source guide](SOURCES.md).

### Validate before loading

Run from `app/` with Node.js 22+. The offline checker assumes both official templates and reads only the other files you specify. It exits nonzero on errors.

```sh
node plugins/check.mjs plugins/examples/triage.json plugins/examples/focus.json plugins/examples/personal.json --feed plugins/examples/triage.feed.json
```

Use the [manifest schema](manifest.schema.json) and [feed schema](feed.schema.json) in your editor. Include personal manifests in the check to test local collisions.

## Host behavior for maintainers

[The registry](../src/plugins/registry.js) resolves pinned versions. The internal `plugin_host` Tauri command accepts a typed `request`. Plugin authors rely on the public declarations and data formats, not internal calls.

| Operations | Effect |
| --- | --- |
| `catalog`, `install`, `derive`, `toggle`, `openFolder` | Inspect files, generate examples or a variant, override an enabled flag and open the controlled plugin or feed directory |
| `snapshot` | Return changes since a local revision without credentials or source cursors. Review interrupted work after restart. |
| `briefPreview`, `brief`, `cancelBrief` | Resolve current references, obtain a confirmed suggestion or cancel one job. One active job, 100-second limit. |
| `sync`, `disconnect` | Serialize per-source access. Use fixed services or a controlled snapshot. |
| `manual`, `hide`, `original`, `archiveBrief` | Check IDs and versions on editing or hiding. Batch archive verifies every item and commits together. |
| `preview`, `preflight`, `repository` | Preview instructions, validate a directory and perform typed Git operations tied to a persisted session card. |
| `dispatch`, `action` | Verify an immutable plan, UUID, task refs, agent, workspace and session. Reject stale sequences, invalid steps and duplicate transitions. |
| `prompt`, `copyPrompt`, `patch`, `revealWorktree` | Read handoff material, explicitly copy it, inspect the frozen diff or locate the working tree. |

The host persists each workflow. A manual run goes through draft, explicit send, delivery evidence, reread, review draft, review send and acceptance. Disabling a plugin leaves processes running. Continuing in an existing session checks the card, CLI, directory, session ID and exact message again at delivery. Verify uncertain sends before retrying.

Automatic execution uses fresh Codex sessions with workspace write access for implementation and read-only review. Advancement requires verified thread and turn data, structured receipts and successful exit. Direct execution needs a clean Git root. Optional worktrees isolate changes without changing OS access. Automatic checks reject empty diffs, more than 128 files, over 384 KiB, binaries and recognized sensitive paths. Review contents manually for additional sensitive data.
