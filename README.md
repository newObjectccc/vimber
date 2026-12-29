# Vimber

[简体中文](README.zh-CN.md) · [Desktop guide](app/README.md) · [Pocket](app/pocket/README.md) · [Plugin development](app/plugins/README.md)

Run several agent terminals on one macOS canvas. See which conversation needs a decision, zoom in to respond and move on while other agents continue in tmux. Projects, drafts and terminal sessions stay on your Mac.

**English is the default.** In **Settings → Language** choose **简体中文**, or enter `:language zh-CN`. Use `:language en` to switch back. The desktop remembers your choice and shares it with supported plugins. Pocket has its own selector on the pairing screen and under **Connection and permissions**. Your own words, files and CLI output stay in their original language.

![A sample canvas with six sessions grouped by project in the sidebar](docs/canvas-en.png)

*Isolated demo project with simulated terminal output. The selected session has a highlighted border.*

## Start on a Mac

Install tmux and sign in to at least one agent CLI in a login shell. Check [releases](https://github.com/newObjectccc/vimber/releases) for available builds or [build from source](#build-from-source). On Apple silicon choose the file for your workflow.

| File | Contents |
| --- | --- |
| `Vimber-<version>-arm64.zip` | Desktop app with projects, terminals, notes and session management |
| `Vimber-<version>-full-arm64.zip` | Desktop app with signed Work Station and Codediff drivers |
| `Vimber-Plugin-Kit-<version>.zip` | Standalone tools, examples and guides for Node.js 22 |

Move Vimber to Applications. Keep the existing `~/.vim-canvas/` profile when upgrading. A personal driver installation or version pin takes precedence over a bundled file. Inspect `:plugins` if an older plugin keeps its previous language.

### Your first session

1. Type `:add ~/Projects/example`. Enter adds the selected folder or creates it when nothing matches. Press `o` to choose a CLI.
2. Use `h j k l` to move, Enter to read, `i` to interact and `Shift Z` to zoom. Press `⌘;` to return to the canvas.
3. Use **Sessions only** in the sidebar, choose **Pending** or **Running**, or press `⌘K` to find a conversation across projects. Press `?` on the canvas for the available keys.
4. Press `Space d` to write a shared document, then `Space l` to link it to sessions. Their next prompts include it. See [which CLIs support this](app/README.md#clis-that-support-shared-context).

Connect [Vimber Pocket](app/pocket/README.md) to continue a conversation on Android, iPhone or iPad. The Mac user chooses which actions and folders to share. To register another existing Mac folder from the phone, grant **Allow adding projects** and use [Add project](app/pocket/README.md#add-a-project).

## From ticket to commit

Install the signed drivers from `:plugins` if needed. Open [Work Station](https://github.com/newObjectccc/vimber-workstation) with `Space w`. Choose a task, verify its local folder, then delegate it directly or prepare separate implementation and review sessions. Return to the card and open [Codediff](https://github.com/newObjectccc/vimber-codediff) with `Space g`. Compare workspace and session changes, stage a hunk with `S` and inspect the complete staged set before confirming a local commit.

| Work Station source | What you can review |
| --- | --- |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | Open issues assigned to you, projects and comments |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | Flagged messages from one selected mail folder |
| [Feishu](https://github.com/newObjectccc/vimber-source-feishu) | Incomplete tasks assigned to you |
| [Offline example](https://github.com/newObjectccc/vimber-source-example) | Two sample tickets and an editable JSON export, with no account required |

## Build from source

Use macOS, Node.js 22.14 or later in the 22.x series, stable Rust, Xcode command line tools and tmux. From the repository root run the following.

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

The default build is standalone. For local archives, a plugin kit or a preloaded build see [releasing Vimber](RELEASING.md).

## Extend Vimber

- [Panel API v2](app/plugins/PANELS.md) provides a sandboxed view with explicit grants and host-rendered controls.
- [Source API v1](app/plugins/SOURCES.md) maps your own ticket export into Work Station.
- [JSON views](app/plugins/README.md) combine existing data with personal shortcuts and workflows.
- [Official drivers](app/plugins/DRIVERS.md) integrate trusted native features. [MCP](app/MCP.md) gives individual clients scoped access and desktop-reviewed proposals.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
