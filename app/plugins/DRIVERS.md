# Official drivers and distributions

[简体中文](DRIVERS.zh-CN.md) · [Illustrated guide to updates and rollback](../../guides/en/updates.md) · [Driver SDK](driver-sdk/README.md) · [Panels](PANELS.md) · [Sources](SOURCES.md)

Work Station and Codediff are independently installed and updated. A standalone host build needs neither driver repository nor signing keys. Official drivers run in the main window with the host's access. Use isolated panels for general-purpose plugins.

| Repository | Package | Service | Entry point |
| --- | --- | --- | --- |
| `vimber-workstation` | `work-station` | `workflow` v1 | `:work` or `Space w` |
| `vimber-codediff` | `codediff` | `repository` v1 | `:diff` or `Space g` |

## Install and update

1. Full includes both plugins. Open `:plugins` or press `Space P`. In the standalone build, choose **Get from GitHub** to preview the latest stable public release or **Install plugin…** to select a signed `.vimber` file.
2. Check its name, publisher, version and access. Confirmation activates the sidebar item, command, shortcuts and Mac menu.
3. Press `u` and choose **View update**, or select **Update from file…** on the same card. A mismatched ID, invalid signature, incompatible version or shortcut conflict leaves the current version in place. Installing a lower version explicitly offers rollback.
4. Disabling or removing retains projects, documents, sessions, connections and settings. Disconnect sources separately when needed. Removed bundled drivers stay removed across restarts until restored.

Live language switching is available from Vimber 0.2.2, Work Station 1.5.0 and Codediff 1.1.0. Use **Settings → Language** in Vimber. Both drivers follow the host. If a personal or pinned version takes precedence, check its version in the manager. Updating the desktop alone may leave an older driver selected.

Press `u` to check for updates, `j/k`, arrows or Tab to select, Enter to open and `⌘ Enter` to confirm. Installed official drivers opted into automatic checks are checked at startup and every six hours. Pin each independently. Pinning a bundled version stores a verified copy. Rollback to the preceding install also pins it.

- Default checks look at bundled versions and `plugin-updates/` in the data directory. Use the exact ID or ID and version, e.g. `work-station.vimber` or `work-station-1.5.1.vimber`.
- Under **Update source**, choose **Use official GitHub** or enter a public `owner/repo`. Save to check its latest stable release. Choose **Local only** and save to stop network checks. Use a stable release tag like `v1.5.1` and matching signed assets. Checks use no personal Git credentials, scripts or source checkout.
- The signed payload supports English `changes` and optional `changesZh`. Checks do not import new code. On confirmation the host validates signature, service, version, entry point and keys, then tries loading before replacement. Failures leave the current version intact.
- Defer an update until idle to retain the approved package locally. Cancel even after restart. Vimber rechecks it after work finishes and the plugin page closes. Changing the source or uninstalling discards queued packages. Independent panels remain file-based with explicit permission grants.

## Package a driver

In its repository, maintain `plugin.json`, versioned `package.json`, lockfile, source, tests, `publisher.json` and the [SDK snapshot](driver-sdk/README.md). Build and test without signing access. The final two release steps require the corresponding private key.

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run release -- "$VIMBER_SIGNING_KEY_FILE"
name="$(node -p 'require("./plugin.json").id + "-" + require("./package.json").version')"
npm run verify -- "dist/$name.vimber"
```

Keep keys, tokens, profiles and private screenshots outside Git. Back up keys separately. Rotation or revocation requires updating the pinned host trust list and distributing a new host. Under `app/` use `npm run plugin:check -- <file>`, or use `node plugins/check.mjs <file>` in the isolated kit. Include other manifests to check entry-point conflicts without executing scripts.

### Version contracts

- The repository's package version controls releases using three integer components.
- `api` and `serviceVersion` negotiate the current integer interface version 1. Ship an incompatible host capability before requiring it in a driver.
- `entry.version` controls configuration. `work-station@0.1` and `codediff@0.1` preserve existing `extends`. Personal overrides resume when a driver is reinstalled. Legacy derived briefs can still run independently.

Work Station 1.4.0 introduced `extensionPoints["workstation.source"] = 1`. The host ships a signed Linear adapter. Since 1.4.1, `sources.installOfficial(id, stillSelected)` can load Outlook or Feishu. After loading, the host checks whether the user is still on the page. Installation requires confirmation. `sources.sync` asks separately for connection access. Older hosts and custom sources use `sources.manage("install", id)` with an exact matching ID.

## Assemble the Mac app

At the host repository root, supply two previously verified packages and a new output folder. This creates both standalone and preloaded builds.

```sh
(cd app && npm ci --ignore-scripts)
node scripts/macos-release.mjs local release "$WS_PACKAGE" "$DIFF_PACKAGE"
```

The release script checks identity, version and signature, then seeds a temporary copy using `plugins/seed.mjs`. Installed apps are untouched. Use these archives locally. See [release instructions](../../RELEASING.md) for distribution signing and notarization.

## Where access is checked

1. The [native store](../src-tauri/src/driver_store.rs) reads `Plugins/` in app resources or next to a development executable. It checks signatures against [pinned keys and services](official-keys.json).
2. `drivers.sqlite3` records personal versions and removals. Revision checks in SQLite transactions protect newer decisions from stale dialogs. Personal versions take precedence. Corrupt overrides require repair.
3. The [catalog](../src/plugins/official/catalog.js) verifies signatures again and resolves local JSON, panels, keymaps and preferences. Setting `builtin` in JSON cannot confer trust.
4. The [runtime](../src/plugins/official/runtime.js) mounts active UI and CSS, verifies exports and factories, and disposes previous listeners and styles. Disabled versions load on enable.
5. The [context](../src/plugins/official/context.js) exposes the language, lifecycle, dialogs, feedback and current session. Workflow operations use document, source and paired-session services. Repository operations use card IDs, typed actions, fresh local repository checks and confirmation. Replacement or removal revokes service access.
6. The [canvas](../src/plugins/paired-sessions.js) retains existing paired cards, identities and links. API v2 panels stay inside QuickJS.

### Linear and Work Station

`item.linearProject` carries Linear project ID and name. Empty values mean unassigned. A missing object indicates an older unsynced cache. `item.project` stays the team key for local mappings. Grouping, filtering and searching are local.

When `workflowDelegate === 1`, use `workflow('delegateLinear', {plan:{id,item:{id,version},workspace,executor}})`. Create one UUID per dispatch and reuse it after a lost response. Records include `work`, `manual` and `error`. Read `snapshot.delegations` separately from paired `snapshot.launches`. Retrieve an uncertain or manual handoff using `workflow('delegationPrompt',{id})`.

When `workflowComments === 1`, `workflow('linearComments',{id,version})` checks driver, account and issue revision before paging through comments with existing read access. It leaves read status and the stored task snapshot unchanged. Without the capability show summaries. On incomplete pages, account changes or limits, offer retry or the original issue.

A signed driver can declare `mcp: "workstation/1"` with `{api:1,enabled,scopes,accepts,call}`. The host owns tool names, argument checks, authorization and auditing. The driver checks accounts, teams, issue versions and workflow scope, including after asynchronous calls. See [MCP](../MCP.md).

### On-call lifecycle

With `h.workflowDuty === 1`, Work Station 1.3.0+ can bind built-in CLI sessions. The host owns sessions, terminals and permissions. The driver stores bindings, cursors, suggestions and progress.

- `h.duty.agents()` and `sessions(path)` expose choices. `bind(path,id,agent,title)` binds an existing card or a pending one without changing the active project. Persist the binding with the layout.
- `card(binding)` revalidates identity and `wait(binding)` reports blockers. Save the delivery ID before `send(binding,text,check,ref)`. Native delivery checks do not answer terminal approvals. Verify uncertain deliveries on the card.
- `h.workflow('dutyDraft',{item:{id,version},account,team})` drafts documents only. The driver checks grants and action, and the host verifies source, version, team, associated work and task criteria before reserving quota and invoking isolated read-only Codex.
- Skip polling during `h.dutySuspended()`. `updateBusy()` protects edits and submissions. `pauseBackground()` suspends background work during disable, removal or rollback. External MCP clients cannot access this adapter directly.

## Native checks

Build the frontend under `app/`, then run `cargo build --locked --features e2e,tauri/custom-protocol --bin vim-canvas` in `src-tauri/`. Use the test executable only in isolated environments. Test separate empty and seeded directories, with signed `work-station.vimber` and `codediff.vimber` files. Set `VC_TEST_BINARY`, `VIMBER_RELEASES` and `VIMBER_UPDATES` and run `node test/native/official-plugins.mjs /tmp/vimber-driver-tests` under `app/`. Use local fixtures throughout.
