# Configure Vimber

Start with `⌘,`. Search by action, shortcut, file or name to check your current value. Try a temporary change on the canvas, then save it only if it feels right.

<a id="files"></a>

## Find a setting

Press `Space ,` on the canvas to edit with your own Neovim. Use `:w` to save and allow about a second for reload. `:wq` saves and closes. `:q!` discards unsaved edits. You can also use another editor.

| Editor key | In `~/.vim-canvas/` | What goes here |
| --- | --- | --- |
| `⌘1` | `appearance.conf` | Font, sidebar width, padding, opacity, motion and colors |
| `⌘2` | `keymaps.conf` | Actions grouped by mode, installed agents and enabled plugins |
| `⌘3` | `config` | Legacy kitty-style values and includes |
| Separate file | `agents.json` | Custom CLI commands |
| Separate folders | `plugins/` and `feeds/` | Local JSON views and input snapshots |

The paths are relative to your Vimber data directory. If you use `VIM_CANVAS_HOME`, work there instead. Keep the contents private. A profile can include conversations, local paths and account-specific data.

<a id="appearance"></a>

## Adjust opacity, sidebar width and motion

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
sidebar_width 320
motion auto
```

Use the [settings check](#reference) to test individual lines. Use `:motion` to preview focus movement. `motion auto` respects Reduce Motion in macOS. Try `:set motion=off` for this run, or save `motion off` in the file. Remove a setting or comment it out with `#` to restore its inherited value.

**More room for project names.** On the canvas, try `:set sidebar_width=320`. Check the configured width with `:set sidebar_width?` and undo the trial with `:set sidebar_width&`. To keep the change, search for **Sidebar width** in `⌘,`, edit `# sidebar_width 250` to read `sidebar_width 320` in `appearance.conf` and save with `:w`. A narrow window leaves 600 px for the canvas and restores the chosen width as space returns.

**GPU acceleration.** Every terminal, including Neovim and yazi, is drawn with the GPU by default. This uses less CPU while an agent keeps updating the screen, and more memory. If the GPU is unavailable or stops responding, Vimber switches to standard rendering without interrupting the session. To always use standard rendering, try `:set gpu=off` or save `gpu_acceleration off` in `appearance.conf`. Open sessions switch right away. Standard rendering is faster for full-screen video made of colored blocks.

<a id="reference"></a>

## Check appearance settings

The interactive handbook uses Vimber’s parser to check a fragment of `appearance.conf`. Try `80` for `font_size` and then change it to `15`. The check covers individual settings. Verify included files and installed fonts on your Mac. If you are reading the Markdown version, use `⌘,` in the app to check active values and errors.

| Setting | Values | Effect |
| --- | --- | --- |
| `background_opacity` | 0 to 1 | Window opacity, initially 0.5 |
| `background_blur` | Integer from 0 to 100 or `auto` | Background blur, 0 turns it off |
| `window_padding_width` | 0 to 200 or `auto` | Padding on all four edges in pixels |
| `sidebar_width` | Integer from 200 to 480 | Project and resource sidebar width in pixels, initially 250 |
| `motion` | `auto` or `off` | Follow macOS or turn transitions off |
| `gpu_acceleration` | `on` or `off` | Draw terminals with the GPU, initially on, or always use standard rendering |
| `font_family` | Font name | For example, `Sarasa Mono SC` |
| `font_size` | 6 to 72 or `auto` | Auto uses 13 px in terminals and 14 px in read mode |
| `foreground` and `background` | Hex colors | Text and window background |
| `cursor` and `cursor_text_color` | Hex colors | Cursor and text under it |
| `selection_background` | Color or `auto` | Terminal selection |
| `color0` through `color15` | One color per line | Regular and bright ANSI colors |

Colors accept `#abc` and `#aabbcc`. Both `opacity` and `transparent` stand for `background_opacity`. Shorter names for blur, font family, font size, padding and GPU acceleration are `blur`, `font`, `size`, `padding` and `gpu`. When valid entries repeat a setting, the last one wins. Back up your file and change only the lines you need.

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

Start the CLI from Vimber. It connects the new process without changing your own CLI configuration. Pick the route that matches your CLI.

| CLI | When a linked note reaches a prompt |
| --- | --- |
| Claude Code, Droid, Pi | A hook adds the saved text before each prompt |
| Codex | Review and trust the hook once in `/hooks` |
| GitHub Copilot 1.0.111+, Qwen Code 0.14.0+ | A hook adds the text on supported versions |
| OpenCode 1.2.9+, MiMo Code (tested on 0.1.0) | The CLI rereads linked files on each prompt |
| Kimi Code, Gemini CLI, ZCode | [Configure the hook once](https://github.com/newObjectccc/vimber/blob/main/app/README.md#add-the-hook-once), then start a new session |
| Grok Build, Aider, DeepSeek Harness, Devin, Cursor Agent, Crush and other commands without an integration | Select the note, run `:mdpath` and ask the CLI to read the file. Repeat after edits |

**Check the link status.** A hook can report delivery to the CLI. OpenCode and MiMo cannot confirm a read. For a note over 32 KB they receive a command to read the full note on demand. An existing `OPENCODE_CONFIG_CONTENT` or `MIMOCODE_CONFIG_CONTENT` takes precedence and prevents this connection for the corresponding CLI.

If the link says **Not connected**, check the version in your login shell and start a **new** session with `o`. Link the note again. Removing a link affects future prompts only. Review notes for secrets before linking them to a CLI that sends prompts to a provider.

<a id="mcp"></a>

## Connect a local MCP client

On the canvas press `Space M` (uppercase), enter `:mcp` or choose **MCP** in the bottom bar. Keep Vimber running. **To check project progress, choose Project · Read only**. You can leave conversation text access off.

| Role | Try asking the client | Check in Vimber |
| --- | --- | --- |
| Single session · Read only | List the linked notes on this card and their delivery status | Only that card and its currently linked, saved notes are in scope |
| Project · Read only | List unread replies and sessions needing attention separately. Include completion times or reasons | Compare with that project on the canvas. Queries preserve unread markers. A session can be on both lists |
| Project · Proposals | Propose two pending cards for implementation and review. Do not start them | A review appears in the bottom bar. Inspect the directory, targets, drafts and actions before approving or rejecting |

1. Press `1` for clients and `n` for a new grant. The name is optional. Check the scope and project directory. For single-session access choose the card. Press `Ctrl Enter` or `⌘ Enter` to create. For an existing grant, use `j k` and press `c`.
2. Select trusted CLIs with `Space`, or `a` for all available. Apply with `Ctrl Enter`. Each CLI receives its own key in personal settings. All sessions using those settings share access. Uncheck and apply to disconnect one CLI. Conflicting or manually edited entries are preserved.
3. Open a new CLI session or reconnect. Review any trust prompt and ask it to call `get_capabilities`. Press `4` to check the log. Use `Tab` / `Shift Tab` between controls and `Esc` to go back. If Vimber moved or an entry is missing, press `c` on the grant, select **Repair** and apply.

**Missing CLI or connection?** Press `r` to refresh. Check the path, grant status and project visibility. For other stdio clients, press `m` for manual setup after creating a grant. The copied configuration contains a secret that cannot be retrieved after setup. Keep it out of repositories, chats and logs.

Work Station issues require separate authorization. For an integration, see [MCP tools, pagination and receipts](https://github.com/newObjectccc/vimber/blob/main/app/MCP.md).
