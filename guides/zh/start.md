# 安装 Vimber 并启动会话

安装 Vimber 0.2.9 时，按系统选择 [Linux](#linux)、[Windows 与 WSL 2](#windows) 或 [macOS](#requirements)。新电脑还要准备一个 Agent CLI 并登录。也可以复制 [AI 安装提示词](#ai)。从同一次 [GitHub 正式发布](https://github.com/newObjectccc/vimber/releases)下载对应的安装包和 `SHA256SUMS.txt`。没有对应包时可查看源码构建说明，或等待后续发布。以下示例中的文件名请按实际下载版本和架构替换。

<a id="linux"></a>

## Linux 桌面版

需要有图形界面（X11 或 Wayland）的 64 位 glibc 发行版。试用包面向 Debian 12+、Ubuntu 24.04+、Fedora 44 和滚动更新的 Arch。先运行 `uname -m`，`x86_64` 选 `amd64` 包，`aarch64` 选 `arm64` 包。暂无 32 位或 musl 安装包。

**Ubuntu 或 Debian** 在下载目录执行以下命令。确认目标 DEB 显示 `OK` 再安装。摘要不一致或没有匹配的文件时请停止。包管理器会自动安装运行库和 tmux。

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
sudo apt install ./Vimber-0.2.9-linux-amd64.deb
vimber
```

**Fedora 44** 确认 RPM 的摘要检查通过，再安装并启动。

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
sudo dnf install ./Vimber-0.2.9-linux-amd64.rpm
vimber
```

**Arch Linux** 确认压缩包摘要后，在空目录解压，用普通用户启动。系统的 `openssl` 如果已提供 `libssl.so.3`，可以省略 `openssl-3`。OpenSSL 4 环境按下例安装兼容包。

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
sudo pacman -S --needed webkit2gtk-4.1 gtk3 openssl-3 ca-certificates tmux procps-ng git jq xdg-utils libsecret openbsd-netcat xclip wl-clipboard
tar -xzf Vimber-0.2.9-linux-amd64.tar.gz
./Vimber/vimber
```

| 操作 | Linux 与 WSL 所需软件 |
| --- | --- |
| 启动应用 | GTK 3、WebKitGTK 4.1、OpenSSL 3、系统 CA 证书和可写的主目录。安装包使用 glibc 2.34+ 的符号。本地预览需要支持 `openat2` 的内核（Linux 5.6+）。 |
| 启动或接回会话 | 必需 tmux 3.2+、登录 Shell、进程工具（`procps`）和已配置的 Agent CLI。用同一个 Shell 检查 `tmux -V` 和 CLI。 |
| 可选功能 | Git 用于审阅改动，`jq` 解析钩子消息，`nc` 用于本地回调，`xdg-open` 打开外部链接。安装包会一起安装这些工具。 |
| 桌面集成 | tmux 复制模式用 `wl-copy`（Wayland）或 `xclip`（X11）。保存令牌需要 `secret-tool` 和已解锁的 D-Bus Secret Service 服务，如 GNOME Keyring。中文显示方框时请安装中文字体。 |
| 按需安装 | Neovim 用于编辑，Yazi 用于浏览，在 `:plugins` 中[安装签名插件](updates.md#versions)。使用安装包无需编译工具。 |

Linux 与 Windows 提供精简版。手册中出现 `⌘` 时按 `Ctrl+Alt`。用 `Ctrl+Alt+;` 返回画布、`Ctrl+Alt+K` 搜索、`Ctrl+Shift+C` 和 `Ctrl+Shift+V` 复制粘贴终端内容。`Ctrl+C` 仍用于中断 CLI。[开始第一个会话](#session)或[从源码构建](#linux-build)。

**验证范围** 在隔离的 X11 环境中验证了 Debian 12 的 x86_64 和 ARM64，以及 Ubuntu 24.04、Fedora 44 和 Arch 的 x86_64。Debian 12 ARM64 还在嵌套的 Weston Wayland 桌面上跑通了会话输入与重连。不同实体桌面、其他系统版本和 Linux 端的 Pocket 配对仍需验证。

<a id="windows"></a>

## Windows 与 WSL 2

Vimber 通过 [WSL 2 与 WSLg](https://learn.microsoft.com/zh-cn/windows/wsl/tutorials/gui-apps) 打开 Linux 图形应用。需要 Windows 11 或 Windows 10 内部版本 19044+ 和更新的显卡驱动。不支持 WSL 1，暂无原生 Windows EXE。Windows 桌面集成仍待真机验证。

1. 已安装 WSL 时，在 PowerShell 用 `wsl --list --verbose` 检查带 `*` 的默认发行版。需要 Ubuntu 24.04+ 或 Debian 12+，且 VERSION 列为 2。需要时用 `wsl --update` 更新。
2. 全新环境用管理员权限打开 PowerShell，执行下列命令。按提示重启，创建有 sudo 权限的普通 Linux 用户。

```powershell
wsl --install -d Ubuntu-24.04
```

回到普通 PowerShell 窗口，运行 `wsl --exec dpkg --print-architecture`。按输出下载 `-windows-wsl2-amd64.zip` 或 `-windows-wsl2-arm64.zip`。对照 `SHA256SUMS.txt` 中同名文件，逐位核对下列命令的输出。

```powershell
Get-FileHash .\Vimber-0.2.9-windows-wsl2-amd64.zip -Algorithm SHA256
```

把**整个 ZIP** 解压到本地磁盘，双击 `Install-Vimber.cmd`。安装程序检查 WSLg 图形环境、发行版、架构和内含 DEB 的摘要，然后调用 APT。sudo 提示时输入 **Linux 用户密码**。完成后从开始菜单启动或运行 `wsl --exec vimber`。

如果目标发行版不是默认项，在解压目录打开 PowerShell，把下面两行中的名称改为 `wsl --list --verbose` 列出的名称。无需修改默认发行版。

```powershell
wsl -d Ubuntu-24.04 --exec bash ./Install-Vimber.sh
wsl -d Ubuntu-24.04 --exec vimber
```

请在同一发行版里配置 CLI 登录、Git、tmux 和项目目录，例如 `~/projects`。`:add` 使用 Linux 路径。WSLg 可能没有可用于保存令牌的已解锁 Secret Service。退出 Vimber 后 tmux 仍在运行就能接回会话。关闭 WSL 或重启 Windows 会终止这些进程。[依赖和快捷键](#linux)

<a id="requirements"></a>

## 检查 Mac 与必装软件

Apple 芯片 Mac 可选完整版或精简版，Intel Mac 请用精简版。点苹果菜单的「关于本机」查看芯片和 macOS 版本，再从「Safari 浏览器」菜单查看版本。也可以在终端运行下面三条只读命令。

```sh
sw_vers -productVersion
/usr/sbin/sysctl -n hw.optional.arm64
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' /Applications/Safari.app/Contents/Info.plist
```

1. 第一行是系统版本。两种架构的原生程序都以 **macOS 11.0** 为编译下限。这个数字仅描述原生程序，无法保证旧系统上的全部功能。
2. 第二行在 Apple 芯片 Mac 上应为 `1`。若输出不同或命令找不到这个属性，请先在「关于本机」核对芯片。
3. 第三行是 Safari 版本。界面使用系统 WKWebView，构建目标为 Safari 16。简报识别工单号和部分 Vim 搜索还需要 [Safari 16.4 引入的正则表达式后行断言](https://webkit.org/blog/13966/webkit-features-in-safari-16-4/)。建议通过「软件更新」将 Safari 更新到 16.4 或更高版本。实测环境为 macOS 26.5.2、Safari 26.5.2，旧版本未逐版验证。

为主窗口留出至少 900 × 560 个逻辑点。当前账号需要能写入 `~/.vim-canvas/`，并能访问要打开的项目目录。

| 使用场景 | 必要条件 |
| --- | --- |
| 打开画布、添加项目 | 直接打开应用即可。无需登录 Vimber，也无需 Git 仓库。 |
| 启动或接回终端 | 需要 tmux。完整版先找登录 Shell 的 `PATH`，找不到时用随附的 3.7c。精简版和默认源码版请自装，运行 `tmux -V` 检查。3.7c 是实测版本，旧版兼容性未逐一测试。 |
| 让 Agent 工作 | 自备一个可执行的 CLI，例如 Codex、Claude Code、Droid、Pi 或 Grok Build。先在终端完成所选工具的登录、模型和网络设置。Vimber 沿用该工具的权限和额度。[共识钩子有单独的版本要求](settings.md#notes)。 |
| 编辑和浏览（可选） | `⌘E`、在 Vimber 中编辑共识或配置需要 Neovim（`nvim --version`）。`⌘Y` 需要 Yazi（`yazi --version`）。两者通过 tmux 打开。无需安装截图中的 LazyGit。 |
| 审阅和自动验收（可选） | Codediff 和 Work Station 的 Git 操作使用 `/usr/bin/git`。在终端检查 `/usr/bin/git --version`，缺少工具时用 `xcode-select --install`。自动验收还需有初始提交、干净且独占的 Git 工作区。 |
| 安装插件或读取工单（可选） | 完整版含 Work Station 和 Codediff。在[插件管理](updates.md#versions)查看各自的实际版本。精简版可离线安装签名的 `.vimber` 文件，无需 Node.js。从 GitHub 获取或更新需联网。[在线来源](workflows.md#sources)各自授权，离线示例免登录。 |
| 连接手机（可选） | [Pocket](pocket.md#requirements) 的真实会话需要运行中的 Mac 和专用中继。只用桌面端无需中继、Docker 或手机。 |

安装包已包含 SQLite。Homebrew 只是安装其他工具的一种方式。所选 CLI 自己需要的运行时请按该 CLI 的说明安装。

**版本排查参考。** 本机用 `--version` 查到 Codex CLI 0.180.0、Git 2.50.1、Neovim 0.12.5、Yazi 26.9.1。这些版本仅供对照。使用以下 CLI 自动读取共识时才有对应的最低版本要求，分别为 GitHub Copilot 1.0.111、Qwen Code 0.14.0 和 OpenCode 1.2.9。

<a id="archives"></a>

## 在 Mac 下载并打开 Vimber

0.2.9 暂无经 Apple 公证的 Mac 包，请[从源码构建](#build)。后续版本如在 [GitHub Releases](https://github.com/newObjectccc/vimber/releases) 的 **Assets** 提供签名 ZIP，可按下表选择。

| 下载项 | 适用场景 |
| --- | --- |
| `Vimber-<版本>-full-arm64.zip` | **推荐。** 内含 tmux、Work Station 和 Codediff |
| `Vimber-<版本>-arm64.zip` | 已有 tmux，想自己[选择插件](updates.md#versions) |
| `Vimber-<版本>-x86_64.zip` | Intel Mac 精简试用版，另装 tmux。目前仅在 Rosetta 下测试。 |
| `Vimber-Plugin-Kit-<版本>.zip` | [开发插件](plugins.md)用的 Node.js 工具与示例，不含桌面程序 |

下载 ZIP 和同一发行页的 `SHA256SUMS.txt`。下面仅示例文件名格式。请在下载目录换成实际文件名，比较同名条目的完整摘要。

```sh
shasum -a 256 Vimber-0.2.9-full-arm64.zip
```

核对一致后解压，把 `Vimber.app` 放入「应用程序」并打开。升级前先退出 Vimber，保留 `~/.vim-canvas/`。若摘要不符或 macOS 无法验证开发者，请停止安装并核对来源。带 `-local` 的测试包仅供本机构建者验证。

<a id="ai"></a>

## 让 AI 帮忙安装

复制下面这段话给自己的 AI 助手。账号登录由你完成。

```text
请帮我安装 Vimber。先只读检查系统、架构、已装版本和下列条件。
只使用 https://github.com/newObjectccc/vimber/releases 最新稳定版的完整安装包和同版 SHA256SUMS.txt。
如有签名 Mac 包，Apple 芯片选 -full-arm64.zip，Intel 选 -x86_64.zip。检查 macOS 11+、Safari 16.4+、Developer ID 和 Gatekeeper。
Linux 选对应架构的 .deb、.rpm 或 .tar.gz，确认有图形桌面、WebKitGTK 4.1、OpenSSL 3 和 tmux 3.2+。
Windows 请检查 WSL 2、WSLg 和默认 Ubuntu 24.04+ 或 Debian 12+ 的架构，选择对应 -windows-wsl2- 架构的 ZIP。
下载后核对文件名和 SHA-256。缺包、无访问权限、条件不满足或校验失败就停下，说明原因。保留系统安全设置。
安装、替换、提权或改变 WSL 配置前先问我。保留 ~/.vim-canvas/，跳过开发工具和可选项。
优先使用已有 Agent CLI。没有时让我选择，登录由我自己完成。Windows 上所有工具装在同一个 WSL 发行版里。
带我用 :add 添加项目，按 o 新建会话，打开 :plugins 检查或安装插件。
```

<a id="tools"></a>

## 准备一个 Agent CLI

首屏用 `Tab` 选择操作，`Enter` 确认。已找到 tmux 和 CLI 时，直接[添加项目](#session)。完整版优先使用本机的 tmux，找不到时使用随附版。Mac 精简版和源码构建需要自己准备 tmux，例如 `brew install tmux`。

未检测到 CLI 时，可选「复制 AI 配置提示词」。也可以在日常终端里安装一个 CLI 并完成登录，再回 Vimber 选「重新检测」。以 Codex 为例，确认以下命令可用。

```sh
command -v codex
codex --version
```

Vimber 沿用 CLI 自己的账号和额度。需要编辑配置或共识时可装 Neovim，浏览文件可选装 yazi。

<a id="language"></a>

## 先切换到中文

未保存过语言偏好的用户会看到英文界面。在首屏选择「简体中文」，在 **Settings → Language** 选择「简体中文」，或在画布输入 `:language zh-CN`。输入 `:language en` 切回英文。改动立即生效，重启后保留。项目名、草稿和终端输出保持原文。

Work Station 1.5.0 及以上、Codediff 1.1.0 及以上和 1.1.0 版任务来源会跟随主程序。如果插件仍显示旧语言，在 `:plugins` 核对个人安装和版本锁定。[Pocket 在手机上单独设置语言](pocket.md#language)。

<a id="session"></a>

## 第一个会话

1. 在画布输入 `:add ~/Projects/Atlas`，**先核对高亮项再按回车**。没有匹配时会创建目标及缺少的上级目录。有匹配时默认添加选中的目录。若要按输入的名称新建，从第一条候选按 `↑` 选「创建并添加」。
2. 按 `o` 选择 CLI，按 `Enter`。终端会在这个项目里打开。发送真实请求会使用你的 CLI 账号。
3. 按 `⌘;` 离开终端。用 `h j k l` 选卡片，`Enter` 只读浏览，`q` 返回，`i` 进入交互。
4. 在画布按 `Shift Z` 原地放大，处理完按 `⌘;` 收回。卡片应留在原来的位置。

选目录时可用 `Tab` 进入子目录，`Ctrl W` 返回上一级，`Esc` 取消。相对路径从用户主目录算起。添加项目不会自动初始化 Git 或启动 Agent。遇到同名文件时换个路径即可。[从 Pocket 添加](pocket.md#projects)只能选已有目录。

![画布上原地放大了询问回滚方案的卡片，左边的测试仍在运行。终端使用模拟数据，两个插件入口需另行安装或使用预装版。](../../docs/media/zoom.webp)

<a id="pending"></a>

## 找到正在等你的会话

用 `⌘K` 跨项目搜索。「待处理」包含提问、审批、登录提示与异常，「进行中」包含正在启动或执行的任务。同一 Codex 会话有两个待答问题时，可能同时出现在两个筛选里，每边都只计一个会话。选中卡片按 `i`，再在 Codex 里按 `Shift ←`，无需停下任务就能回答。

<a id="unread"></a>

## 跨项目查看未读回复

后台回复完成后，卡片会显示「未读 · 3 分钟前」。点顶部「未读」可查看所有项目的新回复。每个会话只计一次，重启后仍会保留已读状态。

- **保持卡片收起。** 在会话列表中按 `Enter` 可以直接阅读，无需将卡片放回画布。若只想定位，可按 `⌘Enter`，未读提醒会保留。
- 要**逐个查看**，按 `]u`（先按 `]` 再按 `u`）跳到下一个未读会话，按 `[u` 跳到上一个。跳转会展开卡组，并将已收起的卡片放回画布。仅选中卡片会保留未读，按 `Enter` 查看或按 `i` 成功接入后标为已读。
- **找回看过的结果。** 用 `]d` 和 `[d` 在本轮已结束的会话之间跳转，包括已读的回复。

时间从最近一轮回复完成时算起，悬停可看具体时间。正在前台跟看最新输出时，新回复直接算已读。翻看历史时收到的新回复会保留提醒。只有能识别到本轮结束的会话才会显示完成时间。可查阅[各 CLI 的完成信号](sessions.md#signals)，或学习[如何整理和找回卡片](sessions.md#organize)。

要边看结果边追问，可以[打开本地 HTML 报告](keys.md#reports)。给多个会话同步需求时，先看[共识怎样送达](settings.md#notes)。

<a id="resume"></a>

## 接回原终端

关闭再打开 Vimber，选中原卡片按 `i`。会话运行在 Vimber 的独立 tmux 服务中。只要系统和 tmux 仍在运行，退出应用后终端进程仍会继续。

电脑重启会结束原终端和当时正在执行的任务。对于支持恢复的 CLI，Vimber 会核对已保存的会话 ID、项目和本地记录。选中卡片，按 `i` 全屏接回，或按 `Shift Z` 在放大的卡片里接回。先核对上次回复，再让 Agent 继续。

点 **对话记录** 或按 `⌘⇧U` 查看最近的消息，终端启动期间也可查看。按 `i` 返回原视图。也可以在画布上按 `Enter` 只读查看，再按提示用 `Tab` 切换来源。电脑重启后，终端滚屏记录（`⌘U`）可能为空。

<a id="upgrade"></a>

## 升级 Vimber 桌面端

如果只收到一个 `.vimber` 文件，请直接[更新插件](updates.md#file)。当新版功能需要更新主程序时，先核对正在使用的安装包。

1. **确认版本。** 在 Mac 的「访达」选中正在使用的 `Vimber.app`，按 `⌘I` 查看版本。安装 DEB 的 Linux 或 WSL 发行版用 `dpkg-query -W vimber`，RPM 用 `rpm -q vimber`。使用 tar 包时，核对原下载文件名和启动路径。
2. **选择新版。** 对照 [GitHub Releases](https://github.com/newObjectccc/vimber/releases) 中的正式版，选相同平台、架构和版本类型。按对应安装章节核对同次发布的 `SHA256SUMS.txt`。仓库的最新提交可能还没有对应的安装包。
3. **正常退出旧版**，保留数据目录（默认 `~/.vim-canvas/`，自定义时看 `VIM_CANVAS_HOME`）。重要数据可先在本机备份。用[新版 Mac 应用](#archives)替换原件，或按 [Linux](#linux)、[同一 WSL 发行版](#windows)的步骤安装。不要同时运行读写同一目录的两个版本。
4. **打开新版再核对。** 确认项目和快捷键仍在，选一张卡[接回终端](#resume)。应用路径改变时，在 [MCP 客户端](settings.md#mcp)页按 `c`，选择「修复」并应用。手动配置的启动路径需单独更新。最后用 `:plugins` [检查实际启用的插件版本](updates.md#versions)，个人安装或锁定的副本可能仍在使用。

<a id="linux-build"></a>

## 在 Linux 或 WSL 2 中构建

以 Debian 12 或 Ubuntu 24.04 为例，在 Linux 中进入仓库根目录。准备 Node.js 22.14 或更新的 22.x（含 npm）、稳定版 Rust 1.97+ 和 Cargo。首次构建会下载依赖。以下命令生成与当前架构匹配的 DEB。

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

装好开发库后也可用 `npm run tauri -- dev` 打开开发窗口。[发布说明](https://github.com/newObjectccc/vimber/blob/main/RELEASING.zh-CN.md)另列 RPM、tar 和 Windows ZIP 打包方式。

<a id="build"></a>

## 在 Mac 上从源码构建

在 Mac 上准备以下构建工具。使用下载的应用可以跳过本节。

- **前端和打包命令**需要 Node.js 22.14 或更新的 22.x 和 npm。`npm ci` 按锁文件安装 Vite 和 Tauri CLI，无需全局安装。首次构建通常需要联网下载 npm 包和 Rust 依赖。
- **原生程序**需要 Xcode 命令行工具及稳定版 Rust 和 Cargo。当前锁定的 `cargo-platform` 0.3.5 要求 Rust 1.97+。本次构建使用 Node.js 22.20.0、npm 10.9.3 和 Rust 1.101.0。
- **运行与测试**时，终端需要 tmux，使用 Agent 另需一个 CLI。[制作发行包](https://github.com/newObjectccc/vimber/blob/main/RELEASING.zh-CN.md)还涉及完整 Xcode、Python 3 和分发签名。

以下命令从仓库根目录执行，无需克隆其他仓库或持有发布密钥。

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

这里构建的是纯主程序。新用户会看到项目引导，老用户仍从 `~/.vim-canvas/` 读取已有项目。启动前请先关闭使用同一份数据的其他版本。

<a id="help"></a>

## 遇到问题时

- **找不到 CLI。** 先检查登录终端的 PATH，并确认 CLI 能正常启动。改了 PATH 或代理后重新打开 Vimber。已运行的进程仍使用原环境。
- **找不到 Space w 或 Space g。** 在 `:plugins` 查看驱动是否已安装并启用。可安装签名包或使用预装版。接下来可以[试用离线工单](workflows.md#ticket)。
- **卡片还有预览，找不到记录。** 保留卡片和文件，找回匹配的本地记录后再按 `i`。普通终端接入可能只能接回存活的进程。
- **快捷键和示例不一样。** 按 `⌘,` 搜操作名，查看当前生效的键位。[快捷键手册](keys.md)列的是默认值。
