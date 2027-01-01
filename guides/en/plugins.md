# Build a plugin

Add a small panel or map your team’s issues without changing the Vimber app. Build in a separate folder, distribute your own package and let people install it when they need it.

<a id="choose"></a>

## Choose an extension point

Looking for [installation and updates](updates.md)? You can install signed packages without setting up a development environment. This chapter covers building an extension.

| I want to… | Start here | Delivered as |
| --- | --- | --- |
| Show my own controls and data | [Panel API v2](#panel) | `.vimber` |
| Feed issues into Work Station | [Source API v1](#source) | `.vimber` |
| Reuse a brief or task list | [View API v1](#view) | JSON |
| Add Git writes, workflow dispatch or a new authenticated transport | [Host design discussion](#drivers) | Requires host review |

For the first two paths, run Node.js 22 from the unzipped **Plugin Kit** root or the main repository’s `app/` directory. Each contains `plugins/`. Use a fresh destination. The generators refuse to overwrite an existing project or package.

<a id="panel"></a>

## Make a no-permission counter

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

1. Open `:plugins` in Vimber. Choose **Install plugin…** and select `my-counter.vimber`. Verify the command, version 1.0.0 and empty permission list.
2. Run `:my-counter` on the canvas. Press `a` three times. The number should reach 3. `R` refreshes this panel without losing the count.
3. Press `Esc` and reopen the panel. It resets to 0 because the example stores the number only in memory.

![The generated panel is installed locally. The count advances from zero to three.](../../docs/media/counter.gif)

<a id="language"></a>

## Localize your plugin

Open `:my-counter` in English and check the **Add one** button. Close with `Esc`, enter `:language zh-CN` and reopen it. The same action now reads **加一**. Use `:language en` to switch back.

- Use English labels by default. Provide `title` and `description` together under `locales["zh-CN"]` for the panel listing.
- Read `ctx.language` in `render`. Translate labels while keeping IDs, commands and stored user content stable. Fall back to English when a host omits the language.
- To see Chinese diagnostics from a Node tool, run `VIMBER_LANGUAGE=zh-CN node plugins/check.mjs my-counter.vimber`. This leaves the desktop preference unchanged.

<a id="render"></a>

## Change what it renders

The generated `plugin.json` describes the panel. Keep its `id`, set `version` to `1.0.1`, and replace `my-counter/main.js` with this example. The host calls `render` on open and on actions. It renders the returned components and routes the button’s key to the same action.

```js
let reviews = 0

function render({ event, language }) {
  const zh = language === 'zh-CN'
  if (event.type === 'action' && event.id === 'review') reviews++
  return [
    { type: 'heading', text: zh ? '审阅队列' : 'Review queue' },
    { type: 'metric', label: zh ? '已审阅' : 'Reviewed', value: reviews, tone: 'accent' },
    { type: 'button', label: zh ? '标记为已审阅' : 'Mark reviewed', action: 'review', key: 'a' }
  ]
}
```

```sh
node plugins/pack.mjs my-counter my-counter-1.0.1.vimber
node plugins/check.mjs my-counter-1.0.1.vimber
```

Choose **Update…** on the installed counter and select the new file. Recheck permissions. Open `:my-counter` and press `a` to see “Reviewed” become 1. Keep the earlier package to roll back.

![The same panel after updating to 1.0.1. The new action records one review.](../../docs/media/updated.webp)

<a id="contract"></a>

## Turn the counter into your own panel

Generate a fresh counter in an empty directory. Change `view.title` in `plugin.json`, then change the components returned by `main.js`. Keep the old package during development and check that updates preserve the user’s existing commands and shortcuts.

| Part | Contract |
| --- | --- |
| Identity and entry | Start `id` and `command` with a lowercase letter. Use up to 40 lowercase letters, digits or hyphens. Omit the colon in the command. Keep `id` stable after release. |
| Panel | Set `api` to 2, `view.slot` to `sidebar.top` and `view.kind` to `panel`. The title can contain up to 36 UTF-16 units. |
| Actions | Match `button.action` to `event.id`. Bind each button to a distinct lowercase letter or digit. The host reserves `q` to exit. User shortcuts take priority. |
| Layout | Use `stack` for columns, `row` for horizontal flow, `grid` for responsive columns and `panel` for a group. Place components in `children`. |
| Inputs and results | Give each `field` a unique `name` and a readable `label`. Present results with `text`, `badge` or `metric`. Render the entire view on open and refresh. |

For a session list, declare `sessions.read` in `permissions`. Subscribe to `sessions.changed` in `events` only if you need live updates. Check the actual grant in `ctx.permissions`. Explain missing access separately from an empty list. Add `sessions.open` if a user should be able to open a read-only session. The panel never receives terminal text.

For installation errors, check the version and command in `plugin.json`, then rerun `plugins/check.mjs` in the same kit. For a script error, return a single heading and add actions and permissions back one at a time. For a larger example, see the [session timeline](https://github.com/newObjectccc/vimber/tree/main/app/plugins/examples/session-timeline).

<a id="source"></a>

## Map a local task file

Return to the kit root or `app/`. The source interface needs Vimber 0.2.1 and Work Station 1.4.0 or compatible later versions. The following steps use Vimber 0.2.9 and Work Station 1.6.0. Read `ctx.language` in `sync` to localize your diagnostics. Keep imported titles, account IDs, codes and links unchanged.

```sh
node plugins/source-sdk/init.mjs my-company
cd vimber-source-my-company
npm test
npm run build
node ../plugins/check.mjs dist/*.vimber
```

1. From the canvas, press `Space w`, then `s` and `a`. Choose the file option and select the package from `dist/`. Review the declared input and confirm.
2. Highlight the new source. Use `m`, then `f` to open the feeds directory. Copy `sample.json` there as `source-my-company.json`. Connecting before that step shows a missing-file hint.
3. Press `Enter` to connect. One item, `#42`, should appear. Change only its title in the copied file and refresh with `r`. The same item should update.
4. Edit `src/source.js` to map your own export. Keep `account` stable and `external` unique per item. The generator function `sync` yields a complete snapshot. Omitting an item removes it from the active list.

Use `plugin.json` for the name, input and capabilities, `package.json` for the release version and `sdk/source.d.ts` for the types. The generated project works independently. For two built-in sample tickets without copying a file, use [the separate example](workflows.md#ticket).

<a id="mapping"></a>

## Map a snapshot to work items

Replace the example’s `src/source.js` with this function. Run `npm test` and `npm run build` again in the generated project. Its `sample.json` should produce `#42` for account `demo`. Here `task.id` is a string. To adapt your own format, change the fixture and assertions first. Verify that renaming a task keeps its identity.

```js
function* sync({ snapshot, language }) {
  const zh = language === 'zh-CN'
  if (!snapshot || !Array.isArray(snapshot.tasks)) throw zh ? '缺少任务列表' : 'Missing tasks'
  if (!snapshot.account) throw zh ? '缺少账号' : 'Missing account'
  const items = snapshot.tasks.map(task => ({
    external: task.id,
    code: '#' + task.id,
    title: task.title,
    body: task.description || ''
  }))
  yield { account: snapshot.account, items }
}
```

Use several `yield` calls for larger snapshots. The first batch must identify the account and all batches together describe one complete result. Throw on an interrupted read so a partial list cannot be mistaken for a complete one. Include every task even if only one field changed. To add groups, comments or attachments, declare `projects`, `comments` or `attachments` respectively and follow `WorkItem` in `sdk/source.d.ts`.

If you already installed the example, increment the version in `package.json` before distributing an update, rebuild and check the new package. Test with fictional data and keep the SDK license and notices.

<a id="view"></a>

## Make a JSON view

For a list with an existing data model, create `triage.json` as a UTF-8 file. This view reads a named local feed, with no script or new shortcut.

```json
{
  "api": 1,
  "id": "triage",
  "version": "1.0",
  "command": "triage",
  "view": { "slot": "sidebar.top", "kind": "taskList", "title": "Team Triage" },
  "keys": {},
  "opts": { "sources": ["file.triage"] }
}
```

Copy the manifest to `~/.vim-canvas/plugins/triage.json` and the repository’s `app/plugins/examples/triage.feed.json` to `~/.vim-canvas/feeds/triage.json`. Check for existing files first. Reload from `:plugins` and open `:triage`. Keep feeds outside the plugin folder. Existing templates can also be extended by exact reference such as `work-station@0.1`.

![Team Triage opens with two fictional items from the sample feed.](../../docs/media/triage.webp)

<a id="permissions"></a>

## Keep permissions narrow

- Panels run in an isolated QuickJS worker. They can request project names, session metadata or a file selected by the user. A session title may itself contain private information. Terminal contents, direct DOM access and shell execution are unavailable.
- `storage` holds up to 64 KiB of preferences per plugin. Keep credentials elsewhere. `network.read` uses declared HTTPS endpoints and a user-confirmed, credential-free GET.
- Custom sources read an embedded list or their own named snapshot. Use a separate authorized exporter to refresh local JSON. Keep tokens and real tickets out of packages and tests.
- The checker verifies syntax and declarations. Test the actual UI, denied permissions, updates, removal and conflicting commands separately. Disabling a panel removes its entry. Uninstalling deletes its stored preferences.

<a id="drivers"></a>

## Publish independently

Give users a versioned file, compatible versions, checksums, license, permission list and a rollback path. A community panel or local source can be distributed directly. Hosting a listing does not grant official signing rights.

Official drivers such as Codediff run with main-window privileges. New native operations, trusted publishers and authenticated inputs need a host design discussion. See [how to contribute](contribute.md#plugin), the [panel contract](https://github.com/newObjectccc/vimber/blob/main/app/plugins/PANELS.md), [source types](https://github.com/newObjectccc/vimber/blob/main/app/plugins/source-sdk/source.d.ts) and [driver boundary](https://github.com/newObjectccc/vimber/blob/main/app/plugins/DRIVERS.md).
