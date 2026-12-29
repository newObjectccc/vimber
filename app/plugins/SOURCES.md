# Work Station sources

[简体中文](SOURCES.zh-CN.md) · [Source API v1 types](source-sdk/source.d.ts) · [Panel plugins](PANELS.md)

A source turns issues, mail or tasks into a list in Work Station. The host handles installation, grants, input, execution and local storage. Work Station provides the list, filters, comments and assignment workflow. You supply the mapping. You can ship a source separately from the app.

Source API v1 starts with Vimber 0.2.1 and Work Station 1.4.0. Use Vimber 0.2.2 and Work Station 1.5.0 for bilingual packages. In **Settings → Language** select English or 简体中文. English is the default. The host passes `ctx.language` when calling a source. Localize your labels and diagnostics. Leave remote task content, account IDs, codes and links unchanged.

## Choose a source

| Package | What it reads | Setup |
| --- | --- | --- |
| `source-linear` | Open issues assigned to you, projects and comments | Included. Authorize in the browser. Existing `linear.mine` accounts, read state and assignment history carry over. |
| `source-outlook` | Flagged messages, previews and due dates in one folder | Choose Outlook and provide a Microsoft Graph user access token. The default folder is `inbox`. |
| `source-feishu` | Incomplete tasks assigned to you in Feishu Tasks | Choose Feishu and provide a user access token. Chats are out of scope. |
| Custom source | One local JSON snapshot or data packaged with the adapter | Supply the mapping. No platform account, signing key or MCP server is required. |

In Work Station press `s` for sources, then `a` to add one. Move with `j/k` or the arrows. Press `Enter` to review and `Esc` to return. Outlook and Feishu have signed packages bundled for offline installation. Confirm installation before authorizing a connection. A host without these files prompts you to pick the package.

Press `Enter` to connect or switch to a source, `m` for management, `u` for an update and `b` to roll back. In **All sources**, `/` searches across sources and `r` refreshes each connection. A failed sync leaves the previous task list available.

Outlook and Feishu tokens are temporary by default. Press `Shift L` to reauthorize. If you opt into saving a token, the host uses Keychain. Review the requested scope and replace expired tokens. For local exports, write a temporary file and rename it atomically to avoid reading incomplete snapshots.

## Run a local example

From the plugin kit root or Vimber's `app/` directory with Node.js 22, run the following commands.

```sh
node plugins/source-sdk/init.mjs my-company
cd vimber-source-my-company
npm test
npm run build
node ../plugins/check.mjs dist/*.vimber
```

1. Press `Space w`, `s`, `a` and choose **Install from file**. Select the generated package in `dist`. Review its name, version and access, then confirm. You can also install via `:plugins`. Installation alone never dispatches tasks.
2. Highlight your source. Press `m` and `f` to open the current Vimber profile's `feeds` directory. Copy `sample.json` there as `source-my-company.json`.
3. Press `Enter` to connect. Look for **Check release notes**. Use `p` to check the local destination and `e` to choose an agent. Only press `g` when ready to dispatch.
4. Edit the task title in the file and press `r`. The same item should show an update. Each snapshot is a complete list. Omitted tasks leave the active list and historical sessions retain their links.

## Build an adapter

The generated folder contains a packer, types, example and tests. Start with `plugin.json` and `src/source.js`. A package contains the manifest and code. Keep samples, dependencies and credentials out of the package. Use `VIMBER_LANGUAGE=zh-CN` for Chinese Node diagnostics.

- Give the package a stable `source-` ID with a short lowercase suffix. Each ID represents one task space and account. Bump the three-part `package.json` version when shipping. `dependencies["work-station"]` declares a minimum compatible version in one major series, for example `^1.4.0`. A missing, disabled or incompatible provider prevents execution.
- `contributes["workstation.source"]` has `api:1`, a display `noun` such as `Tickets` and a `capabilities` array containing only the implemented features from `projects`, `comments` and `attachments`. An empty array is valid. Sources use the existing Work Station entry.
- Keep the base `name`, `description` and `noun` in English. Optional `locales["zh-CN"]` contains those same three display fields, with single-line limits of 36, 200 and 10 UTF-16 units respectively. The task noun in the base manifest lives under `contributes["workstation.source"]`. Translations cannot change permissions, impersonate an official service or choose another input.
- `snapshot` reads only `feeds/<id>.json`. On first use a missing file gives `null`. Return demo data or throw an actionable message. After a successful read, a temporarily missing file leaves the old tasks intact. `embedded` uses packaged data. Neither grants arbitrary paths or networking. Only pinned official packages may use `linear.mcp`, `outlook.flagged` or `feishu.my_tasks`. The host controls requests and keeps tokens out of scripts.
- Keep tokens, cookies and keys out of examples, issues and snapshots. Share the generated `.vimber` file. Check third-party publishers and code before installation. Validation cannot establish that task instructions are trustworthy.

## Map tickets

The example below needs `projects` and `comments` capabilities. See [the type declarations](source-sdk/source.d.ts) for all fields.

```js
function* sync({snapshot, language}) {
  if (!snapshot || !Array.isArray(snapshot.tickets))
    throw language === 'zh-CN' ? '请检查导出的 tickets' : 'Check the tickets array in the export.';
  const items = snapshot.tickets.filter(t => !t.closed).map(t => ({
    external: t.uuid,
    code: t.number,
    title: t.subject,
    body: t.description || '',
    project: t.team,
    group: {id:t.groupId, name:t.groupName},
    discussion: (t.replies || []).map(r => ({
      id:r.id, body:r.text, author:r.by, createdAt:r.at
    }))
  }));
  yield {account:snapshot.account, items};
}
```

- Implement a synchronous generator without imports, Node APIs or DOM. Yield one batch at a time and include a stable `account` in the first. Yield an explicit empty array for an empty list. Throw a short message if input is incomplete. The host replaces tasks and comments only after normal completion.
- Use nonempty strings for `external`, `code` and `title`. `external` is unique and permanent within an account. `code` is for display. Local identity combines source, account and external ID. Switching accounts requires disconnection first.
- `project` scopes a team or permission group, defaults to ungrouped and accepts up to 100 characters without surrounding whitespace or control characters. `group` denotes a remote project for display and filtering. Neither selects a local path. `stage` preserves remote status. `priority` runs from 1 (urgent) to 4 (low), with 0 unset. Use date strings for `due` and credential-free HTTPS for `url`. Third-party Markdown does not fetch remote images.
- `discussion` is a complete comment list. Use stable IDs and RFC 3339 timestamps with timezone. Comments use Markdown. `parentId` links replies to the root discussion. Missing parents, cycles and invalid timestamps reject the snapshot.
- Supply at most 64 `attachments` per task, each with `name` and a credential-free HTTPS `url`. `Shift A` shows the destination for user confirmation. Raw attachment links are kept separately on the Mac and excluded from session snapshots and MCP results. Avoid repeating private links in the body.
- Limits are 256 KiB per package, 4 MiB per snapshot, 2,000 tasks, 1,000 comments per task, 8 MiB per step and 32 MiB per sync. A dedicated worker runs QuickJS. Invalid data, timeouts, duplicate IDs and version changes discard partial results.

## Manage access

`x` disables sync and keeps cached data. `Shift D` disconnects and removes local source data while preserving original files and dispatch history. `Shift X` removes the package. Disconnect before uninstalling to clear cached data and authorization. Reinstalling a third-party source requires reconnecting.

The four `workstation_*` MCP tools scope access to one visible local project, connected source, account and team or group. Changing views or filters leaves grants unchanged. Older Linear clients cannot read other sources. Updating, rolling back, disabling or reconnecting an extension source, or changing its Outlook folder, invalidates its old grants.

Press `w` in the task list to select a scope and an existing or new CLI session. Custom, Outlook and Feishu sources support reminders and confirmation before action. Review suggestions and untrusted task text in Work Station. Use source packages or local snapshots to import data. MCP exposes queries and proposals. Third-party scripts cannot write remotely, control the CLI or dispatch tasks on their own.
