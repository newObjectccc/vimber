# Vimber Pocket

手机或平板从已授权的 Mac 读取会话、续聊，并查看正在等待处理的任务。使用 Tauri 2 和 Preact，iPhone、iPad、Android 手机和平板共用交互与连接协议。Mac 负责项目、模型登录、CLI 进程和原始会话。移动端不运行 tmux，也不需要安装各个 CLI。

## 先体验，再连接

点首页的「体验示例」，可以离线试用搜索、续聊和审批。示例使用虚构的「漫游日记」项目，消息只在本机显示，退出示例后清空。打开「离线地图缓存策略」可以试用代码和草稿，打开「修复日历跨时区显示」可以预览审批。

- 点左上角的 Mac 查看连接和权限。点项目名按 Git 分支查看会话。右上角可以搜标题、Agent 或分支，最近会话右边的筛选按钮可以只看待处理、进行中或有草稿的会话。
- 点会话进入对话。轻点回复下方的复制图标复制整条内容，代码框内可以单独复制代码。点输入框中的加号可以把选中文字放进代码块，也可以引用最近的一条回复。点右侧箭头发送，外接键盘支持 `⌘ Enter` 和 `Ctrl Enter`。直接按回车换行。
- 手机上点左上角返回，或从左边缘向右滑。平板可用宽度达到 760 CSS 像素时，列表和对话并排，点侧栏按钮可以展开或收起列表。切换会话、分屏或旋转时，每个原会话各自保留未发送的草稿。退出进程会清空草稿。
- 已获授权的 Claude 审批会出现在相应对话里。选择允许或拒绝后，先核对项目、会话和完整命令，再做最后确认。点「取消」会回到待处理状态。

真实连接需要双方可访问的 [专用中继](../../relay/README.md)。设备利用出站连接跨网，Mac 无需公网端口。正式应用只接受 `wss://`，需要可信证书。

1. 保持 Mac 唤醒，打开 Vimber。在「移动端」或 `:mobile` 里选择「设置中继」，一次性填写地址、接入密钥和电脑名称。接入密钥只用于连接自建中继。不要填模型密钥或 SSH 凭据。
2. 选择「配对新设备」，核对共享项目。默认允许在原会话回复。文件发送、会话管理、删除卡片和 Claude 命令审批需要另行开启。只想查看时关闭回复和审批。
3. 在 Vimber Pocket 扫描二维码，或选择「粘贴配对码」。两分钟内核对两端显示的六位数字和设备类型，仅在完全一致时于 Mac 允许配对。请勿把二维码、配对码或接入密钥发给别人。
4. 在 Mac 按 `⌘;` 回到画布。手机选择原会话，核对最后一条回复后发送。应在电脑同一张卡片看到新一轮，原会话 ID 不变。Mac 正在操作终端、CLI 忙碌、已有草稿或提示不明确时，手机可能只能阅读。
5. Mac 的「移动端」可以撤销访问。在线设备收到通知后清除配对，离线设备无法再连接原通道，可在设备设置中手动移除本机记录。设备遗失时请直接在 Mac 撤销。仅在手机移除记录不会替你删除 Mac 上的授权。

## 新建、附件和会话管理

两端更新后，在 Mac 右下角点「移动端」，找到设备，点「权限」，勾选所需操作并「保存权限」。旧配对不会自动获得新权限，也无需重新扫码。关闭回复会同时关闭附件和会话管理，删除还需要会话管理权限。

- 在会话列表点「新建」，选择 Mac 上可用的 Agent。发送第一条文字或附件时才会在共享项目创建卡片。请先在 Mac 完成对应 CLI 的安装、登录和项目首次确认。手机新建的 Codex 卡片若稍后要使用共识钩子，连线后可在 Mac 执行 `:restart`。
- 在新会话或原会话点输入框旁的加号，选图片或文件。单次最多 6 个非空附件，合计不超过 24 MiB。可以不填正文。传输时可取消，保留草稿和已选文件。传输中断时先核对提示，若已发出但未收到回执，请在原会话核实，避免重复提交。
- Mac 将附件保存在应用数据目录的 `uploads/` 下，默认是 `~/.vim-canvas/uploads/`，不写入项目。已发送的文件随原会话保留，删除卡片不会删除这些文件。需要清理时请先确认历史引用可以失效。新建 Codex 会话可直接传入 PNG 和 JPEG。其余情况会将附件路径和读取说明交给 CLI，实际读取取决于文件类型、模型和 Mac 上的访问权限。
- 点会话右上角的「…」可以收起会话。若有共识连线，收起前须确认断开。列表的「已收起」里可查看记录，在「…」里恢复到原会话。恢复不会自动重新连接共识。
- 选择「删除卡片」后，核对项目、标题、草稿等影响，再点「确认删除」。取消不会删除。确认在 60 秒后、卡片有相关变化或连接失效时作废。删除会结束对应终端并移除画布卡片、草稿和本地分叉快照，保留 CLI 历史。正在运行、等待审批或 Mac 正在使用的会话须先在 Mac 处理。

## 查看回复与网页

打开正在工作的会话时，手机会增量显示可识别的回复正文。Grok Build 只显示已写入会话记录的可见消息。Pi 的扩展可直接提供文本，其他 CLI 通过 Mac 上已绑定的终端提取可识别的回复片段。未识别的主题、CLI 版本或工具执行阶段可能暂时只显示「正在处理」。最终内容以 CLI 保存的对话为准。向上阅读时不会自动滚到底部，可点向下箭头回到最新回复。

Markdown 链接显示标题，带 `https://` 或 `http://` 的网址可以点开。Android 用独立的应用内网页窗口，iOS 使用应用内 Safari 浏览器，关闭后返回原会话。系统可能限制明文 HTTP。代码中的网址保持原样，外部图片不会自动加载。浏览器版离线示例只提供复制网址。

## 共享范围

- 每台移动设备同时配对一台 Mac，每次授权一个项目。Mac 最多保存 12 台设备。共享根目录的普通会话，排除计划、Work Station、自定义 Agent、子目录卡片和笔记。列表按活跃时间最多返回 180 张卡。另向开启会话管理的设备提供最多 120 张已收起的卡片。很长的标题可能进一步减少数量。
- 支持 Codex、Claude Code、Pi、Droid、Grok Build。需要 CLI 能提供可核实的记录和可识别的空输入状态。完整终端、登录、账号切换和重启仍由 Mac 处理。CLI 自身没有登录或需要交互时，手机不能绕过。
- 每次读取最多 80 条近期可见消息，序列化内容预算 180 KiB。消息和审批命令本身可能包含隐私，务必仅授权可信设备。单次回复最多 8 KiB，拒绝危险前缀、Tab 等控制字符和过期会话。无法确认投递结果时，请检查原会话，系统不会自动补发。
- 仅对显式授权的在线设备转发匹配的 Claude Code `PermissionRequest` 中的 Bash 请求，每次授权对应一条命令。需要通过本版本画布启动并加载相应钩子。35 秒内未处理或身份不匹配，交回 Claude 的本地流程。其他命令、提问和审批请在 Mac 处理。
- 断网期间不能提交。恢复前台后重新连接，当前进程内保留的草稿会与会话身份核对。应用内有完成和待处理提示。当前未接入 APNs 或 FCM，系统挂起时不保证后台提醒。退出进程不保留会话正文或未发草稿。
- 配对材料存入 Mac 钥匙串、iOS 的仅本设备解锁可读钥匙串，或由 Android Keystore 保护的应用私有文件。手机不保存中继管理密钥。中继能看到连接元数据及流量大小，正文和审批内容端到端加密。详见 [中继运维与撤销](../../relay/README.md)。

## 构建

使用 Node 22.14+、Rust stable 和 [Tauri 移动开发环境](https://v2.tauri.app/start/prerequisites/)。移动端使用 `app` 目录的锁定依赖。以下命令从仓库根目录开始。

```sh
(cd app && npm ci)
(cd relay && npm ci)
cd app/pocket
npm run build
npm run demo
```

`gen/demo/preview.html` 是可离线打开的单文件示例，禁止联网。原生应用使用独立的 `src-tauri`，避免把 macOS 终端和文件操作编入移动端。生成的 Xcode 与 Android Studio 工程、图标和构建产物不提交。更改原生模板后运行对应的初始化脚本，在本地签名配置另存后再重新生成。

### iPhone 和 iPad

需 macOS、完整 Xcode、iOS SDK、CocoaPods 与 Tauri 所需的原生工具。配置有效的签名 Team、设备或分发渠道后再安装。设备包最低版本为 iOS / iPadOS 16，支持两种设备族和 iPad 横竖屏。

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npm run init:ios
npm run tauri -- ios build --target aarch64
```

`scripts/ios.mjs` 同步设备族、AppIcon 和启动页，摄像头用途写在 `src-tauri/Info.plist`。未签名的设备编译结果仅供检查，不能直接安装到 iPhone 或 iPad。

### Android

需要 JDK 17、Android SDK、Build Tools、NDK 和 Rust 目标。下例只构建 ARM64，最低 Android 8.0。若需其他 ABI 请安装相应目标和完整 NDK。安装前使用自己的 Android 签名配置，保留私钥在仓库外。替换签名的安装包不能直接覆盖原包。

```sh
rustup target add aarch64-linux-android
npm run init:android
npm run tauri -- android build --ci --apk --target aarch64
```

`scripts/android.mjs` 把 `native/` 中的活动和配对存储插件写入生成工程，加入离线扫码模型、权限和 R8 保留规则。使用发布配置实测扫码，检查相机拒绝后的粘贴入口、底部导航、软键盘、横屏、返回手势和冷启动配对恢复。发布窗口设置了 `FLAG_SECURE`，保护截图与最近任务预览。

## 本地回归

回到仓库根目录。Mac 端原生测试需要 tmux 和图形会话。使用独立 HOME、临时项目和独立 tmux socket。测试构建以进程内存替代 Mac 钥匙串，允许回环测试地址。请勿分发带 `e2e` 特性的桌面包。验收截图可能含短时配对信息，请保存在 Git 忽略的目录中。

```sh
(cd relay && npm test)
cd app
npm test
npm run build
(cd src-tauri && cargo test --release --locked --lib --features e2e,tauri/custom-protocol)
(cd src-tauri && cargo build --release --locked --features e2e,tauri/custom-protocol)
bin=src-tauri/target/release/vim-canvas
artifacts="$(mktemp -d)"
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/fixture"
# 以下按本机已安装的工具选择。Droid 协议替身需要 Bun。
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/droid" --features --droid-fixture
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/cli" --features --installed codex pi claude
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/approval" --installed-approval
```

只想检查界面逻辑时，在 `app` 目录运行 `node --test test/pocket-view.test.js`。打开离线示例分别试用窄屏、平板、深色模式和软键盘。重点检查检索无结果后能恢复列表、切换会话不串草稿、代码块可以横向滚动、长消息有提示，以及取消审批后仍可重新选择。

测试用客户端从真实 Tauri 窗口截图识别二维码，核对六位数字和共享范围，再检查回复仅出现一次、重连保留会话、撤销后本地配对清除。安装版 CLI 测试使用回环模型服务。审批测试使用支持该钩子的 Claude Code 和专用临时目录，允许与拒绝各一个固定的文件写入，断言只有前者生效。Droid 替身验证协议与输入保护，不代表登录真实 Factory 服务已通过。

上线前另做两项验收。首先让真机通过蜂窝网络连接 Wi-Fi 下的 Mac，切换网络并重新打开应用，核对没有重复消息。然后分别撤销在线与离线设备，确认两者都无法读取后续内容。部署前请阅读 [中继说明](../../relay/README.md)。
