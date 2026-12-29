# <img src="docs/assets/mark.svg" width="42" align="absmiddle" alt="四张会话卡片"> Vimber

**用 Vim 键位在一张 macOS 画布上管理多个 Agent 终端。** 看一眼谁在等你，放大卡片直接回复，再回到其他任务。离开画布时，终端仍在 tmux 里运行。

[English](README.md) · [开始使用](#在-mac-上开始) · [使用手册](guides/README.md) · [主题](#十二套主题) · [开发插件](guides/zh/plugins.md) · [参与贡献](CONTRIBUTING.zh-CN.md)

[![左边的 Agent 在跑测试，右边等答复。按 Shift Z 原地放大并回复，回到画布时左边的 16 项测试已通过。](docs/media/canvas.gif)](guides/zh/keys.md)

*实机界面使用独立演示项目和模拟的 CLI 输出。[看完整画布](docs/canvas.png) · [看放大状态](docs/media/zoom.webp)。图中侧栏含两个选装驱动。*

## 在 Mac 上开始

先安装 tmux，在平时的登录终端配置并登录至少一个 Agent CLI。使用 Homebrew 可执行 `brew install tmux`。从源码构建还要准备 Node.js 22.14 或以上的 22.x、稳定版 Rust 和 Xcode 命令行工具。

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

只用本仓即可构建纯主程序。[Release 附件](https://github.com/newObjectccc/vimber/releases)公开后，Apple 芯片 Mac 可选纯主程序或预装 Work Station 和 Codediff 的完整包。请按 `SHA256SUMS.txt` 核对文件名和摘要。见[安装选择与常见问题](guides/zh/start.md)。

1. 输入 `:add ~/Projects/Atlas`，换成自己的已有目录。按 `o` 选择 CLI。
2. `⌘;` 离开终端。`h j k l` 选卡片，`Enter` 只读浏览，`i` 进入交互，`Shift Z` 原地放大。
3. 按 `]a` 找下一张待处理卡片，或用 `⌘K` 跨项目搜索。退出再打开 Vimber，选中卡片按 `i` 接回仍在运行的终端。

[快捷键](guides/zh/keys.md) · [配置指南](guides/zh/settings.md) · [桌面完整手册](app/README.md) · [MCP](app/MCP.md)

## 十二套主题

[![同样两张会话卡片依次切换十二套深浅配色，右上角附每套主题的命令。](docs/media/themes.gif)](guides/README.md)

按 `Space C`，用 `j` 和 `k` 实时预览，`Enter` 应用，`Esc` 取消，`:colo config` 恢复个人配置。想试浅色，可以直接输入 `:colo everforest-light`。

[Tokyo Night](docs/canvas.png) · [Catppuccin](docs/media/themes/catppuccin-latte.webp) · [Gruvbox](docs/media/themes/gruvbox-dark.webp) · [Everforest](docs/media/themes/everforest-light.webp) · [跟随系统与 Neovim 联动](guides/zh/themes.md)

**交互式手册。** 在主仓目录执行 `open docs/zh/index.html`，拖动分界线对比两套主题、搜索快捷键，或生成 `appearance.conf` 片段。[Markdown 版](guides/README.md)可直接在 GitHub 阅读。

## 从一条工单到一次审阅

在 `:plugins` 里启用签名驱动，或选择带版本号的 `.vimber` 文件安装。官方驱动有主窗口权限，请先核对发布者和访问范围。

| 按键 | 从哪里开始 |
| --- | --- |
| `Space w` | [Work Station](https://github.com/newObjectccc/vimber-workstation) 可以直接委派一条工单，也能分别安排执行与验收。 |
| `Space g` | [Codediff](https://github.com/newObjectccc/vimber-codediff) 对照工作区、本会话和暂存区。`Shift S` 只暂存一块改动。 |

连接真实账号前，先按[离线工单教程](guides/zh/workflows.md#ticket)走一遍。真正启动 Agent 会使用对应 CLI 已有的权限和额度。

### 任务从哪里来

工作台按 `s` 管理来源，按 `a` 选择服务或从文件安装。Linear 随主程序提供，随附的 Outlook 和飞书包需要确认安装和授权。

| 来源仓库 | 工作台读取的内容 |
| --- | --- |
| [离线示例](https://github.com/newObjectccc/vimber-source-example) | 两条虚构工单和一份可选的 JSON 导出文件 |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | 分给自己的未关闭 Issue、项目和评论 |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | 单个文件夹的标旗邮件 |
| [飞书](https://github.com/newObjectccc/vimber-source-feishu) | 「我负责的」未完成任务 |

## 做一个独立插件

在 `app/` 或 Plugin Kit 根目录使用 Node.js 22。添加独立面板无需重新构建主程序。

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

在 `:plugins` 选中 `my-counter.vimber`，打开 `:my-counter`，按 `a` 加一。下一步可以[更新面板](guides/zh/plugins.md#render)、[编写来源](guides/zh/plugins.md#source)或[组合 JSON 视图](guides/zh/plugins.md#view)。[插件总览](app/plugins/README.md)解释了原生能力的边界。

## 用手机或平板接着聊

[![Vimber Pocket 平板离线示例，左边是会话列表，右边是离线地图对话。](docs/media/tablet.webp)](guides/zh/pocket.md)

[Vimber Pocket](guides/zh/pocket.md) · [手机视图](docs/media/phone.webp) · [离线演示](docs/media/pocket.gif)

Pocket 可以离线试用续聊和审批。真实设备需要[专用中继](relay/README.md)和明确的配对授权。CLI 始终在 Mac 运行。

[参与开发](CONTRIBUTING.zh-CN.md) · [展示社区插件](guides/zh/contribute.md#plugin) · [安全反馈](SECURITY.md) · [发行说明](RELEASING.md) · [Apache-2.0](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)
