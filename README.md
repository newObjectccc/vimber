# <img src="docs/assets/mark.svg" width="42" align="absmiddle" alt="Four session cards"> Vimber

**A macOS canvas for agent terminals, driven by Vim keys.** See which session needs an answer, zoom in to reply, then return to your other work. The terminals keep running in tmux.

[简体中文](README.zh-CN.md) · [Get started](#start-on-a-mac) · [Handbook](guides/README.md) · [Themes](#twelve-themes) · [Build a plugin](guides/en/plugins.md) · [Contribute](CONTRIBUTING.md)

[![One agent runs tests while another waits for an answer. Shift Z opens the second card. After the reply, the first card shows 16 passing tests.](docs/media/canvas.gif)](guides/en/keys.md)

*Vimber on an isolated demo project with simulated CLI output. [Full canvas](docs/canvas.png) · [Expanded card](docs/media/zoom.webp). The sidebar in these captures includes two optional drivers.*

## Start on a Mac

Install tmux and sign in to at least one agent CLI in your login shell. Use `brew install tmux` if you use Homebrew. For a source build, prepare Node.js 22.14 or later in the 22.x series, stable Rust and Xcode Command Line Tools.

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

This builds the standalone app from this repository. Once [release assets](https://github.com/newObjectccc/vimber/releases) are available, Apple silicon users can choose the standalone ZIP or the full ZIP with Work Station and Codediff. Check the filename and digest against `SHA256SUMS.txt`. See [installation and troubleshooting](guides/en/start.md).

1. Type `:add ~/Projects/Atlas` with an existing folder. Press `o` to choose a CLI.
2. Press `⌘;` to leave the terminal. Use `h j k l` to switch cards, `Enter` to read, `i` to interact, or `Shift Z` to zoom in place.
3. Find a waiting card with `]a` or search all projects with `⌘K`. Quit and reopen Vimber, then press `i` to reconnect to a live terminal.

[Shortcuts](guides/en/keys.md) · [Configuration](guides/en/settings.md) · [Desktop reference in Chinese](app/README.md) · [MCP](app/MCP.md)

## Twelve themes

[![The same two agent cards in twelve light and dark palettes, with the corresponding Vimber commands.](docs/media/themes.gif)](guides/README.md)

Press `Space C` and preview with `j` and `k`. Choose `Enter` to apply, `Esc` to cancel or `:colo config` to return to your files. Try `:colo everforest-light` for a light workspace.

[Tokyo Night](docs/canvas.png) · [Catppuccin](docs/media/themes/catppuccin-latte.webp) · [Gruvbox](docs/media/themes/gruvbox-dark.webp) · [Everforest](docs/media/themes/everforest-light.webp) · [Neovim and system appearance](guides/en/themes.md)

**Interactive handbook.** From the repository root, run `open docs/index.html` to compare two palettes with a slider, search shortcuts and generate an `appearance.conf` snippet. The [Markdown chapters](guides/README.md) also work directly on GitHub.

## From ticket to Git review

In `:plugins`, enable the signed drivers or install their versioned `.vimber` files. Official drivers run with main-window privileges. Check the publisher and permissions first.

| Action | Where to start |
| --- | --- |
| `Space w` | [Work Station](https://github.com/newObjectccc/vimber-workstation) turns a ticket into one delegated session or a pair for execution and independent review. |
| `Space g` | [Codediff](https://github.com/newObjectccc/vimber-codediff) shows the working tree, session and index. `Shift S` stages a single hunk. |

Try [the offline ticket walkthrough](guides/en/workflows.md#ticket) before connecting an account. Starting an actual agent uses its existing permissions and quota.

### Task sources

Press `s` in Work Station, then `a` to add a service or select a file. Linear ships with Vimber. The bundled Outlook and Feishu packages require installation and authorization.

| Source | Work Station reads |
| --- | --- |
| [Local example](https://github.com/newObjectccc/vimber-source-example) | Two fictional tickets and an optional JSON export |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | Open issues assigned to you, projects and comments |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | Flagged mail from one folder |
| [Feishu](https://github.com/newObjectccc/vimber-source-feishu) | Incomplete tasks assigned to you |

## Extend the canvas

Use Node.js 22 from `app/` or the Plugin Kit root. No desktop rebuild is required for a panel.

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

Choose `my-counter.vimber` in `:plugins`, open `:my-counter` and press `a`. [Update the panel](guides/en/plugins.md#render), [write a source](guides/en/plugins.md#source) or [compose a JSON view](guides/en/plugins.md#view). The [plugin overview](app/plugins/README.md) explains the boundary around native capabilities.

## Continue on a phone or tablet

[![Vimber Pocket offline example. The session list and a map conversation appear side by side on a tablet.](docs/media/tablet.webp)](guides/en/pocket.md)

[Vimber Pocket](guides/en/pocket.md) · [Phone view](docs/media/phone.webp) · [Offline demo](docs/media/pocket.gif)

Pocket lets you try a reply and review a sample approval offline. Real devices need a [private relay](relay/README.md) and explicit pairing. The Mac continues to run the CLI.

[Contributing](CONTRIBUTING.md) · [Community plugins](guides/en/contribute.md#plugin) · [Security](SECURITY.md) · [Releases](RELEASING.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
