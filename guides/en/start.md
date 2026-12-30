# Start on a Mac

Put a project on the canvas, leave a terminal running, then return to the same session. The desktop app works on its own. Add the two drivers when you want tickets and Git review.

<a id="tools"></a>

## Check your tools

Use an Apple silicon Mac for the arm64 packages. In your regular login shell, check that **tmux** and at least one configured agent CLI can start. Use your own CLI in place of Codex.

```sh
tmux -V
command -v codex
codex --version
```

Homebrew users can run `brew install tmux`. Open the CLI once and complete its own sign-in. Vimber uses that account and its existing usage limits. Neovim is optional for settings and shared notes. Yazi is optional for file browsing.

<a id="build"></a>

## Build from source

Start here if you have the Vimber repository. Install Xcode Command Line Tools, stable Rust and Node.js 22.14 or a newer 22.x. Run this from the repository root. No plugin checkout or release key is needed.

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

This builds the standalone desktop. A fresh install will have an empty canvas. An existing profile opens its saved projects from `~/.vim-canvas/`. Close any other running build that uses that profile first.

<a id="archives"></a>

## Choose an archive

When the maintainer publishes a [release](https://github.com/newObjectccc/vimber/releases), choose an asset for your task. A GitHub source archive still requires the build above.

| Asset | Contents |
| --- | --- |
| `Vimber-<version>-arm64.zip` | Desktop canvas, notes and terminals |
| `Vimber-<version>-full-arm64.zip` | Desktop with Work Station and Codediff |
| `Vimber-Plugin-Kit-<version>.zip` | Node.js tools and examples for [plugin authors](plugins.md), no desktop |

Place the ZIP next to that release’s `SHA256SUMS.txt`. In the download directory, replace the example filename and compare the entire digest with the entry for that exact file.

```sh
shasum -a 256 Vimber-0.2.4-arm64.zip
```

Stop if the values differ. Unzip the verified archive, move Vimber to Applications, then open it. For an unidentified developer warning, check the publisher and build notes first. A locally signed test build may lack Apple notarization. You can build from the reviewed source above.

<a id="language"></a>

## Choose your language

The desktop opens in English if you have no saved preference. Use **Settings → Language → 简体中文** or enter `:language zh-CN` on the canvas. Use `:language en` to switch back. Changes apply immediately and persist across launches. Project names, drafts and terminal output keep their original text.

Work Station 1.5.0, Codediff 1.1.0 and the 1.1.0 source packages follow the desktop. If a plugin still uses the old language, check personal installs and version pins in `:plugins`. [Pocket has a separate preference](pocket.md#language).

<a id="session"></a>

## Open your first session

1. Type `:add ~/Projects/Atlas` on the canvas. **Check the highlighted choice before pressing Enter.** If nothing matches, Enter creates the folder and missing parents. If a folder is selected, Enter adds it. To create the exact name you typed, press `↑` from the first suggestion and choose **Create and add**.
2. Press `o`, select the CLI, and press `Enter`. The terminal opens in that folder. A real prompt uses your CLI account.
3. Press `⌘;` to leave the terminal. Use `h j k l` to select a card. Press `Enter` to read without sending keys, `q` to go back or `i` to interact.
4. Press `Shift Z` on the canvas to work in place. Return with `⌘;`. The card should stay where you left it.

In the folder picker use `Tab` to descend, `Ctrl W` to go up and `Esc` to cancel. Relative paths start at your home folder. Creating the project neither initializes Git nor launches an agent. If a file already has that name, choose another path. [Adding from Pocket](pocket.md#projects) requires an existing folder.

![A sample rollback question opens over the canvas while tests run on the next card. The sidebar includes two optional drivers.](../../docs/media/zoom-en.webp)

<a id="pending"></a>

## Find the session that needs you

Press `⌘K` to search sessions across projects. Choose **Pending** to see questions, approvals, login prompts and errors. **Running** includes work that is starting or in progress. A Codex session with two queued questions appears in both filters but counts once in each. Press `i` on that card, then `Shift ←` in Codex to answer without stopping the task.

<a id="unread"></a>

## Catch up on unread replies

When a reply finishes in the background, its card shows **Unread · 3m ago**. Click **Unread** in the title bar to see new replies across projects. Each session counts once. Vimber remembers what you have read when it reopens.

- **Keep an archived card off the canvas.** In the session list, press `Enter` to read it in place. Use `⌘Enter` to locate a card without marking it as read.
- **Move between cards.** Press `]u` for the next unread reply or `[u` for the previous one. These jumps expand groups and restore archived cards to the canvas. Selecting a card keeps it unread. `Enter` marks it read, as does a successful connection with `i`.
- **Revisit a completed turn.** Use `]d` or `[d` to include replies you have already read.

Hover over the time to see when the latest reply finished. Replies you follow live in the foreground count as read. New replies stay unread while you browse earlier output. The time appears only when Vimber can detect a completed turn.

To review a result alongside the terminal, [open a local HTML report](keys.md#reports). To share requirements across sessions, [link a saved note](settings.md#notes).

<a id="resume"></a>

## Pick up where you left off

Close and reopen Vimber. Select the same card and press `i`. Vimber keeps live sessions in its own tmux server. While the Mac is running, disconnecting the app leaves the terminal process running.

An exited process is different. Vimber checks the saved session ID, project and available local history for supported CLIs. A resumed conversation cannot restore unsaved process state. Use `Enter` to inspect the preview before deciding to resume.

<a id="help"></a>

## If something is missing

- **Empty CLI list.** Check the login shell’s PATH and start the CLI there. Reopen Vimber after a PATH or proxy change. Already running processes keep their old environment.
- **No Space w or Space g.** Check `:plugins` for installed, enabled drivers. Install a signed package or use a full build. See [the offline ticket walkthrough](workflows.md#ticket).
- **Card has a preview but no history.** Keep its files. Restore the matching local history before pressing `i` again. A generic terminal integration may only reconnect to a live process.
- **Unexpected shortcut.** Open `⌘,` and search for the action to see the active key. The [shortcut guide](keys.md) shows defaults.
