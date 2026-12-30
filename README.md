# <img src="docs/assets/mark.svg" width="40" align="absmiddle" alt="Four session cards on the Vimber canvas"> Vimber

**Run agent terminals side by side on a Mac.** Find the conversation that needs an answer, zoom in with Vim keys and reply while tests keep running in another card. Return to the same tmux sessions when you reopen Vimber.

[简体中文](README.zh-CN.md) · [Get started](#start-on-a-mac) · [Screenshots](#desktop-screenshots) · [Handbook](guides/README.md) · [Themes](#twelve-themes) · [Pocket](#continue-on-a-phone-or-tablet) · [Build a plugin](#build-a-plugin)

[![Six sample sessions on a Vimber canvas, grouped by project in the sidebar. A bright border marks the selected card.](docs/canvas-en.png)](guides/en/start.md#session)

*Isolated demo project with simulated CLI output. [Watch a reply in place](docs/media/canvas.gif) · [Look up a shortcut](guides/en/keys.md) · [Desktop reference](app/README.md)*

## Start on a Mac

Install tmux (`brew install tmux` with Homebrew) and sign in to at least one agent CLI in your login shell. [Build from source](#build-from-source) or check [Releases](https://github.com/newObjectccc/vimber/releases) for Apple silicon packages.

| Choose this file | What you get |
| --- | --- |
| `Vimber-<version>-arm64.zip` | Standalone desktop with projects, terminals, notes and session management |
| `Vimber-<version>-full-arm64.zip` | The same app with signed Work Station and Codediff drivers |
| `Vimber-Plugin-Kit-<version>.zip` | Tools, examples and guides for Node.js 22, without the desktop |

[Verify the ZIP](guides/en/start.md#archives) against `SHA256SUMS.txt`, unzip it and move Vimber to Applications. Upgrades use your existing `~/.vim-canvas/` profile. Check `:plugins` for personal installations or version pins that take precedence over bundled drivers.

**Language.** Vimber opens in English by default. Choose **Settings → Language → 简体中文** or enter `:language zh-CN` on the canvas. Use `:language en` to switch back. Updated plugins follow the desktop. Project names, drafts and CLI output keep their original text.

### Your first session

1. Type `:add ~/Projects/Atlas`. Enter adds the highlighted folder or creates it and missing parents if nothing matches. To create the exact name you typed, press `↑` from the first suggestion and choose **Create and add**. Press `o` to pick a CLI.
2. Return with `⌘;`. Move with `h j k l`, press `Enter` to read, `i` to type or `Shift Z` to zoom in place. Press `?` on the canvas for help.
3. Press `⌘K` to search across projects or `]a` to jump to the next session needing attention. A Codex session can be **Pending** and **Running** at once. Press `Shift ←` in its terminal to answer queued questions.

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

Prepare macOS, Node.js 22.14 or later in the 22.x series, stable Rust, Xcode Command Line Tools and tmux. Run from the repository root.

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

This builds the standalone app. See [Releasing Vimber](RELEASING.md) for local archives, the Plugin Kit and preloaded builds.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
