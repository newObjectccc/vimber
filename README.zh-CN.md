# <img src="docs/assets/mark.svg" width="40" align="absmiddle" alt="Vimber 四张会话卡片"> Vimber

**用 Vim 键位在一张 macOS 画布上管理多个 Agent 终端。** 一张卡片跑测试，另一张卡片等你确认。原地放大、答复再返回，旁边的任务继续在 tmux 里运行。重新打开 Vimber，还能接回原会话。

[English](README.md) · [上手](#在-mac-上开始) · [手册](guides/README.md) · [主题](#十二款主题) · [手机](#在手机或平板上继续) · [插件](#开发自己的插件)

[![左栏按项目列出会话，右侧六张卡片展示进度。高亮边框标出当前会话。](docs/canvas.png)](guides/zh/start.md#session)

*画面使用隔离的演示项目和模拟终端输出。[看原地答复动图](docs/media/canvas.gif) · [快捷键速查](guides/zh/keys.md) · [桌面完整手册](app/README.zh-CN.md)*

## 在 Mac 上开始

先安装 tmux（Homebrew 用户可执行 `brew install tmux`），在登录终端中启动并登录至少一个 Agent CLI。可以[从源码构建](#从源码构建)，也可以到 [Releases](https://github.com/newObjectccc/vimber/releases) 查看 Apple 芯片 Mac 的可用安装包。

| 选择的文件 | 包含的功能 |
| --- | --- |
| `Vimber-<版本>-arm64.zip` | 纯主程序，管理项目、终端、便签与会话 |
| `Vimber-<版本>-full-arm64.zip` | 主程序和签名的 Work Station、Codediff 驱动 |
| `Vimber-Plugin-Kit-<版本>.zip` | 插件工具、示例与文档，使用 Node.js 22，不含桌面应用 |

先对照 `SHA256SUMS.txt` [核对安装包](guides/zh/start.md#archives)，解压后拖入「应用程序」。升级时保留 `~/.vim-canvas/`。个人安装和版本锁定优先于随附驱动，版本与预期不符时可在 `:plugins` 核对。

**切换中文。** Vimber 0.2.3 在没有语言偏好时默认显示英文。在 **Settings → Language** 选「简体中文」，或在画布输入 `:language zh-CN`。用 `:language en` 切回英文。新版插件跟随桌面，项目名、草稿和终端输出保留原文。

### 第一个会话

1. 输入 `:add ~/Projects/Atlas`。回车默认添加高亮目录。没有匹配时会创建目标和缺少的上级目录。想按输入的名称新建，从第一条候选按 `↑` 选择「创建并添加」。随后按 `o` 选择 CLI。
2. 按 `⌘;` 回画布，用 `h j k l` 选卡，`Enter` 只读浏览，`i` 进入终端，`Shift Z` 原地放大。按 `?` 查看当前键位。
3. 用 `⌘K` 跨项目搜索，或用 `]a` 跳到下一个待处理的会话。Codex 可以边运行边等你回答，同时出现在「待处理」和「进行中」。进入终端后按 `Shift ←` 回答排队的问题。

## 在终端旁验收结果

在桌面端**任意 Agent 里按 `⌘P`**，选中最近的本地 HTML 报告，或从 Mac 选择文件。按 `⌘Enter` 展开，`⌘I` 回终端边看边追问。预览默认关闭脚本。[查看操作与文件限制](guides/zh/keys.md#reports)

[![同一个窗口里，左边是自定义 CLI 的检查结果，右边是对应的本地 HTML 报告。](docs/media/report-zh-CN.webp)](guides/zh/keys.md#reports)

- **共享需求。** 按 `Space d` 写 Markdown 共识，保存后用 `Space l` 连到会话。不同 CLI 通过钩子、重读文件或手动指定路径获取内容。Codex 需要先在 `/hooks` 确认一次信任。[核对 CLI 和版本](guides/zh/settings.md#notes)。
- **发送截图与看图。** 在支持的 CLI 中按 `⌘V`，确认附件后再发送。点击 Codex 回复里的[本地图片链接](app/README.zh-CN.md#codex-图片预览)可看图、放大或切换。

## 十二款主题

[![同一组会话在十二款深浅主题中的效果，画面标有对应的切换命令。](docs/media/themes.gif)](guides/README.md#full-size-previews--主题原图)

按 `Space C` 后用 `j`、`k` 预览，`Enter` 应用，`Esc` 取消，`:colo config` 回到自己的配色。项目名较长时，试试 `:set sidebar_width=320`。[永久保存侧栏宽度](guides/zh/settings.md#appearance) · [跟随 macOS 和 Neovim 配色](guides/zh/themes.md)

**本地交互手册。** 在仓库根目录执行 `open docs/zh/index.html`，可以拖动滑块对比主题、搜索快捷键、生成并检查 `appearance.conf` 片段。在 GitHub 上也可以直接读 [Markdown 章节](guides/README.md)。

## 从一条工单到一次提交

用 `:plugins` 安装或启用签名驱动。两个驱动都拥有主窗口权限，安装前请核对发布者和权限。

1. **`Space w` · [Work Station](https://github.com/newObjectccc/vimber-workstation)**　选任务并核对本地目录。按 `g` 直接委派，也可以把执行与验收交给两个独立会话。[试用离线工单](guides/zh/workflows.md#ticket)。
2. **`Space g` · [Codediff](https://github.com/newObjectccc/vimber-codediff)**　对比工作区、会话和暂存区。按 `S` [只暂存当前差异块](guides/zh/workflows.md#diff)。确认本地提交前，核对**整个暂存区**。

### 任务从哪里来

在工作台按 `s`、`a` 管理来源。Linear 已随附。Outlook 与飞书需要先安装并授权。

| 来源仓库 | 工作台显示的内容 |
| --- | --- |
| [离线来源示例](https://github.com/newObjectccc/vimber-source-example) | 两条模拟工单与可编辑的 JSON 样例，无需账号 |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | 分配给自己的未关闭 Issue、项目与评论 |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | 指定文件夹中有标旗的邮件 |
| [飞书](https://github.com/newObjectccc/vimber-source-feishu) | 「我负责的」未完成任务 |

## 在手机或平板上继续

在 [Vimber Pocket](app/pocket/README.zh-CN.md) 里选「体验示例」，先[离线试用审批](docs/media/pocket.gif)。通过[私有中继](relay/README.zh-CN.md)连接 Android、iPhone 或 iPad。权限由 Mac 控制。开启「允许添加项目」后，设备可在授权范围内[添加 Mac 上已有的目录](guides/zh/pocket.md#projects)。Pocket 的语言在手机上单独设置。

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

准备 macOS、Node.js 22.14 或更高的 22.x、稳定版 Rust、Xcode 命令行工具和 tmux。在仓库根目录执行以下命令。

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

默认构建纯主程序。生成本地 ZIP、插件开发包或预装版见[发行指南](RELEASING.zh-CN.md)。

[贡献指南](CONTRIBUTING.zh-CN.md) · [安全反馈](SECURITY.zh-CN.md) · [Apache-2.0](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)
