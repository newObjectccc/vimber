# Start on a Mac

On an Apple silicon Mac, start with Vimber Full and one agent CLI you are signed in to. Open a project, start your first session and reconnect to the same terminal using the keyboard.

<a id="requirements"></a>

## Check your Mac and required tools

**Vimber 0.2.6 for desktop supports Apple silicon Macs (arm64) only.** Intel Macs, Windows, WSL and Linux are unsupported. Check the chip and macOS version in About This Mac, then choose About Safari in the Safari menu. These read-only commands show the same information in Terminal.

```sh
sw_vers -productVersion
/usr/sbin/sysctl -n hw.optional.arm64
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' /Applications/Safari.app/Contents/Info.plist
```

1. The first line shows macOS. Both arm64 packages have a native deployment target of **macOS 11.0**. That number alone cannot guarantee every feature works on older systems.
2. The second line should be `1` on Apple silicon. If it differs or the property is missing, double-check the chip in About This Mac.
3. The third line shows Safari. Vimber uses the system WKWebView and targets Safari 16. Recognizing issue IDs in briefings and some Vim searches also need [regular expression lookbehind introduced in Safari 16.4](https://webkit.org/blog/13966/webkit-features-in-safari-16-4/). Use Software Update to get Safari 16.4 or later. Testing used macOS 26.5.2 and Safari 26.5.2. Earlier versions have not been verified individually.

Allow at least 900 × 560 logical points for the main window. Your account needs write access to `~/.vim-canvas/` and access to the project folder.

| Task | What it needs |
| --- | --- |
| Open the canvas and add projects | Open the app. You can start without a Vimber account or a Git repository. |
| Start or reconnect to a terminal | Requires tmux. Full checks your login shell’s `PATH` first, then uses its bundled 3.7c. Install tmux separately for Standalone and the default source build. Check with `tmux -V`. Testing used 3.7c. Older versions have not been checked individually. |
| Run an agent | Bring one working CLI such as Codex, Claude Code, Droid, Pi or Grok Build. Configure its login, model and network access in Terminal. Vimber uses that tool’s permissions and quota. [Shared notes have per-CLI version requirements](settings.md#notes). |
| Edit and browse (optional) | `⌘E` and editing shared notes or settings inside Vimber require Neovim (`nvim --version`). `⌘Y` requires Yazi (`yazi --version`). Both use tmux. LazyGit in the screenshot is optional. |
| Review changes and verify work (optional) | Git operations in Codediff and Work Station use `/usr/bin/git`. Check `/usr/bin/git --version`. If needed, install Command Line Tools with `xcode-select --install`. Automatic verification also needs a clean, exclusive Git working tree with an initial commit. |
| Install plugins or read tickets (optional) | Full includes Work Station 1.5.0 and Codediff 1.1.0. Standalone accepts signed `.vimber` files offline without Node.js. GitHub downloads and updates need network access. Authorize each [online source](workflows.md#sources) you use. The offline example needs no account. |
| Connect a phone (optional) | Live [Pocket sessions](pocket.md#requirements) need the Mac app running and a private relay. Desktop use alone needs no relay, Docker or phone. |

SQLite ships with the app. Homebrew is one way to install additional tools. Follow your CLI’s own instructions for any runtime it needs.

**Version reference.** On the test Mac, `--version` reported Codex CLI 0.180.0, Git 2.50.1, Neovim 0.12.5 and Yazi 26.9.1. Use these for comparison only. Automatic shared context has specific minimums for GitHub Copilot (1.0.111), Qwen Code (0.14.0) and OpenCode (1.2.9).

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
shasum -a 256 Vimber-0.2.6-full-arm64.zip
```

If the digest matches, unzip the archive, move `Vimber.app` into Applications and open it. To upgrade, quit Vimber first and keep `~/.vim-canvas/`. Stop if the digest differs or macOS cannot verify the developer. Files marked `-local` are for testing on the build machine only.

<a id="ai"></a>

## Ask your AI assistant to install Vimber

Copy this prompt to your assistant. Sign in yourself when prompted.

```text
Help me install Vimber on my Mac. Check the chip, macOS and Safari versions and any existing copy.
Only proceed on Apple silicon. Check the release requirements. Recommend updating Safari if below 16.4.
Skip developer and optional tools.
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

Build on an Apple silicon Mac. Skip this section if you downloaded the app.

- **Frontend and build commands** need Node.js 22.14 or a newer 22.x with npm. `npm ci` installs Vite and the Tauri CLI from the lockfile. You can skip global installs. A first build normally downloads npm packages and Rust dependencies.
- **Native builds** need Xcode Command Line Tools and stable Rust with Cargo. The locked `cargo-platform` 0.3.5 requires Rust 1.97+. This build used Node.js 22.20.0, npm 10.9.3 and Rust 1.101.0.
- **Running and testing** terminals needs tmux. Bring a CLI to run an agent. [Preparing a distribution](https://github.com/newObjectccc/vimber/blob/main/RELEASING.md) also covers full Xcode, Python 3 and release signing.

Run this from the repository root. No plugin checkout or release key is needed.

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
