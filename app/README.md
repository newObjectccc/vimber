# Vimber desktop guide

[简体中文](README.zh-CN.md) · [Pocket](pocket/README.md) · [Themes](THEMES.md) · [MCP](MCP.md) · [Plugins](plugins/README.md)

Vimber is a macOS canvas for agent sessions. The sidebar lists projects. Each canvas can hold active terminals, pending tasks, personal notes and shared Markdown. Sessions use tmux so you can work on one card while others continue running.

## Choose your language

Vimber starts in English even on a Chinese-language Mac. Upgrading a profile without a language preference also starts in English. Press `⌘,` or click **Settings**, then select **Language → 简体中文** to switch. Use **设置 → 语言 → English** to switch back. You can also enter `:language` to find the setting, `:language en` for English or `:language zh-CN` for Chinese. Changes take effect immediately.

The desktop stores the preference in its profile and updates the canvas, help, settings, Mac plugin menu and supported plugins. Work Station 1.5.0, Codediff 1.1.0 and the 1.1.0 source packages support it. Check manually installed or pinned versions in `:plugins`. Pocket remembers its own choice.

Titles, drafts, documents, paths, commands, Git output, tickets and CLI messages retain the language in which they were created. Language changes never translate user data or restart a terminal. Unsupported preference values fall back to English. If saving fails, check access to the profile and available disk space.

## Install, build and upgrade

Vimber and Pocket keep their existing application identifiers and pairing records. The Mac profile defaults to `~/.vim-canvas/`. After moving the app update any hard-coded executable paths in MCP client settings. Quit the running app normally before replacing it.

For a source build use macOS, Xcode command line tools, Node.js 22.14+, stable Rust, tmux and at least one agent CLI on the login shell PATH. Install the CLI and complete its login and initial workspace confirmation in a terminal.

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

In the sidebar enable **Sessions only** to hide notes and shared documents. Choose a quick status filter or open the filter menu. While the list has focus, `t` toggles session-only mode, `f` opens filters, `j/k` or arrows move, Enter applies and Esc cancels. Filtering does not modify projects or sessions. Use the eye to toggle project visibility, Option-click to show only one, and `:showall` to restore all. Hidden projects keep their processes and saved links. Hiding also affects [MCP access](MCP.md#scope-and-visibility).

| Action | Shortcut |
| --- | --- |
| Next or previous pending session | `]a` or `[a` |
| Read, interact or zoom | Enter, `i` or `Z` |
| Switch agent, Neovim or yazi in a session | `⌘i`, `⌘e` or `⌘y` |
| Add a line in the agent prompt | `Shift Enter` |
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

### Preview local HTML in any agent

In the desktop AGENT view, click **HTML** or press `⌘P`. Pick a recent local page with `j` / `k` and Enter, or use **Choose HTML file…** to open a file on your Mac. This also works with a custom CLI that has no session log or file viewer.

- Click a visible local `.html` or `.htm` path to go straight to the page. Vimber also checks styled Markdown labels against verified session replies. If several pages have the same label, select one by path.
- Read beside the terminal, or below it in a narrow window. Press `⌘Enter` to expand. With the preview focused, `Esc` collapses it, then closes it. Click the terminal or press `⌘I` to type alongside the page. **View source** shows the same saved snapshot. **Reload** reads the file again.
- Codex keeps its own document tabs and shortcuts. Click a Codex file link to use its tab. For the shared viewer, hold `⌘` and click a visible local path, or press `⌘P`. The original Codex text reader stays available when the tab cannot be matched.

Pages open with scripts off. Choose **Enable interaction** only for a page you trust. **Stop scripts** restores static reading. The offline preview supports local images, styles and in-page links. Remote requests and navigation to other pages are blocked.

Vimber looks for links in the attached terminal and, when available, recent visible replies from the same session. Automatic discovery covers ordinary project files, `.report/<run>/` folders in the project or other checkouts under your home folder, and `~/.local/share/agent-reports/<project>/<run>/`. Use the file chooser for other locations. Save pages as UTF-8 up to 2 MiB and put supporting files in the adjacent `assets/` directory.

### Resume or stop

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

Link from the document or session with `Space l`, `gl` or `:link`. `:unlink` lists existing links. Check the affected sessions before changing links. Automatic delivery depends on CLI hook support. Removing a link changes future prompts and cannot recall information already sent. Template fields accept English names such as `{{project}}` and `{{title}}` as well as their established Chinese equivalents. Keep custom template content unchanged when switching languages.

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

Press `Space w` or `:work`. Press `s` for sources, then `a` to add Outlook, Feishu or a local package. Linear is included. Use the [source guide](plugins/SOURCES.md) for login, task scope and an offline example. Check the issue, destination, agent and instructions before dispatch. For paired work, prepare shared context and acceptance criteria, then review implementation and verification evidence independently. Keep the source and issue version visible when accepting changes.

Press `w` in Work Station to choose an on-call scope. Preview with `t` and review what a session may receive. Review proposals manually. The [plugin guide](plugins/README.md) explains daily briefs, custom views, agent preferences, personal mappings and offline feeds. In `:plugins` inspect signatures, update sources and pins. See [driver lifecycle](plugins/DRIVERS.md) for upgrades and rollback.

## Settings, appearance and integrations

- Press `⌘,`, `:settings` or `:keys` to search actions and inspect defaults. Use the language menu directly. Open the configuration editor with `Space ,` and use `⌘1`, `⌘2` or `⌘3` for appearance, keymaps or the original configuration.
- To resize the project and resource sidebar, press `⌘,` and search for **Sidebar width**. Press Enter, change `# sidebar_width 250` to `sidebar_width 320` in `appearance.conf` (`⌘1`) and save with `:w`. The default is 250 px. Use a whole number from 200 to 480. A narrow window reserves 600 px for the canvas and restores your width when space allows.
- Try `:set sidebar_width=320` from the canvas. Use `:set sidebar_width?` to check the width and `:set sidebar_width&` to return to the saved value.
- Use `:set` to inspect appearance and `:set opacity=0.65` for a temporary change. Press `Space C`, `:colorscheme` or `⌘⇧,` for [themes](THEMES.md). Theme and language choices are independent.
- `:mobile` opens per-device grants, relay settings and pairing. See [add a project in Pocket](pocket/README.md#add-a-project). The Mac retains control of the working directory, CLI accounts and running sessions.
- `:mcp` manages trusted clients, [project proposals](MCP.md) and activity. Grant the smallest useful scope and inspect target IDs, drafts and existing documents before applying anything.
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
python3 -B test/agents/agent_html.py ../.e2e/runs/agent-html
# With Claude Code and Pi installed, check both CLIs using a local model stub
python3 -B test/agents/agent_html.py ../.e2e/runs/agent-html-installed --installed
```

To check English defaults, Chinese persistence and signed plugins in a native window, place verified `work-station.vimber` and `codediff.vimber` in a `Plugins/` folder beside the test binary. Then run `node test/native/language.mjs "$(mktemp -d)"`. See the [Pocket checks](pocket/README.md#local-regression), [MCP checks](MCP.md#test-from-the-app-directory) and [official driver checks](plugins/DRIVERS.md#native-checks) for other flows.
