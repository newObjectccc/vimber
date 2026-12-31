# <img src="docs/assets/mark.svg" width="40" align="absmiddle" alt="Four session cards on the Vimber canvas"> Vimber

**Manage agent terminals on a single macOS canvas with Vim keys.**

[简体中文](README.zh-CN.md) · [Requirements](#system-requirements) · [Install](#start-on-a-mac) · [Plugins](#install-and-update-plugins) · [Screenshots](#desktop-screenshots) · [Handbook](guides/README.md) · [Themes](#twelve-themes) · [Pocket](#continue-on-a-phone-or-tablet) · [Build a plugin](#build-a-plugin)

<a name="demo"></a>**36-second demo** · Watch four Codex sessions fix a receipt that rounds 9¢ up to 10¢.

https://github.com/user-attachments/assets/8f4fefbf-06ea-438e-a3ce-2e390d6a774f

I built Vimber for myself. I’m a Vim user, and I wanted to keep both hands on the keyboard while switching projects, checking on an agent, or typing a quick reply.

I built most of Vimber and its two plugins through vibe coding and wrote very little code by hand. I use `Space w` to open **Work Station**, pick an issue from Linear and hand it to an agent. When I want to see what the AI changed, I press `Space g` to open **Codediff** and review it one hunk at a time.

Vimber has been reliable in my daily work and does what I need, so I decided to open source it.

<details>
<summary>Sample canvas and keyboard shortcuts</summary>

[![Six sample sessions on a Vimber canvas, grouped by project in the sidebar. A bright border marks the selected card.](docs/canvas-en.png)](guides/en/start.md#session)

*Isolated demo project with simulated CLI output. [Watch a reply in place](docs/media/canvas.gif) · [Look up a shortcut](guides/en/keys.md) · [Desktop reference](app/README.md)*

</details>

## System requirements

**The desktop app currently supports Apple silicon Macs (arm64) only.** Start with [Full](#start-on-a-mac) and one agent CLI that works in Terminal, such as Codex or Claude Code. You can explore the canvas and add projects before setting up a CLI.

There is no desktop support for Intel Macs, Windows, WSL or Linux distributions such as Ubuntu, Debian, Fedora and Arch.

| Component | System and version |
| --- | --- |
| Vimber 0.2.7 | The native deployment target is **macOS 11.0**. Update system WebKit to [Safari 16.4](https://webkit.org/blog/13966/webkit-features-in-safari-16-4/) or later for briefings and Vim searches. Tested on macOS 26.5.2. Earlier versions have not been tested individually. |
| Pocket 0.2.9 · iPhone / iPad | Requires iOS 16.0+ or iPadOS 16.0+ and a separately installed, signed mobile app. |
| Pocket 0.2.9 · Android | Requires [Android 8.0 (API 26)](https://developer.android.com/tools/releases/platforms) or later. The current APK targets arm64-v8a. Update Android System WebView. The interface targets Chromium 105. |

| Tool | Status | Use and setup |
| --- | :---: | --- |
| Agent CLI | **Required** | To run an agent, install one CLI such as [Codex CLI](https://github.com/openai/codex#installing-and-running-codex-cli) or [Claude Code](https://code.claude.com/docs/en/setup#install-claude-code). Sign in and check network access in Terminal. |
| [tmux](https://github.com/tmux/tmux/wiki/Installing#binary-packages) | **Required** | For terminal sessions. Full includes 3.7c. For Standalone or the default source build, [download tmux 3.7c](https://github.com/tmux/tmux-builds/releases/download/v3.7c/tmux-3.7c-macos-arm64.tar.gz). |
| [Neovim](https://neovim.io/doc/install/#macos--os-x) | Optional | Press `⌘E` to edit files, shared notes or settings with `nvim`. [Download Neovim](https://github.com/neovim/neovim/releases/latest/download/nvim-macos-arm64.tar.gz) |
| [Yazi](https://yazi-rs.github.io/docs/installation/#homebrew) | Optional | Press `⌘Y` to browse files with `yazi`. [Download Yazi](https://github.com/sxyazi/yazi/releases/latest/download/yazi-aarch64-apple-darwin.zip) |
| [Codediff 1.1.0](#install-and-update-plugins) | Optional | Review changes in a Git repository. Included in Full. |
| [Work Station 1.5.0](#install-and-update-plugins) | Optional | View and assign tickets. Included in Full. For online tickets, connect to the service and grant access. |
| Git | Optional | Codediff reviews and automatic checks in Work Station use /usr/bin/git. Install [Apple’s Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools) if needed. |
| [Pocket](app/pocket/README.md#build) | Optional | For live mobile sessions, keep the Mac awake with Vimber running. The demo works offline. |
| [WSS relay](relay/README.md) | Optional | Both devices must reach the same relay for live sessions. Use [Node.js 22.14+](https://nodejs.org/en/download) or the [Docker](https://docs.docker.com/get-docker/) image, which includes Node.js. |

Linked tool names open setup guides. The download links provide archives for Apple silicon Macs. Vimber was tested with tmux 3.7c.

The packaged Mac app runs without Homebrew, Node.js, Rust, the full Xcode app, Vim or LazyGit. Your CLI may have its own dependencies.

[Check your environment and optional tools](guides/en/start.md#requirements) · [Build from source](#build-from-source)

## Start on a Mac

**[Get Vimber Full from Releases](https://github.com/newObjectccc/vimber/releases).** Choose the ready-to-run ZIP ending in `-full-arm64.zip`. You can [check your chip and software versions](guides/en/start.md#requirements) with three commands before installing.

1. Under **Assets** on the stable release, download the full ZIP and `SHA256SUMS.txt`. [Verify the ZIP](guides/en/start.md#archives), unzip it, move `Vimber.app` to Applications and open it.
2. Use `Tab` and `Enter` on the welcome screen. Vimber checks for tmux and local CLIs. If no CLI is found, install one, sign in from Terminal and choose **Rescan**. For help, choose **Copy setup prompt for AI**.

If you see only **Source code**, that page has no ready-to-install desktop app. Wait for a release or [build from source](#build-from-source).

<details>
<summary><strong>Copy this prompt to have your AI assistant help install Vimber</strong></summary>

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

</details>

<details>
<summary>Standalone app, developer tools and upgrades</summary>

- Choose `Vimber-<version>-arm64.zip` if you have tmux and want to pick your plugins.
- `Vimber-Plugin-Kit-<version>.zip` contains Node.js 22 tools for plugin authors. It has no desktop app.
- To upgrade, quit Vimber, replace the app and keep `~/.vim-canvas/`. Personal installations and pinned versions take priority.
- Use `:language zh-CN` to switch to Simplified Chinese or `:language en` to return to English. [Language settings](guides/en/start.md#language) also apply to recent plugins.

</details>

### Install and update plugins

On the canvas, type `:plugins` or press `Space` followed by uppercase `P`. Use `j` / `k` to move, `Enter` to open and `⌘Enter` to confirm.

- **Install** · Full includes both official plugins. In the standalone app, choose **Get from GitHub** or use **Install plugin…** to open a local `.vimber` file. Review its version and access before confirming.
- **Update** · Press `u` and choose **View update** to review and confirm. Checks cover bundled and local files by default. To check public releases, select **Update source → Use official GitHub → Save** for that plugin.
- **Offline or no public release** · Use **Update from file…** for official plugins. You can also [install and update community panels and task sources from files](guides/en/workflows.md#drivers).

### Your first session

1. Type `:add ~/Projects/Atlas`. Enter adds the highlighted folder or creates it and missing parents if nothing matches. To create the exact name you typed, press `↑` from the first suggestion and choose **Create and add**. Press `o` to pick a CLI.
2. Return with `⌘;`. Move with `h j k l`, press `Enter` to read, `i` to type or `Shift Z` to zoom in place. Press `?` on the canvas for help.
3. Press `⌘K` to search across projects or `]a` to jump to the next session needing attention. A Codex session can be **Pending** and **Running** at once. Press `Shift ←` in its terminal to answer queued questions.

While tests run in one card, you can reply in another. Quit and reopen Vimber on the same running Mac, select the original card and press `i` to [reconnect to its tmux session](guides/en/start.md#resume).

**Catch up on replies.** Choose [Unread](guides/en/start.md#unread) or use `]u` and `[u` to visit new replies across projects. Selecting a card keeps it unread. Press `Enter` to read it or `i` to interact.

## Review a result without leaving the terminal

Press **`⌘P` in any desktop agent** to open a local HTML report. Pick a recent page or choose a file on your Mac. Press `⌘Enter` to expand it, or `⌘I` to keep typing beside it. Scripts start off. [Preview controls and file limits](guides/en/keys.md#reports)

[![A local release report beside a custom CLI in Vimber. The report and terminal both show three sample checks.](docs/media/report-en.webp)](guides/en/keys.md#reports)

- **Share requirements.** [Link a Markdown note](#desktop-screenshots) to multiple sessions. Some CLIs use prompt hooks, others reread files or require manual setup. Codex asks you to trust the hook once in `/hooks`. [Check your CLI and version](guides/en/settings.md#notes).
- **Work with screenshots.** Paste with `⌘V` in a supported CLI and check the attachment before sending. In Codex, click a [local image link](app/README.md#paste-a-screenshot-or-inspect-a-codex-image) to inspect a result.

## Desktop screenshots

Seven sessions share the same brief here. Write yours with `Space d`, save it, then use `Space l` to [link it to the relevant sessions](guides/en/settings.md#notes).

[![Seven session cards share a linked Markdown note. Colored status labels and Vim directions stay visible on the canvas.](docs/media/desktop/shared-canvas.webp)](docs/media/desktop/shared-canvas.webp)

*These screenshots show the Chinese interface with private details hidden. Select a screenshot to enlarge it.*

<details>
<summary><strong>Find a session or a shortcut</strong></summary>

Press `⌘K` to search, `Space` to see the next key or `?` then `/` to search [keyboard help](guides/en/keys.md#canvas). Newer versions also include an **Unread** filter.

<p align="center">
  <a href="docs/media/desktop/session-search.webp"><img src="docs/media/desktop/session-search.webp" width="43%" alt="Session picker with filters, agent names and actions to read or locate a session."></a>
  <a href="docs/media/desktop/space-menu.webp"><img src="docs/media/desktop/space-menu.webp" width="16%" alt="The Space menu lists the next key for each action."></a>
  <a href="docs/media/desktop/shortcut-help.webp"><img src="docs/media/desktop/shortcut-help.webp" width="38%" alt="Search matches highlighted in keyboard help."></a>
</p>

</details>

<details>
<summary><strong>Inspect a Codex image in two views</strong></summary>

Open an image link in Codex. You can [inspect the image](guides/en/keys.md#agent) in the full terminal or zoom a card with `Shift Z` on the canvas. Use `⌘Enter` in the image preview to enlarge the picture itself.

<p align="center">
  <a href="docs/media/desktop/image-preview.webp"><img src="docs/media/desktop/image-preview.webp" width="49%" alt="A local illustration of a whale above a bookshop opens beside a Codex terminal."></a>
  <a href="docs/media/desktop/zoomed-session.webp"><img src="docs/media/desktop/zoomed-session.webp" width="49%" alt="The same image in a session zoomed in place with a control to return to the canvas."></a>
</p>

</details>

<details>
<summary><strong>Switch between Neovim, Yazi and the agent</strong></summary>

In a session, use `⌘E` for Neovim, `⌘Y` for Yazi and `⌘I` to return to the agent. The LazyGit window comes from the local Neovim setup.

<p align="center">
  <a href="docs/media/desktop/neovim.webp"><img src="docs/media/desktop/neovim.webp" width="49%" alt="Neovim with a user-installed LazyGit window showing a documentation change."></a>
  <a href="docs/media/desktop/yazi.webp"><img src="docs/media/desktop/yazi.webp" width="49%" alt="Yazi lists project files beside a preview of the release guide."></a>
</p>

</details>

## Twelve themes

[![The same workspace in twelve light and dark themes. Each preview includes its Vimber command.](docs/media/themes.gif)](guides/README.md#full-size-previews--主题原图)

Press `Space C`, preview with `j` and `k`, and use `Enter` to apply or `Esc` to cancel. Restore your own colors with `:colo config`. Try `:set sidebar_width=320` for long project names. [Save the width](guides/en/settings.md#appearance) or [match macOS and Neovim](guides/en/themes.md).

**Try the interactive handbook locally.** Run `open docs/index.html` from this repository to compare two themes, search shortcuts and check an `appearance.conf` snippet. The [Markdown chapters](guides/README.md) also work on GitHub.

## From ticket to commit

Open `:plugins` to install or enable the signed drivers. Both run with main-window privileges. Review the publisher and permissions first.

1. **`Space w` · [Work Station](https://github.com/newObjectccc/vimber-workstation)** — Pick a task and confirm its folder. Delegate directly with `g`, or give separate sessions the implementation and acceptance criteria. [Try an offline ticket](guides/en/workflows.md#ticket).
2. **`Space g` · [Codediff](https://github.com/newObjectccc/vimber-codediff)** — Compare the workspace, session and index. Press `S` to [stage one hunk](guides/en/workflows.md#diff). Check the **entire index** before confirming a local commit.

<p align="center">
  <a href="docs/media/desktop/work-station.webp"><img src="docs/media/desktop/work-station.webp" width="49%" alt="Work Station shows a Linear issue and controls for direct delegation or separate execution and review."></a>
  <a href="docs/media/desktop/codediff.webp"><img src="docs/media/desktop/codediff.webp" width="49%" alt="Codediff compares a JavaScript file side by side and offers to stage one hunk or the whole file."></a>
</p>

### Task sources

Press `s` then `a` in Work Station to manage sources. Linear is included. Install and authorize Outlook or Feishu before connecting.

| Source | What you can review |
| --- | --- |
| [Offline example](https://github.com/newObjectccc/vimber-source-example) | Two sample tickets and an editable JSON export, no account required |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | Open issues assigned to you, projects and comments |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | Flagged messages from one selected mail folder |
| [Feishu](https://github.com/newObjectccc/vimber-source-feishu) | Incomplete tasks assigned to you |

## Continue on a phone or tablet

Choose **Try demo** in [Vimber Pocket](app/pocket/README.md) to [review an approval](docs/media/pocket.gif) offline. Pair Android, iPhone or iPad through a [private relay](relay/README.md). Each device keeps its own language and permissions.

- [Queue a follow-up](guides/en/pocket.md#working) for the next turn or use **Send now** to add it to the current task. If the agent needs to stop first, Pocket asks for confirmation. **Stop** and **Send now** require an extra permission on the Mac.
- [Read an HTML report](guides/en/pocket.md#html) from a shared project without publishing it. Enable HTML preview for that device, even if replies are off.
- [Add an existing Mac folder](guides/en/pocket.md#projects) under the root you authorized.

## Build a plugin

From the Plugin Kit root or `app/`, run these commands with Node.js 22. The tools expect a new folder name and refuse to overwrite an existing package.

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

Install `my-counter.vimber` in `:plugins`. Open `:my-counter` and press `a`. The [panel tutorial](guides/en/plugins.md#panel) shows how to update it and localize the controls.

- [Panel API v2](app/plugins/PANELS.md) gives a sandboxed panel explicit grants and host-rendered controls.
- [Source API v1](app/plugins/SOURCES.md) maps a ticket export into Work Station. [JSON views](app/plugins/README.md) reuse existing data and shortcuts.
- [Official drivers](app/plugins/DRIVERS.md) integrate trusted native features. [MCP](app/MCP.md) gives individual clients scoped access and desktop-reviewed proposals.

## Build from source

On an Apple silicon Mac, install Xcode Command Line Tools, Node.js 22.14 or a newer 22.x with npm, and stable Rust with Cargo (the locked dependencies require Rust 1.97 or later). The first build downloads dependencies, including the project’s Tauri CLI. Running sessions also needs tmux and one agent CLI. Run from the repository root.

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

This builds the standalone app. See [Releasing Vimber](RELEASING.md) for local archives, the Plugin Kit and preloaded builds.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
