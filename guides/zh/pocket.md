# Vimber Pocket

用手机或平板查看 Agent 回复，终端继续在 Mac 上运行。先试用离线示例，再决定是否设置中继和共享真实项目。

<a id="language"></a>

## 在手机上切换语言

Pocket 0.2.7 默认使用英文。首次配对时点 **English** 选择「简体中文」。已连接时，在会话列表点 Mac 名称，打开 **Connection and permissions → Language**。每台设备独立保存，切换桌面语言不会改变手机界面或消息原文。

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

<a id="working"></a>

## 在 Agent 工作时发送消息

Mac 端需要 Vimber 0.2.3 或更高版本，手机端需要 Pocket 0.2.7 或更高版本。打开进行中的 Codex、Claude Code、Pi、Droid 或 Grok Build 会话，输入框下方会出现三个操作。

- **排队**。有回复权限即可使用。进行中按 `⌘ Enter` 或 `Ctrl Enter` 也会排队。每轮回复结束后，Mac 按顺序发下一条。点队列可移除消息或取回文字到草稿。取回文字或移除消息时会丢弃该条排队附件。
- **暂停**。确认后中断本轮，保留原会话和草稿，已经执行的操作仍然生效。队列同时暂停，点「恢复队列」才会继续发送。想继续被中断的任务，需要再发一条指令。
- **立即发送**。先预览消息，确认后 Mac 中断当前任务，核实原会话已能接收输入，再优先发送这条消息。原先排队中的消息会在新回复结束后依次发送。如果提示未确认送达，请核对会话再决定是否重试。

后两项需要在 Mac 的「移动端 → 权限」为这台手机勾选「中断回复与立即发送」并保存。默认关闭，已配对手机无需重新配对。在 Mac 按 `⌘;` 回到画布，释放正在使用的终端。审批和选择题请单独处理。

每个会话由一台设备排队，最多五条。Mac 确认排队后，手机可以离线。请保持 Mac 上的 Vimber 运行。消息六小时后过期，退出 Vimber、重启 Mac 或撤销回复权限都会清空待发队列。如果电脑先发了另一条指令，请核对会话和队列后再继续。

<a id="projects"></a>

## 从手机添加已有的 Mac 项目

在 Mac 的 `:mobile` 里给这台设备开启「允许添加项目」。只授权愿意共享的父目录，范围包括其中已有和将来的项目。在手机上点「添加项目」，逐级进入文件夹，核对名称再确认。离线示例可以试试「实验室」里的「山野天气」。[查看确认页](../../docs/media/pocket-confirm-zh.webp)。

手机只能选择已有的目录。新建目录请在[桌面画布使用 `:add`](start.md#session)。关闭此权限后，设备回到原配对项目，已添加的项目仍保留在 Mac 上。

<a id="access"></a>

## 管理访问范围

最近的会话消息也可能含敏感信息。Claude 命令审批、文件发送、添加项目、APK 下载、会话管理与删除卡片分别授权。审批前读完整条命令，核对项目和会话。点取消可保留待处理状态。

如果手机只能读，检查回复权限、Mac 连接、CLI 状态和未发送的草稿。Mac 正在操作终端时可能暂时不能回复。设备遗失请在 **Mac 上撤销授权**。仅在手机移除记录仍会保留 Mac 端授权。

![平板宽度下，Pocket 同屏展示会话列表与对话。使用离线示例。](../../docs/media/tablet.webp)

<a id="android"></a>

## 构建 Android 版本

以下目标是 ARM64，最低 Android 8.0。先准备桌面依赖、JDK 17、Android SDK、Build Tools 和 NDK。参阅 [Pocket 构建指南](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.zh-CN.md)，从主仓根目录执行以下命令。

```sh
rustup target add aarch64-linux-android
cd app/pocket
npm run init:android
npm run tauri -- android build --ci --apk --target aarch64
```

安装到设备时使用自己的签名配置，私钥留在 Git 之外。覆盖升级要求签名一致。正式版窗口有截图保护，本页截图来自离线浏览器示例。
