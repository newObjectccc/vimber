# Vimber

[English](README.md)

**切换语言**　Vimber 0.2.2 默认使用英文。在 **Settings → Language** 选择「简体中文」，或输入 `:language zh-CN`。输入 `:language en` 可切回英文。旧版没有保存过语言偏好时也会默认使用英文。Work Station 1.5.0、Codediff 1.1.0 和新版来源跟随桌面偏好。Pocket 在配对首页或「连接与权限」单独设置语言。切换不改动项目名、草稿和对话内容。

**用 Vim 键位在一张 macOS 画布上管理多个 Agent 终端。** 切到另一个项目时，原会话留在 tmux 里继续运行。回来后，选中卡片就能看进度、读回复或接着输入。

[下载 Vimber](https://github.com/newObjectccc/vimber/releases/latest) · [桌面手册](app/README.zh-CN.md) · [开发插件](app/plugins/PANELS.zh-CN.md) · [参与开发](CONTRIBUTING.zh-CN.md)

![Vimber 测试画布。左侧按项目列出会话，右侧六张卡片同时呈现各项任务的进度](docs/canvas.png)

*图中使用演示项目和模拟的终端输出。每张卡片对应一个会话，当前卡片带有高亮边框。*

## 在 Mac 上开始

需要 tmux 和至少一个已配置好的 Agent CLI，例如 Codex 或 Claude Code。请先确认能在自己的登录终端里启动它。可用 Homebrew 安装 tmux，命令为 `brew install tmux`。

在 [Releases](https://github.com/newObjectccc/vimber/releases/latest) 选择适合 Apple 芯片 Mac 的附件。首次发布前可按下方步骤从源码构建。

| 我想做什么 | 选择的文件 |
| --- | --- |
| 管理终端、便签、项目与会话 | `Vimber-<版本>-arm64.zip` |
| 从工单启动任务、审阅 Git 改动 | 带 `-full-arm64.zip` 的版本，随附 Work Station 和 Codediff |
| 开发面板或接入自己的工单系统 | `Vimber-Plugin-Kit-<版本>.zip`，只需要 Node.js 22 |

将 ZIP 和同一发行页的 `SHA256SUMS.txt` 放在一起，在下载目录运行 `shasum -a 256 文件名.zip`，逐字核对同名文件的摘要。解压应用，拖入「应用程序」后打开。已有配置和会话仍从 `~/.vim-canvas/` 读取。

### 第一个会话

1. 输入 `:add ~/项目目录`，按 `Enter` 添加选中的目录。没有匹配项时会创建目录并添加项目。按 `o` 选择一个 CLI，创建会话。
2. 在画布上用 `h j k l` 选择卡片。按 `Enter` 只读浏览，按 `i` 进入终端。按 `⌘;` 回到画布，终端继续运行。
3. 按 `Space d` 写一份共识，再按 `Space l` 连到会话，下次提问就会带上它。见[支持共识的 CLI](app/README.zh-CN.md#支持共识的-cli)。
4. 按 `Space P` 或输入 `:plugins` 查看已安装的插件。没有选装插件时也能使用画布。若要连接手机，见 [Vimber Pocket](app/pocket/README.zh-CN.md) 和[中继服务](relay/README.zh-CN.md)。

## 从一条工单到一次提交

按 `Space w` 在 [Work Station](https://github.com/newObjectccc/vimber-workstation) 选中任务。确认目录和 Agent 后，按 `g` 委派，也可以分别安排执行和验收。回到会话后，按 `Space g` 用 [Codediff](https://github.com/newObjectccc/vimber-codediff) 审阅差异，逐块暂存。

使用纯主程序时，先在 `:plugins` 选择相应驱动的签名 `.vimber` 文件。两个驱动都拥有主窗口权限，请先核对发布者和版本。

### 任务从哪里来

工作台内按 `s` 管理来源，按 `a` 选择服务或从文件安装。Linear 随主程序提供。Outlook 与飞书的签名包随附在本版本中，确认安装并授权后才会读取数据。

| 来源仓库 | 工作台显示的内容 |
| --- | --- |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | 分配给自己的未关闭 Issue、项目与评论 |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | 指定文件夹中有标旗的邮件 |
| [飞书](https://github.com/newObjectccc/vimber-source-feishu) | 「我负责的」未完成任务 |
| [离线来源示例](https://github.com/newObjectccc/vimber-source-example) | 两条模拟工单和一份可编辑的 JSON 样例，无需账号 |

## 从源码构建

只需本仓库。准备 Node.js 22.14 或更高的 22.x、稳定版 Rust 和 Xcode 命令行工具。在仓库根目录依次运行以下命令。

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

默认生成纯主程序。若要构建带本地签名的 ZIP、开发包或随附驱动的版本，见[发行指南](RELEASING.zh-CN.md)。

## 做一个自己的插件

- [会话面板 API v2](app/plugins/PANELS.zh-CN.md) 适合添加统计、操作和独立视图。通过声明申请所需权限，在隔离环境里执行。
- [数据来源 API v1](app/plugins/SOURCES.zh-CN.md) 将本地 JSON 映射为任务。复用工作台的搜索、委派和验收流程，无需改动主程序。
- [简报 API v1](app/plugins/README.zh-CN.md) 用 JSON 组合现有数据。需要新增原生能力、授信发布者或接入新的认证服务时，请先阅读[官方驱动边界](app/plugins/DRIVERS.zh-CN.md)。

[贡献指南](CONTRIBUTING.zh-CN.md) · [安全反馈](SECURITY.zh-CN.md) · [Apache-2.0](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)
