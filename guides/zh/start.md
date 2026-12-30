# 在 Mac 上开始

第一次使用，建议在 Apple 芯片 Mac 上安装完整版。准备一个已登录的 Agent CLI，就可以用键盘打开项目、启动会话，再接回同一个终端。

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
shasum -a 256 Vimber-0.2.5-full-arm64.zip
```

核对一致后解压，把 `Vimber.app` 放入「应用程序」并打开。升级前先退出 Vimber，保留 `~/.vim-canvas/`。若摘要不符或 macOS 无法验证开发者，请停止安装并核对来源。带 `-local` 的测试包仅供本机构建者验证。

<a id="ai"></a>

## 让 AI 帮忙安装

复制下面这段话给自己的 AI 助手。账号登录由你完成。

```text
请帮我在 Mac 上安装 Vimber。先确认是 Apple 芯片，并检查是否已安装。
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

手头已有主仓源码时，从这里开始。准备 tmux、Xcode 命令行工具、稳定版 Rust 和 Node.js 22.14 或更新的 22.x。以下命令从仓库根目录执行，无需克隆其他仓库或持有发布密钥。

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
