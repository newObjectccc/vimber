# 在 Mac 上开始

第一次使用，建议在 Apple 芯片 Mac 上安装完整版。准备一个已登录的 Agent CLI，就可以用键盘打开项目、启动会话，再接回同一个终端。

<a id="requirements"></a>

## 检查系统与必装软件

桌面版 **Vimber 0.2.6 只支持 Apple 芯片 Mac（arm64）**。Intel Mac、Windows、WSL 和 Linux 暂不支持。点苹果菜单的「关于本机」查看芯片和 macOS 版本，再从「Safari 浏览器」菜单查看版本。也可以在终端运行下面三条只读命令。

```sh
sw_vers -productVersion
/usr/sbin/sysctl -n hw.optional.arm64
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' /Applications/Safari.app/Contents/Info.plist
```

1. 第一行是系统版本。两个安装包的 arm64 程序都以 **macOS 11.0** 为编译下限。这个数字仅描述原生程序，无法保证旧系统上的全部功能。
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
| 安装插件或读取工单（可选） | 完整版含 Work Station 1.5.0 和 Codediff 1.1.0。精简版可离线安装签名的 `.vimber` 文件，无需 Node.js。从 GitHub 获取或更新需联网。[在线来源](workflows.md#sources)各自授权，离线示例免登录。 |
| 连接手机（可选） | [Pocket](pocket.md#requirements) 的真实会话需要运行中的 Mac 和专用中继。只用桌面端无需中继、Docker 或手机。 |

安装包已包含 SQLite。Homebrew 只是安装其他工具的一种方式。所选 CLI 自己需要的运行时请按该 CLI 的说明安装。

**版本排查参考。** 本机用 `--version` 查到 Codex CLI 0.180.0、Git 2.50.1、Neovim 0.12.5、Yazi 26.9.1。这些版本仅供对照。使用以下 CLI 自动读取共识时才有对应的最低版本要求，分别为 GitHub Copilot 1.0.111、Qwen Code 0.14.0 和 OpenCode 1.2.9。

<a id="archives"></a>

## 下载并打开 Vimber

打开 [GitHub Releases](https://github.com/newObjectccc/vimber/releases)，在正式版的 **Assets** 下找以 `-full-arm64.zip` 结尾的文件。如果只有 **Source code**，请等桌面包发布，或[从源码构建](#build)。

| 下载项 | 适用场景 |
| --- | --- |
| `Vimber-<版本>-full-arm64.zip` | **推荐。** 内含 tmux、Work Station 和 Codediff |
| `Vimber-<版本>-arm64.zip` | 已有 tmux，想自己[选择插件](workflows.md#drivers) |
| `Vimber-Plugin-Kit-<版本>.zip` | [开发插件](plugins.md)用的 Node.js 工具与示例，不含桌面程序 |

下载 ZIP 和同一发行页的 `SHA256SUMS.txt`。在下载目录把以下文件名换成实际名称，比较同名条目的完整摘要。

```sh
shasum -a 256 Vimber-0.2.6-full-arm64.zip
```

核对一致后解压，把 `Vimber.app` 放入「应用程序」并打开。升级前先退出 Vimber，保留 `~/.vim-canvas/`。若摘要不符或 macOS 无法验证开发者，请停止安装并核对来源。带 `-local` 的测试包仅供本机构建者验证。

<a id="ai"></a>

## 让 AI 帮忙安装

复制下面这段话给自己的 AI 助手。账号登录由你完成。

```text
请帮我在 Mac 上安装 Vimber。先检查芯片、macOS 和 Safari 版本，以及是否已安装。
仅在 Apple 芯片 Mac 上继续，核对发行说明的系统要求。Safari 低于 16.4 时提示更新。
不要预装开发工具或可选软件。
只从 https://github.com/newObjectccc/vimber/releases 选最新正式版的
Vimber-<版本>-full-arm64.zip 和同版 SHA256SUMS.txt。
核对摘要，解压后检查 Developer ID 签名和 macOS 安全评估。
没有公开包、无权访问或校验失败就停下告诉我。不要绕过系统安全检查。
安装或替换前问我，保留 ~/.vim-canvas/。完整版随附 tmux。
优先用我已有的 Agent CLI。缺少时先问我用哪个，由我自己登录。
最后带我用 :add 添加项目、按 o 创建会话、用 :plugins 核对两个插件。
```

<a id="tools"></a>

## 准备一个 Agent CLI

首屏用 `Tab` 选择操作，`Enter` 确认。已找到 tmux 和 CLI 时，直接[添加项目](#session)。完整版优先使用本机的 tmux，找不到时使用随附版。只有精简版和源码构建需要自己准备 tmux，例如 `brew install tmux`。

未检测到 CLI 时，可选「复制 AI 配置提示词」。也可以在日常终端里安装一个 CLI 并完成登录，再回 Vimber 选「重新检测」。以 Codex 为例，确认以下命令可用。

```sh
command -v codex
codex --version
```

Vimber 沿用 CLI 自己的账号和额度。需要编辑配置或共识时可装 Neovim，浏览文件可选装 yazi。

<a id="language"></a>

## 先切换到中文

未保存过语言偏好的用户会看到英文界面。在首屏选择「简体中文」，在 **Settings → Language** 选择「简体中文」，或在画布输入 `:language zh-CN`。输入 `:language en` 切回英文。改动立即生效，重启后保留。项目名、草稿和终端输出保持原文。

Work Station 1.5.0、Codediff 1.1.0 和 1.1.0 版任务来源会跟随主程序。如果插件仍显示旧语言，在 `:plugins` 核对个人安装和版本锁定。[Pocket 在手机上单独设置语言](pocket.md#language)。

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
- **逐个查看。** 依次按 `]`、`u` 跳到下一个未读会话，`[u` 跳到上一个。跳转会展开卡组，并将已收起的卡片放回画布。仅选中卡片会保留未读，按 `Enter` 查看或按 `i` 成功接入后标为已读。
- **找回看过的结果。** 用 `]d` 和 `[d` 在本轮已结束的会话之间跳转，包括已读的回复。

时间从最近一轮回复完成时算起，悬停可看具体时间。正在前台跟看最新输出时，新回复直接算已读。翻看历史时收到的新回复会保留提醒。只有能识别到本轮结束的会话才会显示完成时间。

要边看结果边追问，可以[打开本地 HTML 报告](keys.md#reports)。给多个会话同步需求时，先看[共识怎样送达](settings.md#notes)。

<a id="resume"></a>

## 接回原终端

关闭再打开 Vimber，选中原卡片按 `i`。会话运行在 Vimber 的独立 tmux 服务中。只要 Mac 保持运行，退出应用后终端进程仍会继续。

如果进程已经退出，支持恢复的 CLI 会先核对已保存的会话 ID、项目和本地记录。恢复对话无法重建进程里尚未保存的操作。可以先按 `Enter` 看预览，再决定是否接回。

<a id="build"></a>

## 从源码构建

在 Apple 芯片 Mac 上准备以下构建工具。使用下载的应用可以跳过本节。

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
