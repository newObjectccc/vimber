# Build a Vimber panel

[简体中文](PANELS.zh-CN.md) · [Manifest schema](panel.schema.json) · [Work Station sources](SOURCES.md)

A panel is a `plugin.json` file and a JavaScript `render` function packaged together as one installable `.vimber` file. Use Plugin API v2 to build a session browser, checklist, text tool or read-only dashboard. For issue or mail import, use a Work Station source. Only official drivers can request actions such as writing to a Git repository.

## Run a counter without permissions

In the plugin kit or Vimber's `app/` directory, run the following commands with Node.js 22. The tools create new files and refuse to overwrite existing ones. You can also run the scripts by absolute path from your own repository.

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

1. In Vimber press `Space P` or enter `:plugins`. Choose **Install plugin…**, select the file and review the name, command and version. Confirm installation.
2. Enter `:my-counter`. Press `a` or click **Add one**. Press `R` to refresh. The count survives a refresh and starts over when you leave with `Esc` and reopen the panel.
3. In **Settings → Language**, choose **简体中文**. Reopen the panel and look for **加一**. Switch back with `:language en`. Set `VIMBER_LANGUAGE=zh-CN` when running the Node tools if you prefer Chinese diagnostics.
4. Edit a label in `main.js` and set `version` to `1.0.1`. Run `node plugins/pack.mjs my-counter my-counter-1.0.1.vimber`. Select **Update…** on the existing plugin and choose that file. Reopen the panel to check the new label. Keep a copy of the previous package for rollback.

## Remember a preference

Replace the two starter files below, then package them under a fresh filename. Grant storage access when installing or updating. Add one, close Vimber and reopen the panel. The count should be restored. With storage denied, counting still works during a visit.

**plugin.json**

```json
{
  "api": 2,
  "id": "my-counter",
  "version": "1.1.0",
  "description": "Count checked items. Allow storage to resume later.",
  "view": { "slot": "sidebar.top", "kind": "panel", "title": "Checklist", "icon": "chart" },
  "locales": {
    "zh-CN": { "title": "核对计数", "description": "记录核对过的事项数量。允许保存偏好后可跨次保留。" }
  },
  "command": "my-counter",
  "keys": {},
  "permissions": ["storage"]
}
```

**main.js**

```js
let total = 0;

function render({ event, storage, language }) {
  const zh = language === 'zh-CN';
  if (event.type === 'open') total = Number(storage?.count) || 0;
  if (event.type === 'action' && event.id === 'add') {
    total++;
    if (storage) storage.count = total;
  }
  return [
    { type:'metric', label:zh ? '已核对' : 'Checked', value:total, tone:'accent' },
    { type:'button', label:zh ? '加一' : 'Add one', action:'add', key:'a', primary:true },
    { type:'caption', text:storage
      ? (zh ? '保存在本机' : 'Saved on this Mac')
      : (zh ? '本次打开有效' : 'Until you close this panel') },
  ];
}
```

From Vimber 0.2.2 the host passes `ctx.language` and reads optional `locales["zh-CN"]`. Use English for the base labels and as the fallback for missing or unknown preferences. Translate only your own UI. Keep session titles, action IDs, data and commands stable. Earlier hosts may reject the new manifest field.

For a complete example, read the session timeline [manifest](examples/session-timeline/plugin.json) and [script](examples/session-timeline/main.js). It handles missing grants, live updates, filters, paging, favorites and read-only session navigation. Install it from the plugin manager or run `node plugins/pack.mjs plugins/examples/session-timeline`.

## Manifest and entry points

The [panel schema](panel.schema.json) references [manifest.schema.json](manifest.schema.json). Keep secrets out of both source files.

| Field | Contract |
| --- | --- |
| `api` and `view` | API `2`, slot `sidebar.top`, kind `panel`. Use a single-line title of up to 36 UTF-16 units and one of `inbox layers bookmark sunrise diff clock spark chart plugin`. |
| `id` and `command` | Start with a lowercase letter. Use lowercase letters, digits and hyphens, up to 40 characters. Omit the colon. Keep the ID stable for installation, updates and storage. |
| `version` and `description` | Use `major.minor` or `major.minor.patch`. The description is one line, up to 200 UTF-16 units. |
| `locales` | Optional. Include both `title` and `description` in `zh-CN`, with the same limits. |
| `keys` | Use `{}` to avoid reserving a key, or e.g. `{"open":"<Space>v"}` with a free lowercase suffix. The prefix follows the user's leader. |
| `permissions` | Required array. Request only the capabilities in use. Empty is valid. |
| `events` | Optional array of change subscriptions. Each requires the corresponding permission. |
| `endpoints` | For `network.read` only, supply one to four fixed HTTPS URLs without credentials or fragments. |

A package is UTF-8 JSON with a `manifest` object and a `code` string, up to 256 KiB. Vimber allows up to 32 installed panels. Check IDs, commands, defaults and user mappings for conflicts, including disabled entries. Users can set `map plugin.my-counter <Leader>i` or `map plugin.my-counter none` in `keymaps.conf`.

## Runtime and permissions

Define synchronous `render(ctx)` in a strict-mode script. Return an array of components. Module state lasts until the instance closes, reloads or changes permissions. The host passes a JSON snapshot. Only granted `ctx.storage` is written back.

Vimber checks syntax during installation and runs the code when opened. Each panel uses a separate [QuickJS WASM](https://github.com/justjake/quickjs-emscripten) worker. Module imports, DOM, Tauri, browser storage, timers, direct networking and shell access are unavailable. Use the host controls below.

| Grant | Data or action | Change events |
| --- | --- | --- |
| `projects.read` | Up to 500 `ctx.projects` entries with `name,current` and no paths | `project.changed` |
| `agents.read` | Up to 128 `ctx.agents` entries with `id,name,available` and no launch commands | `agents.changed` |
| `sessions.read` | First 500 session cards in the current project with `id,title,agent,status,updatedAt`. Card IDs identify cards. Unknown times are 0. Terminal text, messages and CLI session IDs stay private. | `sessions.changed`, `session.finished` |
| `canvas.read` | `ctx.canvas` entries with `id,x,y` for those cards | `canvas.changed` |
| `sessions.open` | The user clicks a host button to read a session | — |
| `terminal.open` | The user confirms a specific interactive session. The script cannot read or write its terminal. | — |
| `storage` | Per-plugin JSON object, initially `{}`, up to 64 KiB. Keep credentials elsewhere. | — |
| `files.pick` | The user picks one UTF-8 text file up to 64 KiB. The panel gets the name and content. | — |
| `network.read` | The user confirms the full URL each time. Cross-origin GET only, no credentials, redirects, custom headers or body. Limit 10 seconds and 64 KiB of UTF-8 text. | — |

`canvas.read`, `sessions.open` and `terminal.open` also require `sessions.read`. Inspect `ctx.permissions` for actual grants. Absent grants remove the matching fields and hide dependent host controls. Provide an empty state that explains how to continue.

### Events

Each call handles one `ctx.event`.

| `event.type` | Meaning |
| --- | --- |
| `open`, `refresh` | First render, or refresh with `R` on the existing instance |
| `action` | Button, panel shortcut or Enter in a field. `event.id` is the button action or field name. `event.values` includes all fields. |
| `file` | Read `event.name` and `event.content`. Cancellation produces no event. |
| `network` | Read `event.index` and `event.content`. The host reports failures. |
| Subscriptions | Only granted snapshot changes while open. `session.finished` provides `event.ids` for known sessions entering `done`, `error`, `interrupted` or `exited`. |

Checks pause during input, dialogs and pending work. Changes may coalesce, and navigating away stops the instance. Rebuild from the latest snapshot on open and refresh.

### Components

Return plain objects with a `type`. The host renders plain text and manages theme, focus and forms. Available tones are `default muted accent success warning danger`.

| Type | Fields and behavior |
| --- | --- |
| `stack`, `row`, `grid`, `panel` | `children` laid out vertically, wrapping horizontally, as a responsive grid or in a bordered group |
| `space`, `rule` | Flexible gap or divider |
| `heading`, `text`, `caption`, `badge` | Nonempty `text` up to 4,096 UTF-16 units, optional `tone` |
| `metric` | `label`, `value` up to 48 units, optional `tone` |
| `field` | Unique `name`, `label` and optional single-line `value` up to 512 units. Return the value to retain it after submit. |
| `button` | `label`, `action`, optional `primary:true` and `key`. Pick a unique digit or lowercase letter except `q`. App shortcuts and user mappings take precedence. |
| `session`, `terminal` | An `id` from `ctx.sessions`, checked again by the host before navigation |
| `file`, `network` | Pick text or request a zero-based endpoint `index`. Scripts cannot pass an arbitrary URL. |

Return up to 400 nodes, eight levels and 16 fields. Keep serialized UI and storage within 256 KiB combined. Page longer lists. `Esc` leaves an input first, `q` or `Esc` goes back, and `?` opens help. Press `q` when reading a session to return to a new panel instance.

## Ship, troubleshoot and roll back

- Check multiple packages together with `node plugins/check.mjs a.vimber b.vimber`. This checks manifests and syntax without running scripts or reading personal settings. Installation also checks the local registry, keymaps and runtime syntax.
- Share the resulting package, optionally with source and release notes. Ordinary panels have no verified publisher or automatic updates. Inspect the code, permissions and URLs. Even session titles can be sensitive.
- New installations and updates start without grants. Updating keeps the enabled state and stored preferences. Revoking storage access keeps existing data. Disabling removes entry points. Uninstalling removes the plugin, grants and preferences, leaving sessions intact.
- Invalid syntax blocks installation. Missing `render`, invalid components and timeouts stop a running panel. Retry, update, disable or restore a previous package with the same ID from the manager.
- Each instance gets a 16 MiB QuickJS heap and 384 KiB stack. Initialization and events have approximate interruption budgets of 200 ms and 150 ms, with additional worker timeouts. Paginate results and keep work small.
- New native data, Git writes, OAuth providers, controls or background jobs require a host capability. Features within this contract can ship independently.
