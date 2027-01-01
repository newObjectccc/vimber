# Vimber desktop guide

[简体中文](README.zh-CN.md) · [System requirements](../guides/en/start.md) · [Pocket](pocket/README.md) · [Themes](THEMES.md) · [MCP](MCP.md) · [Plugins](plugins/README.md)

Vimber is a canvas for agent sessions on macOS, Linux and Windows via WSL 2. The sidebar lists projects. Each canvas can hold active terminals, pending tasks, personal notes and shared Markdown. Sessions use tmux so you can work on one card while others continue running.

## Choose your language

Vimber starts in English even on a Chinese-language Mac. Upgrading a profile without a language preference also starts in English. Press `⌘,` or click **Settings**, then select **Language → 简体中文** to switch. Use **设置 → 语言 → English** to switch back. You can also enter `:language` to find the setting, `:language en` for English or `:language zh-CN` for Chinese. Changes take effect immediately.

The desktop stores the preference in its profile and updates the canvas, help, settings, Mac plugin menu and supported plugins. Work Station 1.5.0+, Codediff 1.1.0+ and the 1.1.0 source packages support it. Check manually installed or pinned versions in `:plugins`. Pocket remembers its own choice.

Titles, drafts, documents, paths, commands, Git output, tickets and CLI messages retain the language in which they were created. Language changes never translate user data or restart a terminal. Unsupported preference values fall back to English. If saving fails, check access to the profile and available disk space.

## Install, build and upgrade

[Choose a desktop package and set up your first session](../guides/en/start.md) · [Upgrade Vimber](../guides/en/start.md#upgrade) · [Install and update plugins](../guides/en/updates.md)

Vimber and Pocket keep their existing application identifiers and pairing records. The Mac profile defaults to `~/.vim-canvas/`. After moving the app, open `:mcp` and press `c` on the grant to repair and apply changes. Update any manually configured executable paths separately. Quit the running app normally before replacing it.

On Apple silicon, Full includes tmux. Install tmux separately for a standalone Mac build (Intel or Apple silicon). [Linux](../guides/en/start.md#linux) and [WSL 2 with WSLg](../guides/en/start.md#windows) use tmux 3.2+ in the same distribution. Replace `⌘` below with `Ctrl+Alt` on those platforms. To run an agent, put one CLI on your login shell’s `PATH` and complete its login and initial workspace confirmation in Terminal.

For Linux or WSL see [Build on Linux](../guides/en/start.md#linux-build). For a Mac source build, install Xcode Command Line Tools, Node.js 22.14 or a newer 22.x with npm, and stable Rust with Cargo (the locked dependencies require Rust 1.97+).

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

The default build works independently. Install signed `.vimber` files through `:plugins` or use a distribution with both [official drivers](plugins/DRIVERS.md). See the [release guide](../RELEASING.md).

## First project and session

1. Type `:add ~/Projects/example`. If no folder matches, Enter creates the folder, including missing parents, and adds it to the canvas. Otherwise Enter adds the highlighted match. To use your exact new name instead, press ↑ from the first suggestion to select **Create and add**. Tab enters a folder, `Ctrl W` goes up and Esc cancels without creating anything.
2. Press `o` to choose a CLI. Codex, Claude Code, Pi, Droid and Grok Build have integrated session handling. Vimber also discovers installed tools such as Kimi Code, ZCode, DeepSeek Harness, MiMo Code and Devin. Tool support varies. Use `:new grok Review tests` to create a named Grok session.
3. Select a card with `h j k l`. Enter reads it, `i` interacts and `Shift Z` zooms. Press `⌘;` to return to the canvas. Leave an unfinished session running and select another one.
4. Press `⌘K` to search all projects. Press Enter to read the match or `⌘ Enter` to locate it. The display adds numbers such as `#2` for duplicate titles. Use `:b #2 Checkout` to locate one without renaming it.

The shorthand `:~/Projects/example` works too. Relative paths start in your home folder. Existing files stay untouched. Adding a project does not initialize Git or launch an agent.

The project color appears in the header and sidebar. Card labels identify agents and states. A dashed outline marks pending or suspended work. A highlighted outline marks selection. Waiting and failed sessions have distinct indicators.

## Find work that needs you

The top session list includes archived sessions across projects, excluding notes and shared documents. **Pending** finds sessions requiring an answer, login, approval or attention after an error. **Running** includes starting and active work. A running Codex session can also have an unanswered question. Enter interaction and press `Shift ←` to answer it. Work Station counts tasks separately.

Click **Unread** to see sessions with a new reply. Each card counts once and shows the age of its latest completed turn, for example **Unread · 3m ago**. Hover for the completion time. Vimber uses the CLI event time when available and otherwise estimates it from a change to **Turn complete**. Idle time alone never triggers an unread reply.

- Codex, Claude Code, Droid, Pi and Grok Build report turns through their hooks, extensions or session logs. New Qwen Code and GitHub Copilot sessions can also report turns through the [per-launch hooks](#clis-that-support-shared-context), even without a linked document.
- OpenCode, MiMo Code, Kimi Code, Gemini CLI, ZCode, Aider and Crush use recognizable reply and input controls in the live terminal. Times are approximate. A different CLI version, theme, language or a narrow pane can hide those controls. Other terminals without a recognized finish signal show activity only.
- Login, trust, tool approval and failed or interrupted requests do not create unread replies. An earlier unread reply can still be waiting. Turn detection does not enable automatic input or history restoration for a terminal-only session.

Use `]u` and `[u` to jump across projects. This expands folded groups and restores archived cards. To read an archived result in place, use `Enter` in the session list. Selecting a card or locating it with `⌘Enter` keeps the reply unread. Opening it with `Enter`, connecting with `i` or following live output in the foreground marks it as read. Vimber saves this state across launches.

In the sidebar enable **Sessions only** to hide notes and shared documents. Choose a quick status filter or open the filter menu. While the list has focus, `t` toggles session-only mode, `f` opens filters, `j/k` or arrows move, Enter applies and Esc cancels. Filtering does not modify projects or sessions. Use the eye to toggle project visibility, Option-click to show only one, and `:showall` to restore all. Hidden projects keep their processes and saved links. Hiding also affects [MCP access](MCP.md#scope-and-visibility).

| Action | Shortcut |
| --- | --- |
| Next or previous pending session | `]a` or `[a` |
| Next or previous unread reply | `]u` or `[u` |
| Next or previous completed turn, including read replies | `]d` or `[d` |
| Read, interact or zoom | Enter, `i` or `Z` |
| Switch agent, Neovim or yazi in a session | `⌘i`, `⌘e` or `⌘y` |
| Add a line in the agent prompt | `Shift Enter` |
| Answer a queued Codex question while work continues | `Shift ←` in the Codex terminal |
| Preview a local HTML report from any agent | `⌘P` in AGENT mode |
| Paste text or an image while interacting | `⌘V`, then inspect the attachment or path before sending |
| Move a card | `H J K L` |
| Archive and undo | `dd` and `u` |
| Open a draft | `cc` |
| Rename | `r` or `:rename` |
| Select multiple cards | `v` |
| Open keyboard help | `?` on the canvas |
| Return to the canvas | `⌘;` |

While interacting, the agent receives ordinary typing, including shifted punctuation. Escape goes to the CLI. The focus and shortcut strip at the bottom show the current mode. Sidebar actions differ from canvas shortcuts. In the sidebar use `c` to copy or fork, `a` to archive, `l` to restore, `s` to stop and `d` to review deletion. Check the selected card before confirming.

### Read without sending

Use `h/l` to move between sessions in reading order. Archived entries cycle separately. `j/k` scroll one line, `Ctrl D/U` scroll half a page and counts such as `3j` work. `gg` jumps to the top. `G` clears search and follows the latest output. Enter `/`, type and press Enter for a case-insensitive literal search. `n/N` move between matches and Esc clears search. Tab switches local history and terminal records when available. `i` goes interactive and `q` returns with the selection retained.

### Paste a screenshot or inspect a Codex image

Copy the image itself and focus the AGENT prompt. Press `⌘V` once. For Codex, Claude Code, Grok, Droid and Pi, Vimber forwards `Ctrl V` and the CLI reads the clipboard. Check the attachment or local path before sending. If it is missing, try the same CLI and its image shortcut in a regular terminal.

Click a local image link in a Codex reply. When Codex reports it cannot display the image, Vimber can preview images generated in the current session and project images linked from recent visible final replies. Use `⌘Enter` to expand, `←` / `→` to browse, `p` to see the path and `Esc` to shrink or close the tab. A narrow window uses the whole terminal.

Supported PNG, JPEG, GIF and WebP images are limited to 16 MiB, 24 megapixels and 16,384 pixels per side. Remote images are never fetched. Ambiguous paths, files outside the allowed locations and unreadable images keep their normal path actions.

### Preview local HTML in any agent

In the desktop AGENT view, click **HTML** or press `⌘P`. Pick a recent local page with `j` / `k` and Enter, or use **Choose HTML file…** to open a file on your Mac. This also works with a custom CLI that has no session log or file viewer.

- Click a visible local `.html` or `.htm` path to go straight to the page. Vimber also checks styled Markdown labels against verified session replies. If several pages have the same label, select one by path.
- Read beside the terminal, or below it in a narrow window. Press `⌘Enter` to expand. With the preview focused, `Esc` collapses it, then closes it. Click the terminal or press `⌘I` to type alongside the page. **View source** shows the same saved snapshot. **Reload** reads the file again.
- Codex keeps its own document tabs and shortcuts. Click a Codex file link to use its tab. For the shared viewer, hold `⌘` and click a visible local path, or press `⌘P`. The original Codex text reader stays available when the tab cannot be matched.

Pages open with scripts off. Choose **Enable interaction** only for a page you trust. **Stop scripts** restores static reading. The offline preview supports local images, styles and in-page links. Remote requests and navigation to other pages are blocked.

Vimber looks for links in the attached terminal and, when available, recent visible replies from the same session. Automatic discovery covers ordinary project files, `.report/<run>/` folders in the project or other checkouts under your home folder, and `~/.local/share/agent-reports/<project>/<run>/`. Use the file chooser for other locations. Save pages as UTF-8 up to 32 MiB and put supporting files in the adjacent `assets/` directory.

### Resume or stop

Closing Vimber can leave the terminal running. A computer restart ends the terminal and any running turn. A card with a saved session ID can still reopen the conversation if the CLI supports it and the original record and project are available. Press `i` for the full terminal or `Shift Z` for the enlarged card. Check the last reply before asking the agent to continue.

- Click **Saved chat** or press `⌘⇧U` to read the saved conversation, including while the terminal is starting. Press `i` to return to the same view. On the canvas, press Enter to read and Tab to switch sources when available.
- `⌘U` opens terminal scrollback, which can be empty after a reboot. For resumed Codex sessions, Vimber requests inline output if the CLI supports it so earlier lines remain scrollable.
- For built-in agents, the reader checks the last 16 MiB of the local log. If a question or reply is missing, it checks earlier blocks up to 128 MiB in total. It skips oversized records and shows up to 2 MiB of text. A previous snapshot is a preview and cannot restore a missing conversation.

`:resume` reconnects the current card. `:resume all` targets exited, suspended or failed sessions in the current project. `:restart` or `⌘r` in the terminal asks before restarting the selected process with its saved conversation. `:stop` retains the card and draft. Check the scope before confirming `:kill` or `:shutdown`. Stop legacy automatic workflows from their own page. A completed turn reports CLI activity, not a verified outcome.

### Resources and motion

The lower sidebar shows session memory and free disk space. Shared or incomplete measurements can be approximate. Use `:fps` to toggle frame diagnostics, `:motion` to preview transitions, `:set motion=off` to turn them off and `:set motion=auto` to respect macOS Reduce Motion.

## Forks

Choose `Space F`, `:fork` or sidebar `c`. For example, use `:fork pi,claude`, select the last turn to include and press `v` to inspect the selected text. Save with `⌘ Enter` to create pending cards. `Shift ⌘ Enter` saves and previews a send, which needs separate confirmation. Escape cancels the current step.

- Move the inclusive cutoff with `j/k`, `g/G` or `/`. Toggle targets with `x p c d b` for Codex, Pi, Claude, Droid and Grok Build.
- Use `1 2 3` for all available turns, a selection or an edited excerpt. Space toggles a selected turn. `n` toggles native Codex forking where supported and `t` chooses a handoff draft.
- `w` selects a shared directory or separate Git worktrees. A separate worktree needs an existing commit at the repository root. It starts at confirmed HEAD, independently of the conversation cutoff. Uncommitted changes stay behind. Worktrees are created on save.
- `i` adds a follow-up and `r` can insert a comprehension check in an empty draft. `[f` returns to the original, `]f` selects a child and `:origin` inspects the saved snapshot.
- Snapshots under `~/.vim-canvas/forks/` are local plaintext with mode `0600`. Handoff text may also appear in layout drafts or launch arguments. Later messages on the parent do not enter existing snapshots. Review context before sharing it with a different agent.

## Drafts and shared documents

Write the next instruction in a draft, then preview the target and text before submitting. Keep personal notes private. For shared context create Markdown with `Space d` or `:md Release notes`. Use `e` to edit in Neovim, `:w` to save and `:wq` to save and quit. Only saved text is shared. Use `:mdpath` and `⌘C` to copy the path.

Link from the document or session with `Space l`, `gl` or `:link`. `:unlink` lists existing links. Check the affected sessions before changing links. Automatic delivery depends on the CLI. See [which ones support it](#clis-that-support-shared-context). Removing a link changes future prompts and cannot recall information already sent. Template fields accept English names such as `{{project}}` and `{{title}}` as well as their established Chinese equivalents. Keep custom template content unchanged when switching languages.

### CLIs that support shared context

When you open a session from the canvas, Vimber connects shared context to that one process. It never edits your CLI configuration. Your own hooks and instruction files keep working.

| CLI | What you need | How it works |
| --- | --- | --- |
| Claude Code, Droid, Pi | Nothing | A hook adds the text before every prompt |
| Codex | Trust the hook once in `/hooks` | A hook adds the text before every prompt |
| GitHub Copilot | 1.0.111 or later | A hook adds the text before every prompt |
| Qwen Code | 0.14.0 or later | A hook adds the text before every prompt |
| OpenCode | 1.2.9 or later | The CLI rereads the linked files on every prompt |
| MiMo Code | Nothing, tested with 0.1.0 | The CLI rereads the linked files on every prompt |
| Kimi Code, Gemini CLI, ZCode | [One hook in your own settings](#add-the-hook-once) | A hook adds the text before every prompt |
| Grok Build, Aider, DeepSeek Harness, Devin, Cursor Agent, Crush | See [the manual way](#share-a-document-by-hand) | No automatic delivery yet |

- **Version check**: Vimber runs `--version` when you open a Copilot, Qwen or OpenCode session. An older release still opens, without shared context.
- **OpenCode and MiMo**: these CLIs do not report what they read. The link panel shows `Read on every prompt` and never `Provided to CLI`. A document over 32 KB is replaced by a command that prints the full text, shown as `Long · Read on demand`. If your login environment already sets `OPENCODE_CONFIG_CONTENT` or `MIMOCODE_CONFIG_CONTENT`, Vimber keeps your value and that session receives no shared context.
- **`Not connected · Open a new session`**: the session started without shared context, or the CLI has exited. Press `o` to open a new one and link the document again. If that one is not connected either, check the version and the variables above. Sessions opened by an older Vimber also need a new one.
- **Custom commands**: an entry in `agents.json` works when both its `id` and the program file name match the original CLI, for example to add flags to `qwen`. A wrapper with another name is not connected.

#### Add the hook once

Kimi Code, Gemini CLI and ZCode have no suitable option for a single launch, so add the following to your own settings. If the file already has `hooks`, merge them and keep what is there. Save, then open a new session. The command only adds context in the matching session opened by Vimber. It prints nothing when you use the CLI elsewhere. Tested with Kimi Code 2.11.1, Gemini CLI 0.74.1 and ZCode 0.18.4.

Vimber checks the command under the expected prompt event. A comment, a disabled hook or a different event does not connect the session. For a custom wrapper, check the receipt after your next prompt. Terminal reply detection works independently of this hook.

For Kimi Code, append this to `~/.kimi-code/config.toml`.

```toml
[[hooks]]
event = "UserPromptSubmit"
command = '[ "$VC_AGENT" != kimi ] || exec "$VC_STATUS_DIR/../hooks/vc-consensus.sh"'
timeout = 5
```

For Gemini CLI, add this to `~/.gemini/settings.json`.

```json
{
  "hooks": {
    "BeforeAgent": [
      {
        "hooks": [
          {
            "name": "vimber-context",
            "type": "command",
            "command": "[ \"$VC_AGENT\" != gemini ] || exec \"$VC_STATUS_DIR/../hooks/vc-consensus.sh\"",
            "timeout": 5000
          }
        ]
      }
    ]
  }
}
```

For ZCode, add this to `~/.zcode/cli/config.json`.

```json
{
  "hooks": {
    "enabled": true,
    "events": {
      "UserPromptSubmit": [
        {
          "hooks": [
            {
              "type": "command",
              "command": "[ \"$VC_AGENT\" != zcode ] || exec \"$VC_STATUS_DIR/../hooks/vc-consensus.sh\"",
              "timeoutMs": 5000
            }
          ]
        }
      ]
    }
  }
}
```

#### Share a document by hand

These CLIs have no reliable automatic route yet. Select the document, enter `:mdpath`, copy the path and ask the CLI to read that file before it answers. Ask again after you edit it. The canvas cannot show whether it was read.

| CLI | Why it is not automatic |
| --- | --- |
| Grok Build | The prompt hook runs, but its output [never reaches the model](https://github.com/xai-org/plugin-marketplace/issues/342). Tested with 1.0.116. |
| Aider | It has no prompt hook, and `--read` disables the `read` list in your own configuration. Enter `/read-only <file path>` once in the session. Every later prompt includes the latest text. |
| DeepSeek Harness | The terminal UI comes from a third party and the plugin API is still a release candidate, 0.4.0-rc.1. |
| Devin | `--config` replaces your whole configuration. It needs a login and has not been tested. |
| Cursor Agent | A [prompt hook](https://cursor.com/docs/hooks) can allow or block a prompt but cannot add text. |
| Crush | The output of the prompt hook is ignored. A [change upstream](https://github.com/charmbracelet/crush/pull/3825) was not merged. |

## Review with Codediff

Open `Space g`, `:diff` or `Shift ⌘ G` in a session. Review the correct card, branch and directory before writing.

| Keys | Behavior |
| --- | --- |
| `1 2 3 4` | Uncommitted workspace, session-related changes, staged changes and committed changes versus local main |
| `b w B L` | Sessions, worktrees, local branches and recent commits outside main |
| `j/k`, `/`, Enter, `h`, Tab | Select and filter files, enter code, return to the list or move focus |
| `[c`, `]c`, `J/K` | Jump by hunk or file |
| `v`, `f` | Toggle split view or the file list |
| `s`, `S` | Stage a file or hunk. In the staged view unstage while preserving working files. |
| `c`, `⌘ Enter` | Review the whole index, write the message and confirm a local commit. Escape keeps the current draft. |
| `p`, `P` | Preview pull or push. Verify the remote and branch before confirming. |
| `r`, `?`, Esc, `q` | Refresh, help, back or close |

## Work Station and plugins

[Update from a file](../guides/en/updates.md#file) · [Troubleshoot missing updates](../guides/en/updates.md#problems) · [Roll back or restore a bundled plugin](../guides/en/updates.md#rollback)

Press `Space w` or `:work`. Press `s` for sources, then `a` to add Outlook, Feishu or a local package. Linear is included. Use the [source guide](plugins/SOURCES.md) for login, task scope and an offline example. Check the issue, destination, agent and instructions before dispatch. For paired work, prepare shared context and acceptance criteria, then review implementation and verification evidence independently. Keep the source and issue version visible when accepting changes.

Press `w` in Work Station to choose an on-call scope. Preview with `t` and review what a session may receive. Review proposals manually. The [plugin guide](plugins/README.md) explains daily briefs, custom views, agent preferences, personal mappings and offline feeds. In `:plugins` inspect signatures, update sources and pins. See [driver lifecycle](plugins/DRIVERS.md) for upgrades and rollback.

## Settings, appearance and integrations

- Press `⌘,`, `:settings` or `:keys` to search actions and inspect defaults. Use the language menu directly. Open the configuration editor with `Space ,` and use `⌘1`, `⌘2` or `⌘3` for appearance, keymaps or the original configuration.
- To resize the project and resource sidebar, press `⌘,` and search for **Sidebar width**. Press Enter, change `# sidebar_width 250` to `sidebar_width 320` in `appearance.conf` (`⌘1`) and save with `:w`. The default is 250 px. Use a whole number from 200 to 480. A narrow window reserves 600 px for the canvas and restores your width when space allows.
- Try `:set sidebar_width=320` from the canvas. Use `:set sidebar_width?` to check the width and `:set sidebar_width&` to return to the saved value.
- Terminals are drawn with the GPU by default. This uses less CPU while an agent updates the screen, and more memory. Try `:set gpu=off` or save `gpu_acceleration off` in `appearance.conf` for standard rendering. Vimber also switches by itself if the GPU is unavailable, without interrupting the session.
- Use `:set` to inspect appearance and `:set opacity=0.65` for a temporary change. Press `Space C`, `:colorscheme` or `⌘⇧,` for [themes](THEMES.md). Theme and language choices are independent.
- `:mobile` opens per-device grants, relay settings and pairing. In Pocket you can [queue a follow-up, add an instruction to the current turn or stop a reply](pocket/README.md#while-an-agent-is-running), [read an HTML report](pocket/README.md#preview-html-from-your-mac) or [add a project](pocket/README.md#add-a-project). The Mac retains control of the working directory, CLI accounts and running sessions.
- `Space M` or `:mcp` opens [local CLI access, proposals and activity](MCP.md). Press `n` for a new grant (read-only by default), then `Ctrl Enter`. Press `c` to connect an existing grant. Select trusted CLIs with `Space` and press `Ctrl Enter` to update their personal settings. Keep Vimber open and reconnect or start a new CLI session.
- Set `VIM_CANVAS_HOME` for a separate app profile. Keep isolated fixtures on their own `VIM_CANVAS_SOCKET`. Project files, CLI credentials and account histories are managed separately.

## Verify a development build

Run from `app/`. Use an isolated profile for native checks. Keep E2E binaries out of releases.

```sh
npm ci --ignore-scripts
npm test
npm run build
(cd pocket && npm run build)
(cd ../relay && npm ci --ignore-scripts && npm test)
(cd src-tauri && cargo test --locked --features e2e -- --test-threads=4)
(cd src-tauri && cargo build --locked --features e2e,tauri/custom-protocol)
node test/native/add-project.mjs src-tauri/target/debug/vim-canvas
# With Neovim, check the sidebar width, validation and restart behavior
node test/native/settings.mjs "$(mktemp -d)"
# With Yazi, check GPU rendering, live switching, the fallback and picture previews
VC_TEST_BINARY=src-tauri/target/debug/vim-canvas node test/native/gpu-renderer.mjs ../.e2e/runs
python3 -B test/agents/agent_html.py ../.e2e/runs/agent-html
# Check that the file choosers work, and explain themselves after the running app was replaced
python3 -B test/agents/file_chooser.py ../.e2e/runs/file-chooser
# With Claude Code and Pi installed, check both CLIs using a local model stub
python3 -B test/agents/agent_html.py ../.e2e/runs/agent-html-installed --installed
```

The full session-switcher test covers a running Codex session with queued questions, then opens a Work Station brief. The language test also exercises Codediff. Use signed drivers for these two checks. With the debug build above, point `WORK_STATION_PACKAGE` and `CODEDIFF_PACKAGE` at the two signed files. Prepare a temporary full build to leave your standalone binary intact.

```sh
sandbox="$(mktemp -d)"
cp src-tauri/target/debug/vim-canvas "$sandbox/Vimber"
node plugins/seed.mjs "$sandbox/Plugins" "$WORK_STATION_PACKAGE" "$CODEDIFF_PACKAGE"
VC_TEST_BINARY="$sandbox/Vimber" node test/native/session-switcher.mjs "$sandbox"
VC_TEST_BINARY="$sandbox/Vimber" node test/native/language.mjs "$sandbox"
```

To check [shared context](#clis-that-support-shared-context) with supported versions of CLIs on your PATH, run `python3 -B test/agents/context.py --binary src-tauri/target/debug/vim-canvas --artifacts "$(mktemp -d)"` with the debug build above. It needs Python 3.9 or later, tmux and Neovim. It links, edits and unlinks a document on the canvas and compares what each CLI sends to a local stand-in model, inside a temporary home folder and a private tmux server. Droid is left out because it needs a login. Use `--only qwen kimi` to choose CLIs and `--cli "zcode=node /path/to/zcode.cjs"` to test another version or command.

Add `--turns` to run the terminal reply checks instead. The local model rejects the first request and holds the retry while you are on the canvas. The test checks completion, unread navigation, reading, interacting and restarting the desktop. It then cancels a request, immediately returns to the canvas and verifies that only the next successful reply becomes unread. It skips CLIs missing from PATH.

See the [Pocket checks](pocket/README.md#local-regression), [MCP checks](MCP.md#test-from-the-app-directory) and [official driver checks](plugins/DRIVERS.md#native-checks) for other flows.
