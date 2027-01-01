# Install Vimber and start a session

For Vimber 0.2.9, choose [Linux](#linux), [Windows with WSL 2](#windows) or [macOS](#requirements). On a new machine, prepare one agent CLI and sign in. You can also copy the [AI setup prompt](#ai). Get the file for your platform and `SHA256SUMS.txt` from the same stable [GitHub release](https://github.com/newObjectccc/vimber/releases). If an asset is missing, use the source instructions or wait for a release. Use the filename you downloaded in place of the examples below.

<a id="linux"></a>

## Linux desktop

Use a graphical session (X11 or Wayland) and a 64-bit glibc distribution. The preview packages target Debian 12+, Ubuntu 24.04+, Fedora 44 and current Arch. Check `uname -m`. Choose `amd64` for `x86_64` and `arm64` for `aarch64`. There is no 32-bit or musl package.

**Ubuntu or Debian.** In the download folder, check that the exact DEB shows `OK` before installing it. Stop if verification fails or no matching file was checked. The package manager installs the runtime and tmux.

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
sudo apt install ./Vimber-0.2.9-linux-amd64.deb
vimber
```

**Fedora 44.** Check that the RPM shows `OK`, then install and launch.

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
sudo dnf install ./Vimber-0.2.9-linux-amd64.rpm
vimber
```

**Arch Linux.** Confirm the archive digest before extracting into an empty directory. Run the program as your normal user. If `openssl` already supplies `libssl.so.3`, omit `openssl-3`. With OpenSSL 4, install the compatibility package as shown.

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
sudo pacman -S --needed webkit2gtk-4.1 gtk3 openssl-3 ca-certificates tmux procps-ng git jq xdg-utils libsecret openbsd-netcat xclip wl-clipboard
tar -xzf Vimber-0.2.9-linux-amd64.tar.gz
./Vimber/vimber
```

| Task | Linux and WSL dependencies |
| --- | --- |
| Start the app | GTK 3, WebKitGTK 4.1, OpenSSL 3, system CA certificates and a writable home directory. The packages use glibc 2.34+ symbols. Use a current kernel with `openat2` (Linux 5.6+) for local previews. |
| Run or reconnect | Required for sessions — tmux 3.2+, a login shell, standard process tools (`procps`) and a configured agent CLI. Check `tmux -V` and the CLI from the same shell. |
| Optional features | Git for reviews, `jq` for hook payloads, `nc` for local callbacks, `xdg-open` for external links. The packages install these helpers. |
| Desktop integration | `wl-copy` (Wayland) or `xclip` (X11) for tmux copy mode. Saved tokens need `secret-tool` and a running, unlocked D-Bus Secret Service such as GNOME Keyring. Install CJK fonts if Chinese text shows boxes. |
| Optional tools | Install Neovim for editing, Yazi for browsing and [signed plugins](updates.md#versions) from `:plugins`. No compiler is needed to use these packages. |

The Linux and Windows packages are standalone. Read `⌘` as `Ctrl+Alt` in this guide. Use `Ctrl+Alt+;` for the canvas, `Ctrl+Alt+K` for search and `Ctrl+Shift+C` / `Ctrl+Shift+V` for terminal copy and paste. Keep `Ctrl+C` for interrupting the CLI. [Start your first session](#session) or [build from source](#linux-build).

**Test coverage.** Debian 12 on x86_64 and ARM64, plus x86_64 Ubuntu 24.04, Fedora 44 and Arch, were exercised in isolated Linux environments with X11. Debian 12 ARM64 also passed a session and reconnect test under a nested Weston Wayland compositor. Physical desktops, other versions and Pocket pairing on Linux still need testing.

<a id="windows"></a>

## Windows with WSL 2

Vimber runs as a Linux GUI app in [WSL 2 with WSLg](https://learn.microsoft.com/windows/wsl/tutorials/gui-apps). Use Windows 11 or Windows 10 build 19044+ and an updated graphics driver. WSL 1 and a native Windows EXE are unsupported. Windows GUI integration is still awaiting a real-device test.

1. If you already use WSL, check `wsl --list --verbose` in PowerShell. The default distribution marked `*` must be Ubuntu 24.04+ or Debian 12+, on version 2. Run `wsl --update` if needed.
2. On a fresh PC, open PowerShell as administrator, run the command below, restart if asked and create a normal Linux user with sudo access.

```powershell
wsl --install -d Ubuntu-24.04
```

Back in a regular PowerShell window, run `wsl --exec dpkg --print-architecture`. Download the corresponding `-windows-wsl2-amd64.zip` or `-windows-wsl2-arm64.zip`. Compare the following output with the exact entry in `SHA256SUMS.txt`.

```powershell
Get-FileHash .\Vimber-0.2.9-windows-wsl2-amd64.zip -Algorithm SHA256
```

Extract **all** files to a local drive. Double-click `Install-Vimber.cmd`. It checks the WSLg display, distribution, architecture and bundled DEB checksum, then uses APT. Enter your **Linux** password at the sudo prompt. On success open Vimber from Start or run `wsl --exec vimber`.

To use a different installed distribution without changing the default, open PowerShell in the extracted folder. Substitute the name shown by `wsl --list --verbose` in both commands.

```powershell
wsl -d Ubuntu-24.04 --exec bash ./Install-Vimber.sh
wsl -d Ubuntu-24.04 --exec vimber
```

Keep CLI logins, Git, tmux and project files together in that distribution, for example in `~/projects`. Use Linux paths in `:add`. WSLg may lack an unlocked Secret Service for saved tokens. Closing Vimber keeps live sessions while tmux runs. Shutting down WSL or rebooting Windows ends those processes. [See dependencies and keys](#linux).

<a id="requirements"></a>

## Check your Mac and required tools

Apple silicon Macs can use Full or Standalone. Intel Macs use Standalone. Check the chip and macOS version in About This Mac, then choose About Safari in the Safari menu. These read-only commands show the same information in Terminal.

```sh
sw_vers -productVersion
/usr/sbin/sysctl -n hw.optional.arm64
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' /Applications/Safari.app/Contents/Info.plist
```

1. The first line shows macOS. Both Mac architectures have a native deployment target of **macOS 11.0**. That number alone cannot guarantee every feature works on older systems.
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
| Install plugins or read tickets (optional) | Full includes Work Station and Codediff. Check their versions in the [plugin manager](updates.md#versions). Standalone accepts signed `.vimber` files offline without Node.js. GitHub downloads and updates need network access. Authorize each [online source](workflows.md#sources) you use. The offline example needs no account. |
| Connect a phone (optional) | Live [Pocket sessions](pocket.md#requirements) need the Mac app running and a private relay. Desktop use alone needs no relay, Docker or phone. |

SQLite ships with the app. Homebrew is one way to install additional tools. Follow your CLI’s own instructions for any runtime it needs.

**Version reference.** On the test Mac, `--version` reported Codex CLI 0.180.0, Git 2.50.1, Neovim 0.12.5 and Yazi 26.9.1. Use these for comparison only. Automatic shared context has specific minimums for GitHub Copilot (1.0.111), Qwen Code (0.14.0) and OpenCode (1.2.9).

<a id="archives"></a>

## Download and open Vimber on a Mac

For 0.2.9, [build from source](#build). This release has no notarized Mac package. When signed ZIPs appear under **Assets** on [GitHub Releases](https://github.com/newObjectccc/vimber/releases), match the file to your Mac below.

| Download | When to choose it |
| --- | --- |
| `Vimber-<version>-full-arm64.zip` | **Recommended.** Includes tmux, Work Station and Codediff |
| `Vimber-<version>-arm64.zip` | You have tmux and want to [choose your plugins](updates.md#versions) |
| `Vimber-<version>-x86_64.zip` | Intel Mac preview. Provide your own tmux. Tested under Rosetta only. |
| `Vimber-Plugin-Kit-<version>.zip` | Node.js tools and samples for [plugin authors](plugins.md), no desktop app |

Download the ZIP and `SHA256SUMS.txt` from the same release. The command below illustrates the naming convention. In the download directory, substitute your actual filename and compare the full digest with the entry for that exact file.

```sh
shasum -a 256 Vimber-0.2.9-full-arm64.zip
```

If the digest matches, unzip the archive, move `Vimber.app` into Applications and open it. To upgrade, quit Vimber first and keep `~/.vim-canvas/`. Stop if the digest differs or macOS cannot verify the developer. Files marked `-local` are for testing on the build machine only.

<a id="ai"></a>

## Ask your AI assistant to install Vimber

Copy this prompt to your assistant. Sign in yourself when prompted.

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

<a id="tools"></a>

## Prepare one agent CLI

Use `Tab` to move and `Enter` to select on the welcome screen. If both tmux and an agent CLI are detected, [add a project](#session). Full uses your existing tmux when available and falls back to its bundled copy. On a Mac with a standalone or source build, install tmux yourself, for example with `brew install tmux`.

If no CLI is found, choose **Copy setup prompt for AI** for help. Or install one CLI and sign in from your usual terminal, then choose **Rescan** in Vimber. To check for Codex, for example, run the following commands.

```sh
command -v codex
codex --version
```

Vimber uses the CLI’s account and usage limits. Neovim is optional for settings and shared notes. Yazi is optional for file browsing.

<a id="language"></a>

## Choose your language

The desktop opens in English if you have no saved preference. Choose **简体中文** on the welcome screen, use **Settings → Language → 简体中文** or enter `:language zh-CN` on the canvas. Use `:language en` to switch back. Changes apply immediately and persist across launches. Project names, drafts and terminal output keep their original text.

Work Station 1.5.0+, Codediff 1.1.0+ and the 1.1.0 source packages follow the desktop. If a plugin still uses the old language, check personal installs and version pins in `:plugins`. [Pocket has a separate preference](pocket.md#language).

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

Hover over the time to see when the latest reply finished. Replies you follow live in the foreground count as read. New replies stay unread while you browse earlier output. The time appears only when Vimber can detect a completed turn. See [completion signals by CLI](sessions.md#signals) or [organize and restore cards](sessions.md#organize).

To review a result alongside the terminal, [open a local HTML report](keys.md#reports). To share requirements across sessions, [link a saved note](settings.md#notes).

<a id="resume"></a>

## Pick up where you left off

Close and reopen Vimber. Select the same card and press `i`. Vimber keeps live sessions in its own tmux server. While the host and tmux are running, disconnecting the app leaves the terminal process running.

After a computer restart, the original terminal and any running turn have ended. To resume a supported conversation, Vimber checks the saved session ID, project and local record. Select the card and press `i` for the full terminal or `Shift Z` for an enlarged card. Review the last reply before asking the agent to continue.

Click **Saved chat** or press `⌘⇧U` to read recent messages, even while the terminal starts. Press `i` to return to the same view. From the canvas you can also press `Enter` to read, then `Tab` to switch sources when available. Terminal scrollback (`⌘U`) may be empty after a restart.

<a id="upgrade"></a>

## Upgrade the Vimber desktop app

If you received a `.vimber` file, go straight to [updating a plugin](updates.md#file). When a feature requires a newer desktop version, start by identifying the copy you run.

1. **Check the installed version.** On Mac select the active `Vimber.app` in Finder and press `⌘I`. In Linux or your WSL distribution use `dpkg-query -W vimber` for a DEB or `rpm -q vimber` for an RPM. For a tar archive, check its original filename and where you launch it from.
2. **Choose a release.** Match the platform, architecture and edition on [GitHub Releases](https://github.com/newObjectccc/vimber/releases). Follow the platform instructions to check the package against `SHA256SUMS.txt` from the same release. The latest commit may have no corresponding installer yet.
3. **Quit the old version normally.** Keep the data directory (`~/.vim-canvas/` by default, or `VIM_CANVAS_HOME` if set). Back up important data locally first. Replace the [Mac app](#archives) or repeat the installation steps for [Linux](#linux) or [the same WSL distribution](#windows). Run only one version against that directory at a time.
4. **Open the new version and verify.** Check projects and shortcuts, then [reconnect a terminal](#resume). If you moved the app, press `c` on the [MCP grant](settings.md#mcp), choose **Repair** and apply. Update manually configured paths separately. Use `:plugins` to [check active plugin versions](updates.md#versions). A personal or pinned copy may still be active.

<a id="linux-build"></a>

## Build on Linux or in WSL 2

For Debian 12 or Ubuntu 24.04, start in the repository root inside Linux. Use Node.js 22.14 or a later 22.x with npm, stable Rust 1.97+ and Cargo. The first build downloads dependencies. These commands create a DEB for the machine running the build.

```sh
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev git
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles deb -- --locked
version=$(node -p "require('./package.json').version")
sudo apt install "./src-tauri/target/release/bundle/deb/Vimber_${version}_$(dpkg --print-architecture).deb"
vimber
```

With the development libraries installed, `npm run tauri -- dev` also starts a development window. [Packaging instructions](https://github.com/newObjectccc/vimber/blob/main/RELEASING.md) cover RPM, tar archives and Windows ZIPs.

<a id="build"></a>

## Build from source on a Mac

Build on a Mac. Skip this section if you downloaded the app.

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
