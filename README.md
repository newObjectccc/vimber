# Vimber

在 macOS 的一张画布上处理多个 Agent 会话。用 Vim 键位切换项目、查看终端和编写 Markdown。每张会话卡都连接到自己的 tmux 会话，收起卡片后，进程仍可继续运行。

**试一次**　选择项目，按 `o` 新建会话，按 `Enter` 只读浏览，按 `i` 进入终端。用 `⌘;` 回到画布。按 `Space P` 管理插件。

[桌面使用手册](app/README.md) · [插件开发](app/plugins/PANELS.md) · [移动端](app/pocket/README.md) · [中继](relay/README.md)

## 在 Mac 上构建

需要 Node.js 22、稳定版 Rust、Xcode 命令行工具和 tmux。要运行 Agent，请先在登录终端里安装并配置对应的 CLI。

```sh
cd app
npm ci
npm run tauri -- build --bundles app
open src-tauri/target/release/bundle/macos/Vimber.app
```

只下载这个仓库就能构建。首次启动没有项目时，用 `:add ~/项目` 添加目录。若已使用旧版，Vimber 会继续读取 `~/.vim-canvas/`。

## 三个独立仓库

| 仓库 | 用途 | 打开方式 |
| --- | --- | --- |
| `vimber` | 画布、终端、会话、本机服务、插件管理和 SDK | `Space P` |
| `vimber-workstation` | 从 Linear Issue 准备共识与用例，安排执行和验收会话 | `:work` 或 `Space w` |
| `vimber-codediff` | 查看会话改动，暂存、提交和管理工作树 | `:diff` 或 `Space g` |

后两个入口在安装对应插件后出现。打开 `:plugins`，选择签名的 `.vimber` 文件，确认版本和访问范围。更新、停用和卸载都在同一个页面。已有会话和个人配置会保留。使用随附版本的发行包时，可以直接打开这两个插件。

## 制作插件

- **会话面板与工具**　按 [API v2 示例](app/plugins/PANELS.md)创建独立插件。通过授权读取数据，在隔离环境中执行。使用已有组件、事件和权限时，无需改主程序。
- **简报与任务列表**　使用 [API v1 JSON](app/plugins/README.md) 定制视图。
- **官方插件和发行版**　见 [签名、版本兼容与随附打包](app/plugins/DRIVERS.md)。官方驱动与主程序共享窗口权限，只有绑定的发布密钥可以签发。增加原生能力或信任新的发布者需要升级主程序。

## 本地验证

在 `app/` 运行 `npm test` 和 `npm run build`。在 `app/src-tauri/` 运行 `cargo test --locked --features e2e`。带 `e2e` 特性的二进制只用于测试，不用于分发。
