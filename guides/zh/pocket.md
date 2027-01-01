# Vimber Pocket

用手机或平板查看 Agent 回复，终端继续在 Mac 上运行。先试用离线示例，再决定是否设置中继和共享真实项目。

<a id="requirements"></a>

## 设备和连接要求

| 你要做的事 | 需要准备什么 |
| --- | --- |
| 在 iPhone 或 iPad 安装 Pocket 0.2.11 | 最低 iOS 16.0 或 iPadOS 16.0。界面以 Safari 16 为构建目标。使用适合设备的签名版本。 |
| 在 Android 安装 Pocket 0.2.11 | 最低 [Android 8.0（API 26）](https://developer.android.com/tools/releases/platforms)。当前 APK 只含 arm64-v8a。请更新 Android System WebView，界面以 Chromium 105 为构建目标。 |
| 试用离线示例 | 打开 Pocket 即可，无需账号、Mac、CLI 或中继。 |
| 连接真实项目 | 保持 [Mac 桌面端](start.md#requirements)运行并唤醒，双方都能访问带可信证书的 `wss://` 中继。CLI 和模型账号留在 Mac 上。使用本版的排队和即时发送功能，请搭配 Vimber 0.2.5+ 与 Pocket 0.2.9+。 |
| 自建中继 | [Relay 1.0.0](https://github.com/newObjectccc/vimber/blob/main/relay/README.zh-CN.md) 直接运行需要 Node.js 22.14+ 和 npm 安装的依赖。使用 Docker Compose 时镜像已含 Node.js。两种方式都需要配置接入密钥和 TLS。 |

系统版本是应用声明的安装下限，未逐版完成真机测试。只有自己构建原生应用才需要移动开发工具。iPhone 和 iPad 需要完整 Xcode、iOS SDK、CocoaPods 和签名配置，Android 见[构建步骤](#android)。

<a id="install"></a>

## 安装 Android 测试包

1. 用有仓库访问权限的账号打开 [v0.2.9 发布页](https://github.com/newObjectccc/vimber/releases/tag/v0.2.9)，在 **Assets** 下载 `Vimber-Pocket-0.2.11-arm64-test.apk` 和 `SHA256SUMS.txt`。安装包仅适用于 ARM64 安卓设备，版本码为 `2011`。
2. 核对 APK 的 SHA-256 与清单中同名条目一致。若电脑已安装 Android SDK Build Tools，还可以执行 `apksigner verify --print-certs Vimber-Pocket-0.2.11-arm64-test.apk`。测试证书的 SHA-256 应为 `f7f79dd2e1f224848b49df5d20e5c852791147cc79fa326dbf9e798dac284f13`。
3. 在手机上打开文件。相同测试签名的 0.2.10 选「更新」，无需先卸载。若提示签名不一致，请保留原应用并向提供安装包的人核对。首次安装可先点「体验示例」。

<a id="language"></a>

## 在手机上切换语言

Pocket 默认使用英文。首次配对时点 **English** 选择「简体中文」。已连接时，在会话列表点 Mac 名称，打开 **Connection and permissions → Language**。每台设备独立保存，切换桌面语言不会改变手机界面或消息原文。

<a id="demo"></a>

## 免登录试用

在 Pocket 选择**体验示例**。打开「漫游日记」，进入「修复日历跨时区显示」，点「核对并允许」查看 `npm test -- calendar`。点「取消」，审批请求仍然保留。在真实会话里，只有再点「允许一次」才会批准这条请求。再进「离线地图缓存策略」看代码并试着回复。示例不会执行命令，退出示例后消息清空。

![Pocket 离线示例。查看日历命令，取消确认，再进入另一个示例会话回复。](../../docs/media/pocket.gif)

如果从源码体验，可以构建下面的断网预览。产物是用浏览器打开的演示页，安装到手机需要另行构建应用。

```sh
(cd app && npm ci --ignore-scripts)
(cd app/pocket && npm run demo)
open app/pocket/gen/demo/preview.html
```

<a id="pair"></a>

## 连接自己的 Mac

1. 保持 Mac 唤醒，打开 Vimber。准备双方都能访问的[专用中继](https://github.com/newObjectccc/vimber/blob/main/relay/README.zh-CN.md)。正式客户端要求 `wss://` 和可信证书，两台设备均向外连接。
2. 在 Mac 输入 `:mobile`，设置中继地址、接入密钥和电脑名称。使用中继专用密钥，别在这里填模型或 SSH 凭据。
3. 选择「配对新设备」，只勾选需要共享的项目。只读时关闭回复。在 Pocket 扫码或粘贴配对码。
4. 两分钟内检查两端显示的六位数字和设备类型。完全一致时才在 Mac 允许。请勿分享配对码、二维码或中继密钥。
5. 在 Mac 按 `⌘;` 回画布。手机打开原会话。如果授权了回复，核对最后一条消息再发一句，原卡片应出现新一轮内容。

Codex 确认发出的进度通知会显示在原会话的回复之间。重新连接后可补读近期通知，手机不会为此发送系统推送。

<a id="working"></a>

## 在 Agent 工作时发送消息

**离线试一次。** 打开「体验示例 → 优化首页图片加载」，输入「再测一下弱网。」并点「排队」。在示例回复结束前点「1 条排队中」，选「取回文字到草稿」，再点「立即发送」。这条消息会直接追加到正在进行的 Codex 任务中。

要在本轮追加消息，请使用 Vimber 0.2.5 和 Pocket 0.2.9 或更高版本。打开进行中的 Codex、Claude Code、Pi、Droid 或 Grok Build 会话。如果 Mac 正在操作该终端，先按 `⌘;` 回到画布。审批和选择题请单独处理。

- **排队**只需回复权限。Agent 工作时按 `⌘ Enter` 或 `Ctrl Enter` 也会排队。每轮回复结束后，Mac 按顺序发下一条。
- **暂停 → 中断本轮**会保留原会话和草稿，已经执行的操作仍然生效。之后可以直接发新指令。排队消息会等你点「恢复队列」再发。
- **立即发送**优先把消息追加到本轮，输入框上方会说明发送方式。需要打断时，先核对消息，点「中断并发送」后 Mac 才会中断本轮、核实原会话并发送。取消会保留草稿。原队列在回复结束后继续，已暂停的队列仍需手动恢复。

各个 CLI 如何处理「立即发送」

- **Codex** 支持在本轮追加指令。**Pi** 可以在下一步处理追加的指令。
- **Droid** 的空输入框显示 `Enter to steer · Ctrl+Enter to queue` 时可以直接追加。如果手机显示「打断再发」，点它可以核对消息并确认。
- **Claude Code 和 Grok Build** 通常会把回车提交的消息排队。Pocket 会先请你确认是否中断再发。旧版组合（从 Vimber 0.2.3 和 Pocket 0.2.7 起）在所有 CLI 上都需要这一步确认。

若 Mac 无法核对输入框或确认送达，请先查看原终端再决定是否重试。仅支持终端、无法核实会话和轮次记录的 CLI 仍需在 Mac 上使用。

「暂停」和「立即发送」还需要在 Mac 的「移动端 → 权限」为这台设备开启「中断回复与立即发送」。此权限默认关闭，保存后无需重新配对。

每个会话只允许一台设备排队，最多五条。Mac 确认排队后，手机可以离线，请保持 Mac 上的 Vimber 运行。每条消息六小时后过期。若无法确认送达，重试前先核对会话，避免重复发送。[队列恢复和附件处理](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.zh-CN.md#在-agent-工作时发送消息)

<a id="media"></a>

## 混选附件、查看图片和打开链接

在「体验示例 → 整理发布说明」里点「+ → 文件」，同时选一张图片和一份文档。点图片放大，关闭预览后仍可修改草稿。示例文件只留在设备上。

- **发送到 Mac。** 使用 Vimber 0.2.8 与 Pocket 0.2.10 或更高版本，在 Mac 的「移动端」里为设备开启回复和上传权限。一条消息最多 20 个非空附件，合计 256 MiB。Vimber 0.2.8 以前限制为 6 个、合计 24 MiB。点附件数量可逐个检查或移除。
- **查看已发图片。** 点开会话中的图片，双击或双指缩放。需要在 Mac 上单独开启[图片预览权限](#previews)。
- **断线后核对。** 重连时 Pocket 查询发送回执。若送达情况不明，先看原会话与队列，再选择收起原稿或继续编辑。未发送的草稿仅在本次运行期间保留。[图片权限与链接范围](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.zh-CN.md#查看图片与打开链接)

<a id="previews"></a>

## 点开电脑上的图片和视频

1. 在 Mac 上打开 Vimber 0.2.9 或更高版本，进入「移动端 → 这台手机 → 权限」，按需打开「预览会话图片」或「预览会话视频」。两项默认关闭，只读设备也可开启。
2. 共享项目内的媒体可以直接预览。要看项目外的文件，勾选「允许打开项目外的媒体链接」，选择具体目录，例如 `~/Movies/Review`，然后保存。可添加多个目录。授权包含子目录，对这台手机能看到的全部共享会话生效。手机无法据此浏览文件夹。
3. 在 Pocket 0.2.11 或更高版本中点 Agent 最终回复里的链接，无需重新配对。可请 Agent 这样回复，“请把样片写成链接，例如 `[播放样片](~/Movies/Review/clip.mp4)`，方便我在手机上点开。”

| 文件 | 预览方式 |
| --- | --- |
| PNG、JPEG、WebP、GIF | 单张最多 48 MiB，5000 万像素，单边 16,384 像素。若先看到缩略图，点「查看原图」可继续放大看细节。 |
| MP4、M4V、MOV、WebM | 按需分段播放，可拖动进度条。高码率视频可能需要缓冲。若手机不支持该编码，可试用 H.264 视频和 AAC 音频的 MP4。 |

看不到文件时，请核对权限和路径。打开含空格的路径时可让 Agent 写成 `[图片](<~/Pictures/Trip Photos/sea.jpg>)`。文件更新后请重新点开。要取消授权，在 Mac 上移除对应文件夹或关闭预览权限并保存。

<a id="projects"></a>

## 从手机添加已有的 Mac 项目

在 Mac 的 `:mobile` 里给这台设备开启「允许添加项目」。只授权愿意共享的父目录，范围包括其中已有和将来的项目。在手机上点「添加项目」，逐级进入文件夹，核对名称再确认。离线示例可以试试「实验室」里的「山野天气」。[查看确认页](../../docs/media/pocket-confirm-zh.webp)。

手机只能选择已有的目录。新建目录请在[桌面画布使用 `:add`](start.md#session)。关闭此权限后，设备回到原配对项目，已添加的项目仍保留在 Mac 上。

<a id="html"></a>

## 在手机上看 Mac 里的 HTML 报告

先试用可以选「体验示例 → 整理发布说明」，点 `release-notes.html` 旁的「预览」。

1. 将 Mac 和 Pocket 都更新到支持 HTML 预览的版本。Mac 保持唤醒并打开 Vimber。在「移动端」找到已配对的手机，点「权限」，开启「预览 Agent 回复中的 HTML」并保存。无需重新配对，也可以只给阅读权限。
2. 在手机原会话中点 Agent 回复里的报告链接。如果回复只写了文件路径，点下方的「预览」。可以读正文、跳到页内章节、点开配图。点右上角刷新可重新读取 Mac 上的版本，返回时保留草稿。
3. 若链接是 `http://localhost:8080/`，手机会提示需要的端口。请先确认 Mac 上的 8080 只用于你信任的静态网站，再在该设备的「本机预览端口」中填 `8080` 并保存。只看文件时请留空。端口授权对这台设备能访问的所有项目生效，请避开管理后台和 API 端口。

UTF-8 HTML 原文件最多 32 MiB，配图最多 64 张、合计 64 MiB。报告内容通过原配对的加密连接传输。手机和 Mac 可以在不同网络，无需将网页发布到公网。请让 Agent 把报告、样式和图片放在共享项目里，例如 `.report/行程/index.html` 及其旁边的 `assets/`。手机显示静态内容，依赖 JavaScript 的页面请在 Mac 上打开。

<a id="access"></a>

## 管理访问范围

最近的会话消息也可能含敏感信息。Claude 命令审批、文件发送、添加项目、HTML 预览、APK 下载、会话管理与删除卡片分别授权。审批前读完整条命令，核对项目和会话。点取消可保留待处理状态。

如果手机只能读，检查回复权限、Mac 连接、CLI 状态和未发送的草稿。Mac 正在操作终端时可能暂时不能回复。设备遗失请在 **Mac 上撤销授权**。仅在手机移除记录仍会保留 Mac 端授权。

![平板宽度下，Pocket 同屏展示会话列表与对话。使用离线示例。](../../docs/media/tablet.webp)

<a id="android"></a>

## 构建 Android 版本

准备 Node.js 22.14 或更新的 22.x、npm、稳定版 Rust 和 Cargo、JDK 17、Android SDK、Build Tools 和 NDK。当前生成的工程使用 SDK 37 编译，安装下限仍为 API 26。参阅 [Pocket 构建指南](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.zh-CN.md)，从主仓根目录执行以下命令。

```sh
(cd app && npm ci --ignore-scripts)
rustup target add aarch64-linux-android
cd app/pocket
npm run init:android
npm run tauri -- android build --ci --apk --target aarch64
```

安装到设备时使用自己的签名配置，私钥留在 Git 之外。覆盖升级要求签名一致。正式版窗口有截图保护，本页截图来自离线浏览器示例。
