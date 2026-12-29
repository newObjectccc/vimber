# Configure Vimber

Start with `⌘,`. Search by action, shortcut, file or name to check your current value. Try a temporary change on the canvas, then save it only if it feels right.

<a id="files"></a>

## Find a setting

Press `Space ,` on the canvas to edit with your own Neovim. Use `:w` to save and allow about a second for reload. `:wq` saves and closes. `:q!` discards unsaved edits. You can also use another editor.

| Editor key | In `~/.vim-canvas/` | What goes here |
| --- | --- | --- |
| `⌘1` | `appearance.conf` | Font, padding, opacity, motion and colors |
| `⌘2` | `keymaps.conf` | Actions grouped by mode, installed agents and enabled plugins |
| `⌘3` | `config` | Legacy kitty-style values and includes |
| Separate file | `agents.json` | Custom CLI commands |
| Separate folders | `plugins/` and `feeds/` | Local JSON views and input snapshots |

The paths are relative to your Vimber data directory. If you use `VIM_CANVAS_HOME`, work there instead. Keep the contents private. A profile can include conversations, local paths and account-specific data.

<a id="appearance"></a>

## Test opacity and motion

Type this on the **canvas**. Use `:set` to inspect the effective values and `:set opacity&` to return to the configured opacity.

```vim
:set opacity=0.85
```

Open `:appearance`. For a more opaque workspace, edit the matching entries in `appearance.conf`. The default terminal font size is 13 and the default opacity is 0.5. A value of 1 is opaque.

```conf
background_opacity 0.85
background_blur 8
font_size 15
window_padding_width 14
motion auto
```

Use the [settings check](#reference) to test individual lines. Use `:motion` to preview focus movement. `motion auto` respects Reduce Motion in macOS. Try `:set motion=off` for this run, or save `motion off` in the file. Remove a setting or comment it out with `#` to restore its inherited value.

<a id="reference"></a>

## Check appearance settings

The interactive handbook uses Vimber’s parser to check a fragment of `appearance.conf`. Try `80` for `font_size` and then change it to `15`. The check covers individual settings. Verify included files and installed fonts on your Mac. If you are reading the Markdown version, use `⌘,` in the app to check active values and errors.

| Setting | Values | Effect |
| --- | --- | --- |
| `background_opacity` | 0 to 1 | Window opacity, initially 0.5 |
| `background_blur` | Integer from 0 to 100 or `auto` | Background blur, 0 turns it off |
| `window_padding_width` | 0 to 200 or `auto` | Padding on all four edges in pixels |
| `motion` | `auto` or `off` | Follow macOS or turn transitions off |
| `font_family` | Font name | For example, `Sarasa Mono SC` |
| `font_size` | 6 to 72 or `auto` | Auto uses 13 px in terminals and 14 px in read mode |
| `foreground` and `background` | Hex colors | Text and window background |
| `cursor` and `cursor_text_color` | Hex colors | Cursor and text under it |
| `selection_background` | Color or `auto` | Terminal selection |
| `color0` through `color15` | One color per line | Regular and bright ANSI colors |

Colors accept `#abc` and `#aabbcc`. Both `opacity` and `transparent` stand for `background_opacity`. Shorter names for blur, font family, font size and padding are `blur`, `font`, `size` and `padding`. When valid entries repeat a setting, the last one wins. Back up your file and change only the lines you need.

<a id="colors"></a>

## Choose a color source

Vimber reads `config` and its kitty includes first. Active entries in `appearance.conf` take precedence. An included file can supply terminal colors, for example if you already use kitty.

```conf
include ~/.config/kitty/kitty.conf
```

A [built-in theme](themes.md) replaces those colors while keeping your configured font, padding, blur and opacity. Return to your files with `:colo config`. Use `:colo classic` for the classic Vimber palette. A new theme also clears temporary color overrides.

<a id="keymaps"></a>

## Change a shortcut

Search `:keys canvas.draft`, then edit `keymaps.conf`. Default entries begin with `#`. Keep one active declaration per action. The example gives the draft action the sequence `Space j` with the default leader.

```conf
map canvas.draft <Leader>j
map canvas.down j <Down>
map read.down J
```

Letters are case sensitive. Adjacent keys form a sequence. Spaces separate alternatives. `<D-x>`, `<C-x>`, `<A-x>` and `<S-Tab>` stand for Command, Control, Option and Shift combinations. `none` unbinds an action.

![The settings search confirms the new key for canvas.draft.](../../docs/media/keys.webp)

For a comma leader, add `mapleader ,`. The draft shortcut becomes `,j` and the settings editor becomes `,,`. This also changes leader-based plugin shortcuts.

> If a key or prefix conflicts in one mode, Vimber reports the line and retains the last valid set. On the first load it can fall back to defaults. Comment out the conflicting entry, save, and check `⌘,` again. The Settings button remains available.

<a id="agents"></a>

## Add an agent CLI

Try `o` first. The picker includes recognized commands on your login PATH. To add a custom command, edit `agents.json`. For an existing file, add an object to the array. This example assumes `aider` is installed and `a` is free.

```json
[
  { "id": "aider", "key": "a", "command": ["aider"], "resume": [] }
]
```

Use argument arrays. Choose a distinct ID without whitespace and a unique key other than `q`. Reopen Vimber and check the picker. With an empty `resume`, you can reconnect to a live process. To restore history after exit, the CLI must support the same session ID in both commands through `{id}`. Status for commands without hooks is estimated from terminal activity.

<a id="notes"></a>

## Reuse a Markdown note

Use `Space d` to create a shared note in Neovim. Save it and press `Space l` to link sessions in the same project. Edit the note once, then check the linked card before the next question. Only saved content is eligible. Linking does not send a prompt.

Claude Code, Codex, Droid and Pi can receive linked context through their hooks. Review the hook path and any trust prompt in the CLI. Grok and custom commands do not automatically receive notes. Unlinking affects future prompts only.

<a id="mcp"></a>

## Connect a local MCP client

Open `:mcp`. Choose read-only access to a single session first. Copy the generated client configuration privately, keep the desktop running, and check `get_capabilities` in the client. Project scope broadens what the client can read. Proposal access lets it propose changes for review in Vimber.

Inspect the action and target before approving. Check the access log and revoke unused clients. Never paste the generated configuration into an issue, screenshot or public repository.
