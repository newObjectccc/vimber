# Start on a Mac

On an Apple silicon Mac, start with Vimber Full and one agent CLI you are signed in to. Open a project, start your first session and reconnect to the same terminal using the keyboard.

<a id="archives"></a>

## Download and open Vimber

Under **Assets** on a stable [GitHub Release](https://github.com/newObjectccc/vimber/releases), look for the file ending in `-full-arm64.zip`. If you see only **Source code**, wait for a desktop package or [build from source](#build).

| Download | When to choose it |
| --- | --- |
| `Vimber-<version>-full-arm64.zip` | **Recommended.** Includes tmux, Work Station and Codediff |
| `Vimber-<version>-arm64.zip` | You have tmux and want to [choose your plugins](workflows.md#drivers) |
| `Vimber-Plugin-Kit-<version>.zip` | Node.js tools and samples for [plugin authors](plugins.md), no desktop app |

Download the ZIP and `SHA256SUMS.txt` from the same release. In the download directory, substitute the actual filename and compare the full digest with the entry for that exact file.

```sh
shasum -a 256 Vimber-0.2.5-full-arm64.zip
```

If the digest matches, unzip the archive, move `Vimber.app` into Applications and open it. To upgrade, quit Vimber first and keep `~/.vim-canvas/`. Stop if the digest differs or macOS cannot verify the developer. Files marked `-local` are for testing on the build machine only.

<a id="ai"></a>

## Ask your AI assistant to install Vimber

Copy this prompt to your assistant. Sign in yourself when prompted.

```text
Help me install Vimber on my Mac. Check for Apple silicon and an existing copy.
Use only the latest stable release at https://github.com/newObjectccc/vimber/releases
and its Vimber-<version>-full-arm64.zip and SHA256SUMS.txt.
Check the digest, then verify the extracted app’s Developer ID and Gatekeeper assessment.
Stop if the release is unavailable, private or fails verification. Keep Mac security on.
Ask before installing or replacing anything. Preserve ~/.vim-canvas/. Full includes tmux.
Use my existing agent CLI. If missing, ask which I want. Leave sign-in to me.
Guide me through :add, starting a session with o, and checking both plugins in :plugins.
```

<a id="tools"></a>

## Prepare one agent CLI

Use `Tab` to move and `Enter` to select on the welcome screen. If both tmux and an agent CLI are detected, [add a project](#session). Full uses your existing tmux when available and falls back to its bundled copy. For a standalone or source build, install tmux yourself, for example with `brew install tmux`.

If no CLI is found, choose **Copy setup prompt for AI** for help. Or install one CLI and sign in from your usual terminal, then choose **Rescan** in Vimber. To check for Codex, for example, run the following commands.

```sh
command -v codex
codex --version
```

Vimber uses the CLI’s account and usage limits. Neovim is optional for settings and shared notes. Yazi is optional for file browsing.

<a id="language"></a>

## Choose your language

The desktop opens in English if you have no saved preference. Choose **简体中文** on the welcome screen, use **Settings → Language → 简体中文** or enter `:language zh-CN` on the canvas. Use `:language en` to switch back. Changes apply immediately and persist across launches. Project names, drafts and terminal output keep their original text.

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

<a id="build"></a>

## Build from source

Start here if you have the Vimber repository. Install tmux, Xcode Command Line Tools, stable Rust and Node.js 22.14 or a newer 22.x. Run this from the repository root. No plugin checkout or release key is needed.

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

This builds the standalone desktop. A fresh install will have a welcome screen. An existing profile opens its saved projects from `~/.vim-canvas/`. Close any other running build that uses that profile first.

<a id="help"></a>

## If something is missing

- **Empty CLI list.** Check the login shell’s PATH and start the CLI there. Reopen Vimber after a PATH or proxy change. Already running processes keep their old environment.
- **No Space w or Space g.** Check `:plugins` for installed, enabled drivers. Install a signed package or use a full build. See [the offline ticket walkthrough](workflows.md#ticket).
- **Card has a preview but no history.** Keep its files. Restore the matching local history before pressing `i` again. A generic terminal integration may only reconnect to a live process.
- **Unexpected shortcut.** Open `⌘,` and search for the action to see the active key. The [shortcut guide](keys.md) shows defaults.
