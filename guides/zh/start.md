# 在 Mac 上开始

把项目放上画布，离开正在运行的终端，再接回同一张卡片。只管理会话时，桌面主程序就够用。需要接工单或审阅 Git 改动时，再安装对应驱动。

<a id="tools"></a>

## 准备本机工具

arm64 安装包适用于 Apple 芯片 Mac。先在平时用的登录终端检查 **tmux** 和一个已配置的 Agent CLI。下面以 Codex 为例，可以换成你自己的命令。

```sh
tmux -V
command -v codex
codex --version
```

用 Homebrew 可以执行 `brew install tmux`。请先单独启动 CLI，完成它自己的登录。Vimber 沿用这个账号和额度。需要编辑设置与共识时再装 Neovim，浏览文件时可选装 yazi。

<a id="build"></a>

## 从源码构建

手头已有主仓源码时，从这里开始。准备 Xcode 命令行工具、稳定版 Rust 和 Node.js 22.14 或更新的 22.x。以下命令从仓库根目录执行，无需克隆其他仓库或持有发布密钥。

```sh
cd app
npm ci --ignore-scripts
npm run tauri -- build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Vimber.app
```

这里构建的是纯主程序。新用户会看到空画布，老用户仍从 `~/.vim-canvas/` 读取已有项目。启动前请先关闭使用同一份数据的其他版本。

<a id="archives"></a>

## 选择安装包

维护者发布 [Release](https://github.com/newObjectccc/vimber/releases) 后，按用途选择附件。GitHub 自动生成的源码压缩包仍需按上一步构建。

| 文件 | 内容 |
| --- | --- |
| `Vimber-<版本>-arm64.zip` | 画布、便签与终端 |
| `Vimber-<版本>-full-arm64.zip` | 主程序预装 Work Station 和 Codediff |
| `Vimber-Plugin-Kit-<版本>.zip` | [插件开发](plugins.md)所需的 Node.js 工具与示例，不含桌面程序 |

将 ZIP 和同一发行页的 `SHA256SUMS.txt` 放在一起。在下载目录把示例文件名换成实际文件名，逐字核对同名文件的完整摘要。

```sh
shasum -a 256 Vimber-0.2.1-arm64.zip
```

摘要不符就停止安装。核对后解压，把 Vimber 拖入「应用程序」再打开。遇到无法验证开发者的提示，先核对发布者和构建说明。本地签名的测试包可能没有经过 Apple 公证，也可以选择从已审阅的源码构建。

<a id="session"></a>

## 第一个会话

1. 在画布输入 `:add ~/Projects/Atlas`，换成自己的**已有项目目录**。`Tab` 进入子目录，`Enter` 添加。
2. 按 `o` 选择 CLI，按 `Enter`。终端会在这个项目里打开。发送真实请求会使用你的 CLI 账号。
3. 按 `⌘;` 离开终端。用 `h j k l` 选卡片，`Enter` 只读浏览，`q` 返回，`i` 进入交互。
4. 在画布按 `Shift Z` 原地放大，处理完按 `⌘;` 收回。卡片应留在原来的位置。

![选中的会话在画布上原地放大。终端使用演示数据，左侧插件入口需另行安装或使用预装版。](../../docs/media/zoom.webp)

<a id="resume"></a>

## 接回原终端

关闭再打开 Vimber，选中原卡片按 `i`。会话运行在 Vimber 的独立 tmux 服务中。只要 Mac 保持运行，退出应用后终端进程仍会继续。

如果进程已经退出，支持恢复的 CLI 会先核对已保存的会话 ID、项目和本地记录。恢复对话无法重建进程里尚未保存的操作。可以先按 `Enter` 看预览，再决定是否接回。

<a id="help"></a>

## 遇到问题时

- **找不到 CLI。** 先检查登录终端的 PATH，并确认 CLI 能正常启动。改了 PATH 或代理后重新打开 Vimber。已运行的进程仍使用原环境。
- **找不到 Space w 或 Space g。** 在 `:plugins` 查看驱动是否已安装并启用。可安装签名包或使用预装版。接下来可以[试用离线工单](workflows.md#ticket)。
- **卡片还有预览，找不到记录。** 保留卡片和文件，找回匹配的本地记录后再按 `i`。普通终端接入可能只能接回存活的进程。
- **快捷键和示例不一样。** 按 `⌘,` 搜操作名，查看当前生效的键位。[快捷键手册](keys.md)列的是默认值。
