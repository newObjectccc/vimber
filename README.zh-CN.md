# <img src="docs/assets/mark.svg" width="40" align="absmiddle" alt="Vimber 四张会话卡片"> Vimber

**用 Vim 键位在一张画布上管理多个 Agent 终端，支持 macOS、Linux 和 Windows（WSL 2）。**

[English](README.md) · [系统要求](#系统要求与依赖) · [安装](#安装桌面版) · [插件](#安装和更新插件) · [截图](#桌面截图) · [使用手册](https://newobjectccc.github.io/vimber/zh/) · [主题](#十二款主题) · [手机](#在手机或平板上继续) · [开发插件](#开发自己的插件)

<a name="demo"></a>

**[看 36 秒演示](https://youtu.be/MI81TkvhYgs)** · [下载 Linux / WSL 2 预览版](https://github.com/newObjectccc/vimber/releases/latest) · [从源码构建 macOS 版](#从源码构建) · [离线手册](guides/README.md)

收据上的 9 美分为什么变成了 10 美分？演示里，四个 Codex 会话一起排查这个问题。你可以把同一份 Markdown 说明连到几张卡片，让每个会话都能看到验收条件。

- 按 `]a` 跳到下一个需要你答复的会话。
- 按 `]u` 找到未读回复。路过卡片时会保留未读标记，按 `Enter` 查看或 `i` 继续对话。

[![左栏按项目列出会话，右侧六张卡片展示进度。高亮边框标出当前会话。](docs/canvas.png)](guides/zh/start.md#session)

*画面使用隔离的演示项目和模拟终端输出。[看原地答复动图](docs/media/canvas.gif) · [快捷键速查](guides/zh/keys.md) · [桌面完整手册](app/README.zh-CN.md)*

**同名的两张照片** · 28 秒

导入两张同名照片，相册里怎么只剩一张？看七个会话如何共用一份 Markdown 共识，修复导入逻辑，再用测试确认两张照片都在。

https://github.com/user-attachments/assets/9a8798bd-24f5-4d90-8071-e129fcb008a4

**更多演示** · 展开标题即可观看

<details>
<summary><strong>从会话跳到代码</strong> · 键盘操作 · 19 秒</summary>

按 `⌘K` 从 21 个会话中找到修复记录，再按 `Space g` 打开 Codediff，查看代码和测试改动。

https://github.com/user-attachments/assets/0644beaa-b79b-49aa-b6e0-65461c1f4dd3

</details>

<details>
<summary><strong>蓝调时刻</strong> · HTML 预览 · 24 秒</summary>

先在终端画出东京塔的轮廓。按 `⌘P` 在会话旁预览相册封面，再展开看完整的城市天际线。

https://github.com/user-attachments/assets/9cd7775b-2d04-452f-a338-ae67db23c21d

</details>

<details>
<summary><strong>东京塔，从像素到夜景</strong> · 竖屏短片 · 18 秒</summary>

从像素草图到万家灯火，看看同一张封面如何适应窄屏预览。

https://github.com/user-attachments/assets/d941b20a-6668-4f83-9808-d660228d9469

</details>

<details>
<summary><strong>9 美分怎么变成了 10 美分？</strong> · 四个 Codex 会话 · 36 秒</summary>

看四个 Codex 会话如何分工排查并修复小票上的金额舍入问题。

https://github.com/user-attachments/assets/ef12e318-b0e5-4eb7-aaf2-31ff20c9fa4e

</details>

*相册演示使用独立示例项目，会话内容经过编排。测试结果、Git 差异和 HTML 预览均来自本地实际运行。*

我最初写 Vimber 是给自己用的。我习惯了 Vim，切换项目、看 Agent 的进度、回一句话，都希望双手能一直留在键盘上。

Vimber 和两个插件主要是我用 Vibe Coding 做出来的，自己手写的代码不多。平时我按 `Space w` 打开 **Work Station**，从 Linear 挑一条工单交给 Agent 开发。偶尔想看看 AI 到底改了什么，就按 `Space g` 打开 **Codediff**，逐块审阅代码。

这套工具用下来挺稳定，也能满足我的日常需要，所以我决定把它开源。

## 系统要求与依赖

[Vimber 最新正式版下载页](https://github.com/newObjectccc/vimber/releases/latest)的 **Assets** 提供 Linux 和 Windows（WSL 2）预览包。本次 macOS 请[从源码构建](#从源码构建)。下表列出有签名 Mac 包时的文件名。

| 桌面系统 | 选择哪个文件 | 使用条件 |
| --- | --- | --- |
| [Mac](guides/zh/start.md#archives) · Apple 芯片 | `-full-arm64.zip`（推荐）或 `-arm64.zip` | 完整版含 tmux、Work Station 和 Codediff |
| [Mac](guides/zh/start.md#archives) · Intel | `-x86_64.zip` | 精简版，自备 tmux。已通过 Rosetta 测试，未在 Intel 真机验证 |
| [Linux](guides/zh/start.md#linux) · 桌面版 | Ubuntu 24.04+、Debian 12+ 选 `.deb`，Fedora 44 选 `.rpm`，Arch 选 `.tar.gz` | `amd64` 或 `arm64`，GTK 3、WebKitGTK 4.1、OpenSSL 3、tmux 3.2+ |
| [Windows](guides/zh/start.md#windows) · 11 或 10（内部版本 19044+） | `-windows-wsl2-amd64.zip` 或 `-windows-wsl2-arm64.zip` | 通过 WSL 2 与 WSLg 打开 Linux 桌面应用。默认发行版用 Ubuntu 24.04+ 或 Debian 12+，无原生 EXE |

可以直接打开画布、添加项目。要跑 Agent，请先在本机终端或所选 WSL 发行版中装好一个 CLI 并登录。

| 组件 | 系统与版本 |
| --- | --- |
| Vimber 0.2.9 · Mac | **macOS 11.0** 是原生程序的编译下限。建议将系统 WebKit 更新到 [Safari 16.4](https://webkit.org/blog/13966/webkit-features-in-safari-16-4/) 或更新版本，以支持简报和 Vim 搜索。实测 macOS 26.5.2，旧系统未逐版验证。 |
| Pocket 0.2.11 · iPhone / iPad | 最低 iOS 16.0 或 iPadOS 16.0。需要单独安装签名的移动端应用。 |
| Pocket 0.2.11 · Android | 最低 [Android 8.0（API 26）](https://developer.android.com/tools/releases/platforms)。构建示例使用 arm64-v8a。请更新 Android System WebView，界面以 Chromium 105 为构建目标。 |

| 软件 | 要&nbsp;求 | 用途与安装 |
| --- | :---: | --- |
| Agent CLI | **必需** | 运行 Agent 需自备一个 CLI，如 [Codex CLI](https://github.com/openai/codex#installing-and-running-codex-cli) 或 [Claude Code](https://code.claude.com/docs/zh-CN/setup#install-claude-code)。先在终端登录并按需配置网络。 |
| [tmux](https://github.com/tmux/tmux/wiki/Installing#binary-packages) | **必需** | 启动或接回终端会话。完整版自带 3.7c。DEB 和 RPM 会安装系统版。Mac 精简版请另装，Apple 芯片可[下载 tmux 3.7c](https://github.com/tmux/tmux-builds/releases/download/v3.7c/tmux-3.7c-macos-arm64.tar.gz)。 |
| [Neovim](https://neovim.io/doc/install/#macos--os-x) | 可选 | 按 `⌘E` 用 `nvim` 编辑文件、共识或配置。[下载 Neovim](https://github.com/neovim/neovim/releases/latest/download/nvim-macos-arm64.tar.gz) |
| [Yazi](https://yazi-rs.github.io/docs/installation/#homebrew) | 可选 | 按 `⌘Y` 用 `yazi` 浏览文件。[下载 Yazi](https://github.com/sxyazi/yazi/releases/latest/download/yazi-aarch64-apple-darwin.zip) |
| [Codediff](#安装和更新插件) | 可选 | 审阅 Git 仓库中的改动。完整版自带。 |
| [Work Station](#安装和更新插件) | 可选 | 查看和委派工单。完整版自带。在线工单需要联网并授权对应服务。 |
| Git | 可选 | Codediff 审阅改动和 Work Station 自动验收都需要 /usr/bin/git。Mac 上缺少时可安装 [Apple 命令行工具](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools)。 |
| [Pocket](app/pocket/README.zh-CN.md#构建) | 可选 | 在手机或平板上继续会话时，Mac 需保持唤醒并运行 Vimber。离线示例无需连接。 |
| [WSS 中继](relay/README.zh-CN.md) | 可选 | 连接真实会话时，两端需能访问同一中继。直接部署需要 [Node.js 22.14+](https://nodejs.org/zh-cn/download)，[Docker](https://docs.docker.com/get-docker/) 镜像已包含 Node.js。 |

点击带链接的软件名查看安装说明。点击「下载」可直接获取适用于 Apple 芯片 Mac 的压缩包。Mac 上实测 tmux 3.7c。

桌面安装包无需 Homebrew、Node.js、Rust、完整 Xcode、Vim 或 LazyGit。所选 CLI 可能有自己的依赖。

[检查本机环境与各功能依赖](guides/zh/start.md#requirements) · [从源码构建](#从源码构建)

## 安装桌面版

下载所选文件和同版 `SHA256SUMS.txt`，按指南核对完整摘要。以下以 0.2.9 和 amd64 为例，实际安装时请改用下载的文件名。

- **[Ubuntu / Debian](guides/zh/start.md#linux)** 在下载目录执行 `sudo apt install ./Vimber-0.2.9-linux-amd64.deb`，然后运行 `vimber`。
- **[Fedora / Arch](guides/zh/start.md#linux)** Fedora 执行 `sudo dnf install ./Vimber-0.2.9-linux-amd64.rpm`。Arch 按指南装依赖，解压后运行 `./Vimber/vimber`。
- **[Windows](guides/zh/start.md#windows)** 先装好 [WSL 2 与 WSLg](https://learn.microsoft.com/windows/wsl/tutorials/gui-apps)，完整解压 ZIP，双击 `Install-Vimber.cmd`。从开始菜单启动，或在 PowerShell 运行 `wsl --exec vimber`。项目、CLI、tmux 都放在同一个 Linux 发行版中。
- **Mac** [检查系统要求](guides/zh/start.md#requirements)后按[源码构建步骤](#从源码构建)安装。0.2.9 的发布页没有经 Apple 公证的 Mac 包。

Linux 和 Windows 上，文中的 `⌘` 对应 `Ctrl+Alt`，如 `Ctrl+Alt+;` 返回画布、`Ctrl+Alt+K` 搜索。终端复制、粘贴用 `Ctrl+Shift+C/V`。除 Mac 完整版外，插件都可[按需安装](#安装和更新插件)。已安装的用户可以[核对并升级桌面端](guides/zh/start.md#upgrade)。

### 首次启动与安装帮助

在欢迎页用 `Tab` 和 `Enter` 选择「简体中文」并打开项目。Vimber 会检测 tmux 和本机 Agent CLI。若没找到 CLI，在同一系统的终端里安装并登录一个，再选「重新检测」。也可以选「复制 AI 配置提示词」。

如果没有适合你系统的包，可[从源码构建](#从源码构建)。`Vimber-Plugin-Kit` 供开发插件使用。

<details>
<summary><strong>让自己的 AI 帮忙安装，复制这段提示词</strong></summary>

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

</details>

<details>
<summary>精简版、开发工具与升级</summary>

- Mac 上已有 tmux、想自己挑插件时，Apple 芯片选 `-arm64.zip`，Intel 选 `-x86_64.zip`。
- `Vimber-Plugin-Kit-<版本>.zip` 是插件开发工具，使用 Node.js 22，不含桌面应用。
- 升级时先退出 Vimber，保留 `~/.vim-canvas/`。DEB、RPM 和 WSL 用户按原步骤安装新版，Mac 和 Linux 压缩包用户替换应用。自己安装的插件和锁定的版本优先。
- 输入 `:language zh-CN` 切换中文，`:language en` 切回英文。新版插件跟随[桌面语言](guides/zh/start.md#language)。

</details>

### 安装和更新插件

Work Station 和 Codediff 是单独分发的可选插件。公开预览包提供插件开发包，不含这两个插件。浏览画布、切换会话和共用 Markdown 说明都无需插件。

在画布输入 `:plugins`，或先按 `Space` 再按大写 `P`。**插件名旁是当前版本**，Work Station 和 Codediff 可以单独升级。参阅[带截图的插件管理指南](guides/zh/updates.md)。

- **已有新版文件时**，在对应卡片选[「从文件更新…」](guides/zh/updates.md#file)，打开签名的 `.vimber` 包，核对版本和权限后点「更新」。首次安装用「安装插件…」。
- **想检查新版时**，在插件管理按 `u`，选「查看更新」。默认检查随附版和[本机更新目录](guides/zh/updates.md#folder)。有公开正式版时，可按插件开启 [GitHub 更新源](guides/zh/updates.md#github)。自动检查后仍需确认。
- **升级遇到问题时**，先看[为什么没有更新](guides/zh/updates.md#problems)，或[回退到上一版、恢复随附版](guides/zh/updates.md#rollback)。

### 第一个会话

1. 输入 `:add ~/Projects/Atlas`。回车默认添加高亮目录。没有匹配时会创建目标和缺少的上级目录。想按输入的名称新建，从第一条候选按 `↑` 选择「创建并添加」。随后按 `o` 选择 CLI。
2. 按 `⌘;` 回画布，用 `h j k l` 选卡，`Enter` 只读浏览，`i` 进入终端，`Shift Z` 原地放大。按 `?` 查看当前键位。
3. 用 `⌘K` 跨项目搜索，或用 `]a` 跳到下一个待处理的会话。Codex 可以边运行边等你回答，同时出现在「待处理」和「进行中」。进入终端后按 `Shift ←` 回答排队的问题。

一张卡片跑测试时，你可以在另一张卡片里回消息。只要系统和 tmux 仍在运行，退出再打开 Vimber，选中原卡片按 `i` 就能[接回原来的 tmux 会话](guides/zh/start.md#resume)。

电脑重启后，原来的任务会停止。在支持恢复的会话里，按 `⌘⇧U` 查看已保存的对话，按 `i` 返回。用 `⌘U` 则可以翻看当前终端的滚屏记录。

**查看新回复。** 点顶部的[「未读」](guides/zh/start.md#unread)，或用 `]u` 和 `[u` 跨项目跳转。仅选中卡片会保留未读，按 `Enter` 查看或按 `i` 成功接入后标为已读。

**日常操作**　[找回收起的会话](guides/zh/sessions.md#recover) · [发送多份草稿](guides/zh/sessions.md#drafts) · [分叉对话](guides/zh/sessions.md#fork) · [设置 AI 值班](guides/zh/workflows.md#duty) · [用 MCP 查进度](guides/zh/settings.md#mcp)

**用键盘接入 MCP**　在画布按 `Space M`（大写 M），按 `1` 到「客户端」，再按 `n` 新建授权，核对项目范围后按 `Ctrl Enter` 创建。按 `Space` 勾选信任的 CLI，`Ctrl Enter` 应用更改。重连后调用一次 `get_capabilities`，按 `4` 到「记录」确认请求。小写 `Space m` 切换小地图。[接入与撤销](app/MCP.zh-CN.md)

## 在终端旁验收结果

在桌面端**任意 Agent 里按 `⌘P`**，选中最近的本地 HTML 报告，或从本地选择文件。按 `⌘Enter` 展开，`⌘I` 回终端边看边追问。预览默认关闭脚本。[查看操作与文件限制](guides/zh/keys.md#reports)

[![同一个窗口里，左边是自定义 CLI 的检查结果，右边是对应的本地 HTML 报告。](docs/media/report-zh-CN.webp)](guides/zh/keys.md#reports)

- **共享需求。** 把[一份 Markdown 共识](#桌面截图)连到多个会话。不同 CLI 通过钩子、重读文件或手动指定路径获取内容。Codex 需要先在 `/hooks` 确认一次信任。[核对 CLI 和版本](guides/zh/settings.md#notes)。
- **发送截图与看图。** 在支持的 CLI 中按 `⌘V`，确认附件后再发送。点击 Codex 回复里的[本地图片链接](app/README.zh-CN.md#codex-图片预览)可看图、放大或切换。

## 桌面截图

图中七个会话共用一份需求文档。按 `Space d` 写 Markdown 共识，保存后用 `Space l` [连到需要它的会话](guides/zh/settings.md#notes)。

[![同一份 Markdown 共识连到七个会话。卡片保留状态和 Vim 方向提示。](docs/media/desktop/shared-canvas.webp)](docs/media/desktop/shared-canvas.webp)

*截图来自中文界面，已隐去私人信息。点击截图可放大。*

<details>
<summary><strong>找会话、查快捷键</strong></summary>

按 `⌘K` 搜会话，按 `Space` 看下一键，按 `?` 打开[快捷键帮助](guides/zh/keys.md#canvas)，再按 `/` 搜索。新版会话列表还可筛选「未读」。

<p align="center">
  <a href="docs/media/desktop/session-search.webp"><img src="docs/media/desktop/session-search.webp" width="43%" alt="会话搜索可按状态筛选，底部提供「画布定位」和「只读查看」。"></a>
  <a href="docs/media/desktop/space-menu.webp"><img src="docs/media/desktop/space-menu.webp" width="16%" alt="Space 菜单列出每个操作的下一键。"></a>
  <a href="docs/media/desktop/shortcut-help.webp"><img src="docs/media/desktop/shortcut-help.webp" width="38%" alt="快捷键帮助里高亮显示搜索结果。"></a>
</p>

</details>

<details>
<summary><strong>在终端和放大的卡片里看图</strong></summary>

点击 Codex 回复里的图片链接，在完整终端或用 `Shift Z` 原地放大的卡片里[查看图片](guides/zh/keys.md#agent)。要放大图片本身，在预览中按 `⌘Enter`。

<p align="center">
  <a href="docs/media/desktop/image-preview.webp"><img src="docs/media/desktop/image-preview.webp" width="49%" alt="Codex 终端右侧预览雨中书店与鲸鱼的图片。"></a>
  <a href="docs/media/desktop/zoomed-session.webp"><img src="docs/media/desktop/zoomed-session.webp" width="49%" alt="原地放大的会话里也能查看图片，右上角可收起卡片。"></a>
</p>

</details>

<details>
<summary><strong>在 Neovim、Yazi 和 Agent 之间切换</strong></summary>

在会话里按 `⌘E` 打开 Neovim，`⌘Y` 用 Yazi 浏览文件，`⌘I` 回到 Agent。图中的 LazyGit 来自本机的 Neovim 配置。

<p align="center">
  <a href="docs/media/desktop/neovim.webp"><img src="docs/media/desktop/neovim.webp" width="49%" alt="Neovim 里打开本机安装的 LazyGit，查看手册改动。"></a>
  <a href="docs/media/desktop/yazi.webp"><img src="docs/media/desktop/yazi.webp" width="49%" alt="Yazi 左侧浏览项目文件，右侧预览发行指南。"></a>
</p>

</details>

## 十二款主题

[![同一组会话在十二款深浅主题中的效果，画面标有对应的切换命令。](docs/media/themes.gif)](guides/README.md#full-size-previews--主题原图)

按 `Space C` 后用 `j`、`k` 预览，`Enter` 应用，`Esc` 取消，`:colo config` 回到自己的配色。项目名较长时，试试 `:set sidebar_width=320`。[永久保存侧栏宽度](guides/zh/settings.md#appearance) · [跟随 macOS 和 Neovim 配色](guides/zh/themes.md)

**本地交互手册。** 在仓库根目录执行 `open docs/zh/index.html`，可以拖动滑块对比主题、搜索快捷键、生成并检查 `appearance.conf` 片段。在 GitHub 上也可以直接读 [Markdown 章节](guides/README.md)。

## 从一条工单到一次提交

用 `:plugins` 安装或启用签名驱动。两个驱动都拥有主窗口权限，安装前请核对发布者和权限。

1. **`Space w` · [Work Station](guides/zh/workflows.md#drivers)**　选任务并核对本地目录。按 `g` 直接委派，也可以把执行与验收交给两个独立会话。[试用离线工单](guides/zh/workflows.md#ticket)。
2. **`Space g` · [Codediff](guides/zh/workflows.md#diff)**　对比工作区、会话和暂存区。按 `S` [只暂存当前差异块](guides/zh/workflows.md#diff)。确认本地提交前，核对**整个暂存区**。

<p align="center">
  <a href="docs/media/desktop/work-station.webp"><img src="docs/media/desktop/work-station.webp" width="49%" alt="Work Station 展示 Linear 工单，可直接委派，也可分别指定执行和验收会话。"></a>
  <a href="docs/media/desktop/codediff.webp"><img src="docs/media/desktop/codediff.webp" width="49%" alt="Codediff 左右对比同一文件，支持暂存单个改块或整个文件。"></a>
</p>

### 任务从哪里来

在工作台按 `s`、`a` 管理来源。Linear 已随附。Outlook 与飞书需要先安装并授权。

| 来源 | 工作台显示的内容 |
| --- | --- |
| [离线来源示例](guides/zh/workflows.md#ticket) | 两条模拟工单与可编辑的 JSON 样例，无需账号 |
| [Linear](guides/zh/workflows.md#sources) | 分配给自己的未关闭 Issue、项目与评论 |
| [Outlook](guides/zh/workflows.md#sources) | 指定文件夹中有标旗的邮件 |
| [飞书](guides/zh/workflows.md#sources) | 「我负责的」未完成任务 |

## 在手机或平板上继续

**Pocket** 随项目提供源码。可[构建并签名 Android 版](guides/zh/pocket.md#android)，然后用[离线示例](guides/zh/pocket.md#demo)体验，无需中继或账号。

在 [Vimber Pocket](app/pocket/README.zh-CN.md) 里选「体验示例」，先[离线试用审批](docs/media/pocket.gif)。通过[私有中继](relay/README.zh-CN.md)连接 Android、iPhone 或 iPad。每台设备单独设置语言和权限。

- 用「待处理」「未读」「异常」找回需要处理的会话。发送时断线，重连后先看回执，避免重复发送。
- [回答 Agent 的问题](guides/zh/pocket.md#questions)。在「待处理」里打开标有「查看问题」的会话，点「回答」。先在「体验示例 → 设计行程卡片」里试试单选、多选和自填答案。
- 点「+ → 文件」[混选图片和文档](guides/zh/pocket.md#media)，最多 20 个，合计 256 MiB。
- [点开会话里的图片和视频](guides/zh/pocket.md#previews)。在 Mac 的「移动端」里为手机开启图片或视频预览。单张图片最多 48 MiB、5000 万像素，大图可先看缩略图。视频按需加载，可拖动进度条。项目外的文件夹需要单独授权。
- Agent 工作时，可[排队等下一轮](guides/zh/pocket.md#working)，也可以点「立即发送」追加到本轮。如果需要先中断，Pocket 会请你确认。「暂停」和「立即发送」需要在 Mac 上额外授权。
- [在手机上看共享项目的 HTML 报告](guides/zh/pocket.md#html)，原文上限 32 MiB，无需发布到公网。单独开启 HTML 预览即可，只读设备也能看。
- 在授权目录下[添加 Mac 上已有的项目](guides/zh/pocket.md#projects)。

## 开发自己的插件

在 Plugin Kit 根目录或主仓 `app/` 下用 Node.js 22 执行以下命令。请先确认目标目录和同名安装包不存在。

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

在 `:plugins` 安装 `my-counter.vimber`，输入 `:my-counter` 后按 `a`。跟着[面板教程](guides/zh/plugins.md#panel)试一次更新和中英文切换。

- [面板 API v2](app/plugins/PANELS.zh-CN.md) 用隔离脚本生成界面，按需申请权限。
- [来源 API v1](app/plugins/SOURCES.zh-CN.md) 把工单导出文件接入工作台。[简报 API v1](app/plugins/README.zh-CN.md) 用 JSON 组合已有数据与操作。
- [官方驱动](app/plugins/DRIVERS.zh-CN.md) 集成受信任的原生能力。[MCP](app/MCP.zh-CN.md) 按客户端授予访问范围，由桌面确认提案。

## 从源码构建

Linux 和 Windows 请看[在 Linux 或 WSL 2 中构建](guides/zh/start.md#linux-build)。在 Mac 上准备 Xcode 命令行工具、Node.js 22.14 或更新的 22.x（含 npm）、稳定版 Rust 和 Cargo（当前锁定依赖要求 Rust 至少 1.97）。首次构建需要下载依赖，Tauri CLI 随项目安装。运行会话时另需 tmux 和一个 Agent CLI。在仓库根目录执行以下命令。

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

默认构建纯主程序。生成本地 ZIP、插件开发包或预装版见[发行指南](RELEASING.zh-CN.md)。

[贡献指南](CONTRIBUTING.zh-CN.md) · [安全反馈](SECURITY.zh-CN.md) · [Apache-2.0](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)
