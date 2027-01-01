# <img src="docs/assets/mark.svg" width="40" align="absmiddle" alt="Four session cards on the Vimber canvas"> Vimber

**Manage agent terminals on one canvas with Vim keys on macOS, Linux and Windows via WSL 2.**

[简体中文](README.zh-CN.md) · [Requirements](#system-requirements) · [Install](#install-the-desktop-app) · [Plugins](#install-and-update-plugins) · [Screenshots](#desktop-screenshots) · [Handbook](https://newobjectccc.github.io/vimber/) · [Themes](#twelve-themes) · [Pocket](#continue-on-a-phone-or-tablet) · [Build a plugin](#build-a-plugin)

<a name="demo"></a>

**[Watch the 36-second demo](https://youtu.be/MI81TkvhYgs)** · [Download the Linux or WSL 2 preview](https://github.com/newObjectccc/vimber/releases/latest) · [Build on macOS](#build-from-source) · [Offline guide](guides/README.md)

Why did a 9¢ line item become 10¢? Watch four Codex sessions track down the rounding bug. Link one Markdown brief to several cards to give the agent writing the fix and the one testing it the same requirements.

- Press `]a` to jump to the next session waiting for an answer.
- Press `]u` to find an unread reply. Moving past a card keeps it unread. Press `Enter` to read it or `i` to reply.

[![Six sample sessions on a Vimber canvas, grouped by project in the sidebar. A bright border marks the selected card.](docs/canvas-en.png)](guides/en/start.md#session)

*Isolated demo project with simulated CLI output. [Watch a reply in place](docs/media/canvas.gif) · [Look up a shortcut](guides/en/keys.md) · [Desktop reference](app/README.md)*

**Two photos, one filename** · 28s

Only one photo made it into the album. Follow seven sessions as they use a shared Markdown brief to fix the import and verify that both photos appear.

https://github.com/user-attachments/assets/9a8798bd-24f5-4d90-8071-e129fcb008a4

**More demos** · Expand a title to watch

<details>
<summary><strong>From a session to the diff</strong> · Keyboard shortcuts · 19s</summary>

Find the fix among 21 sessions with `⌘K`, then press `Space g` to review the code and tests in Codediff.

https://github.com/user-attachments/assets/0644beaa-b79b-49aa-b6e0-65461c1f4dd3

</details>

<details>
<summary><strong>Blue Hour</strong> · HTML preview · 24s</summary>

Start with a sketch of Tokyo Tower in the terminal. Press `⌘P` to preview the album cover beside the session, then expand it to reveal the skyline.

https://github.com/user-attachments/assets/9cd7775b-2d04-452f-a338-ae67db23c21d

</details>

<details>
<summary><strong>Tokyo Tower at dusk</strong> · Vertical cut · 18s</summary>

Watch the same cover adapt to a narrow preview, from the first pixels to the city lights.

https://github.com/user-attachments/assets/d941b20a-6668-4f83-9808-d660228d9469

</details>

<details>
<summary><strong>Why did 9¢ become 10¢?</strong> · Four Codex sessions · 36s</summary>

Watch four Codex sessions track down and fix a rounding error on a receipt.

https://github.com/user-attachments/assets/8f4fefbf-06ea-438e-a3ce-2e390d6a774f

</details>

*The album demos use scripted sessions in a sample project. The test results, Git diffs and HTML previews come from local runs.*

I built Vimber for myself. I’m a Vim user, and I wanted to keep both hands on the keyboard while switching projects, checking on an agent, or typing a quick reply.

I built most of Vimber and its two plugins through vibe coding and wrote very little code by hand. I use `Space w` to open **Work Station**, pick an issue from Linear and hand it to an agent. When I want to see what the AI changed, I press `Space g` to open **Codediff** and review it one hunk at a time.

Vimber has been reliable in my daily work and does what I need, so I decided to open source it.

## System requirements

[The latest public release](https://github.com/newObjectccc/vimber/releases/latest) includes Linux and Windows (WSL 2) previews. On macOS, [build this version from source](#build-from-source). The Mac filenames below apply when signed builds are available.

| Desktop system | Choose a file | Requirements |
| --- | --- | --- |
| [Mac](guides/en/start.md#archives) · Apple silicon | `-full-arm64.zip` (recommended) or `-arm64.zip` | Full includes tmux, Work Station and Codediff |
| [Mac](guides/en/start.md#archives) · Intel | `-x86_64.zip` | Standalone, bring tmux. Tested under Rosetta, pending an Intel hardware test |
| [Linux desktop](guides/en/start.md#linux) | `.deb` for Ubuntu 24.04+ or Debian 12+, `.rpm` for Fedora 44, `.tar.gz` for Arch | `amd64` or `arm64`, GTK 3, WebKitGTK 4.1, OpenSSL 3, tmux 3.2+ |
| [Windows](guides/en/start.md#windows) · 11 or 10 (build 19044+) | `-windows-wsl2-amd64.zip` or `-windows-wsl2-arm64.zip` | WSL 2 and WSLg run the Linux GUI in Ubuntu 24.04+ or Debian 12+. No native EXE |

You can explore the canvas and add a project right away. To run an agent, install one CLI and sign in from the same system or WSL distribution.

| Component | System and version |
| --- | --- |
| Vimber 0.2.9 · Mac | The native deployment target is **macOS 11.0**. Update system WebKit to [Safari 16.4](https://webkit.org/blog/13966/webkit-features-in-safari-16-4/) or later for briefings and Vim searches. Tested on macOS 26.5.2. Earlier versions have not been tested individually. |
| Pocket 0.2.11 · iPhone / iPad | Requires iOS 16.0+ or iPadOS 16.0+ and a separately installed, signed mobile app. |
| Pocket 0.2.11 · Android | Requires [Android 8.0 (API 26)](https://developer.android.com/tools/releases/platforms) or later. The Android build guide targets arm64-v8a. Update Android System WebView. The interface targets Chromium 105. |

| Tool | Status | Use and setup |
| --- | :---: | --- |
| Agent CLI | **Required** | To run an agent, install one CLI such as [Codex CLI](https://github.com/openai/codex#installing-and-running-codex-cli) or [Claude Code](https://code.claude.com/docs/en/setup#install-claude-code). Sign in and check network access in Terminal. |
| [tmux](https://github.com/tmux/tmux/wiki/Installing#binary-packages) | **Required** | For terminal sessions. Full includes 3.7c. DEB and RPM pull in the system package. Install separately on standalone Macs. On Apple silicon, [download tmux 3.7c](https://github.com/tmux/tmux-builds/releases/download/v3.7c/tmux-3.7c-macos-arm64.tar.gz). |
| [Neovim](https://neovim.io/doc/install/#macos--os-x) | Optional | Press `⌘E` to edit files, shared notes or settings with `nvim`. [Download Neovim](https://github.com/neovim/neovim/releases/latest/download/nvim-macos-arm64.tar.gz) |
| [Yazi](https://yazi-rs.github.io/docs/installation/#homebrew) | Optional | Press `⌘Y` to browse files with `yazi`. [Download Yazi](https://github.com/sxyazi/yazi/releases/latest/download/yazi-aarch64-apple-darwin.zip) |
| [Codediff](#install-and-update-plugins) | Optional | Review changes in a Git repository. Included in Full. |
| [Work Station](#install-and-update-plugins) | Optional | View and assign tickets. Included in Full. For online tickets, connect to the service and grant access. |
| Git | Optional | Codediff reviews and automatic checks in Work Station use /usr/bin/git. On Mac, install [Apple’s Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools) if needed. |
| [Pocket](app/pocket/README.md#build) | Optional | For live mobile sessions, keep the Mac awake with Vimber running. The demo works offline. |
| [WSS relay](relay/README.md) | Optional | Both devices must reach the same relay for live sessions. Use [Node.js 22.14+](https://nodejs.org/en/download) or the [Docker](https://docs.docker.com/get-docker/) image, which includes Node.js. |

Linked tool names open setup guides. The download links provide archives for Apple silicon Macs. The Mac tests used tmux 3.7c.

The packaged desktop app runs without Homebrew, Node.js, Rust, the full Xcode app, Vim or LazyGit. Your CLI may have its own dependencies.

[Check your environment and optional tools](guides/en/start.md#requirements) · [Build from source](#build-from-source)

## Install the desktop app

Download the file and the same release’s `SHA256SUMS.txt`. Check the full digest as shown in the guide. Replace the example version and amd64 with your actual download.

- **[Ubuntu / Debian](guides/en/start.md#linux)** Run `sudo apt install ./Vimber-0.2.9-linux-amd64.deb` from Downloads, then `vimber`.
- **[Fedora / Arch](guides/en/start.md#linux)** On Fedora run `sudo dnf install ./Vimber-0.2.9-linux-amd64.rpm`. On Arch install the listed dependencies, extract the archive and run `./Vimber/vimber`.
- **[Windows](guides/en/start.md#windows)** Set up [WSL 2 and WSLg](https://learn.microsoft.com/windows/wsl/tutorials/gui-apps), extract the entire ZIP and double-click `Install-Vimber.cmd`. Launch from Start or run `wsl --exec vimber` in PowerShell. Keep the project, CLI and tmux in the same Linux distribution.
- **Mac** Check the [Mac requirements](guides/en/start.md#requirements) and [build from source](#build-from-source). This release has no notarized Mac archive.

On Linux and Windows read `⌘` as `Ctrl+Alt`. Use `Ctrl+Alt+;` to return to the canvas, `Ctrl+Alt+K` to search and `Ctrl+Shift+C/V` for terminal copy and paste. Outside the full Mac app, [install plugins separately](#install-and-update-plugins). Already running Vimber? [Check your version and upgrade the desktop app](guides/en/start.md#upgrade).

### First launch and setup help

On the welcome screen, use `Tab` and `Enter` to choose a language and open a project. Vimber checks for tmux and local agent CLIs. If it finds none, install one CLI and sign in from a terminal on the same system. Choose **Rescan** or **Copy setup prompt for AI**.

If your platform has no installer, [build from source](#build-from-source). The Plugin Kit is for plugin developers.

<details>
<summary><strong>Copy this prompt to have your AI assistant help install Vimber</strong></summary>

```text
Help me install Vimber. First check the OS, architecture, installed version and prerequisites without changing anything.
Use only matching assets and SHA256SUMS.txt from the latest stable release at https://github.com/newObjectccc/vimber/releases
If signed Mac builds are available, use -full-arm64.zip for Apple silicon or -x86_64.zip for Intel. Check macOS 11+, Safari 16.4+, Developer ID and Gatekeeper.
On Linux choose the matching .deb, .rpm or .tar.gz. Check for a GUI, WebKitGTK 4.1, OpenSSL 3 and tmux 3.2+.
On Windows check WSL 2, WSLg and the architecture of the default Ubuntu 24.04+ or Debian 12+ distro. Use its -windows-wsl2- ZIP.
Verify the exact filename and SHA-256. Stop and explain if access is denied or the package is unavailable, incompatible or unverified. Keep system protections on.
Ask before installing, replacing, elevating or changing WSL. Preserve ~/.vim-canvas/. Skip developer and optional tools.
Use an existing agent CLI or ask which one I want. Leave sign-in to me. On Windows use the same WSL distro throughout.
Help me add a project with :add, start a session with o and check or install plugins in :plugins.
```

</details>

<details>
<summary>Standalone app, developer tools and upgrades</summary>

- On a Mac, choose `-arm64.zip` for Apple silicon or `-x86_64.zip` for Intel if you have tmux and want to pick your plugins.
- `Vimber-Plugin-Kit-<version>.zip` contains Node.js 22 tools for plugin authors. It has no desktop app.
- To upgrade, quit Vimber and keep `~/.vim-canvas/`. Reinstall the newer DEB, RPM or WSL package, or replace the app for a Mac ZIP or Linux tar archive. Personal installations and pinned versions take priority.
- Use `:language zh-CN` to switch to Simplified Chinese or `:language en` to return to English. [Language settings](guides/en/start.md#language) also apply to recent plugins.

</details>

### Install and update plugins

Work Station and Codediff are optional, separately distributed plugins. This public release includes the Plugin Kit. You can use the canvas, navigate sessions and share Markdown notes without either plugin.

Type `:plugins` on the canvas or press `Space` followed by uppercase `P`. **The version beside the name is active.** You can upgrade Work Station and Codediff separately. See the [illustrated plugin guide](guides/en/updates.md).

- **Have a package?** On the plugin card, choose [Update from file…](guides/en/updates.md#file), open the signed `.vimber` file, review the version and permissions and choose **Update**. For a first installation, use **Install plugin…**.
- **Looking for a new version?** In the manager, press `u` and choose **View update**. By default Vimber checks the bundled copy and [local update folder](guides/en/updates.md#folder). For public releases, enable [GitHub checks](guides/en/updates.md#github) per plugin. Automatic checks still require confirmation to install.
- **Trouble upgrading?** [Check why an update is missing](guides/en/updates.md#problems), [roll back or restore the bundled copy](guides/en/updates.md#rollback).

### Your first session

1. Type `:add ~/Projects/Atlas`. Enter adds the highlighted folder or creates it and missing parents if nothing matches. To create the exact name you typed, press `↑` from the first suggestion and choose **Create and add**. Press `o` to pick a CLI.
2. Return with `⌘;`. Move with `h j k l`, press `Enter` to read, `i` to type or `Shift Z` to zoom in place. Press `?` on the canvas for help.
3. Press `⌘K` to search across projects or `]a` to jump to the next session needing attention. A Codex session can be **Pending** and **Running** at once. Press `Shift ←` in its terminal to answer queued questions.

While tests run in one card, you can reply in another. Quit and reopen Vimber on the same running system, select the original card and press `i` to [reconnect to its tmux session](guides/en/start.md#resume).

Restarting the computer ends the running task. In a supported session, press `⌘⇧U` to read the saved chat and `i` to return. Use `⌘U` for the current terminal’s scrollback.

**Catch up on replies.** Choose [Unread](guides/en/start.md#unread) or use `]u` and `[u` to visit new replies across projects. Selecting a card keeps it unread. Press `Enter` to read it or `i` to interact.

**Everyday tasks** · [Restore archived cards](guides/en/sessions.md#recover) · [Send drafts](guides/en/sessions.md#drafts) · [Fork a conversation](guides/en/sessions.md#fork) · [Set up on-call monitoring](guides/en/workflows.md#duty) · [Check progress with MCP](guides/en/settings.md#mcp)

**Connect a CLI with the keyboard.** Press `Space M` (uppercase M) on the canvas, then `1` for clients and `n` for a new MCP grant. Check the scope and press `Ctrl Enter` to create it. Select trusted CLIs with `Space` and apply with `Ctrl Enter`. Reconnect, call `get_capabilities` and press `4` to check activity. Lowercase `Space m` toggles the minimap. [Connect or revoke access](app/MCP.md)

## Review a result without leaving the terminal

Press **`⌘P` in any desktop agent** to open a local HTML report. Pick a recent page or choose a local file. Press `⌘Enter` to expand it, or `⌘I` to keep typing beside it. Scripts start off. [Preview controls and file limits](guides/en/keys.md#reports)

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

1. **`Space w` · [Work Station](guides/en/workflows.md#drivers)** — Pick a task and confirm its folder. Delegate directly with `g`, or give separate sessions the implementation and acceptance criteria. [Try an offline ticket](guides/en/workflows.md#ticket).
2. **`Space g` · [Codediff](guides/en/workflows.md#diff)** — Compare the workspace, session and index. Press `S` to [stage one hunk](guides/en/workflows.md#diff). Check the **entire index** before confirming a local commit.

<p align="center">
  <a href="docs/media/desktop/work-station.webp"><img src="docs/media/desktop/work-station.webp" width="49%" alt="Work Station shows a Linear issue and controls for direct delegation or separate execution and review."></a>
  <a href="docs/media/desktop/codediff.webp"><img src="docs/media/desktop/codediff.webp" width="49%" alt="Codediff compares a JavaScript file side by side and offers to stage one hunk or the whole file."></a>
</p>

### Task sources

Press `s` then `a` in Work Station to manage sources. Linear is included. Install and authorize Outlook or Feishu before connecting.

| Source | What you can review |
| --- | --- |
| [Offline example](guides/en/workflows.md#ticket) | Two sample tickets and an editable JSON export, no account required |
| [Linear](guides/en/workflows.md#sources) | Open issues assigned to you, projects and comments |
| [Outlook](guides/en/workflows.md#sources) | Flagged messages from one selected mail folder |
| [Feishu](guides/en/workflows.md#sources) | Incomplete tasks assigned to you |

## Continue on a phone or tablet

**Pocket** is available as source code. [Build and sign the Android app](guides/en/pocket.md#android), then [try the offline demo](guides/en/pocket.md#demo) without a relay or account.

Choose **Try demo** in [Vimber Pocket](app/pocket/README.md) to [review an approval](docs/media/pocket.gif) offline. Pair Android, iPhone or iPad through a [private relay](relay/README.md). Each device keeps its own language and permissions.

- Use **Pending**, **Unread** and **Issues** to find conversations that need you. If the connection drops during a send, check the delivery status after reconnecting before retrying.
- [Answer agent questions](guides/en/pocket.md#questions). Under **Pending**, open a session marked **View question** and tap **Answer**. In **Try demo → Design a trip card**, you can pick one option, select several or write your own answer.
- Use **+ → File** to [mix images and documents](guides/en/pocket.md#media), up to 20 attachments and 256 MiB total.
- [Open pictures and videos from replies](guides/en/pocket.md#previews). In **Mobile** on the Mac, allow image or video previews for your phone. Pictures support up to 48 MiB and 50 megapixels. Preview a smaller copy before loading the original, or seek through a video as it streams. You can grant access to specific media folders outside the project.
- [Queue a follow-up](guides/en/pocket.md#working) for the next turn or use **Send now** to add it to the current task. If the agent needs to stop first, Pocket asks for confirmation. **Stop** and **Send now** require an extra permission on the Mac.
- [Read an HTML report](guides/en/pocket.md#html) up to 32 MiB from a shared project without publishing it. Enable HTML preview for that device, even if replies are off.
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

[Build on Linux or in WSL 2](guides/en/start.md#linux-build). On a Mac, install Xcode Command Line Tools, Node.js 22.14 or a newer 22.x with npm, and stable Rust with Cargo (the locked dependencies require Rust 1.97 or later). The first build downloads dependencies, including the project’s Tauri CLI. Running sessions also needs tmux and one agent CLI. Run from the repository root.

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

This builds the standalone app. See [Releasing Vimber](RELEASING.md) for local archives, the Plugin Kit and preloaded builds.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
