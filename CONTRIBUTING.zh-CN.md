# 参与 Vimber 开发

[English](CONTRIBUTING.md)

界面默认英文，简体中文通过 **Settings → Language** 切换。请把可见文案写成英文消息，在对应的 `zh-CN.js` 中补充译文并保留变量编号。核对中英文切换、重启和旧数据，确保用户原文、命令与 ID 不变。

请先用一条可以重现的用户操作说明问题、期望结果和实际结果。首次贡献可从文档、测试、快捷键提示或独立插件开始。涉及新的原生服务、权限、插件接口或存储迁移时，建议先在 Issue 里讨论边界和兼容策略。敏感问题请使用[私密渠道](SECURITY.zh-CN.md)。

## 在哪里提交改动

| 功能 | 入口 |
| --- | --- |
| 画布、终端与会话 | [桌面代码](app/src) · [原生服务](app/src-tauri/src) |
| 插件加载、权限与兼容 | [宿主](app/src/plugins) · [协议与开发包](app/plugins) |
| 移动端与配对 | [Pocket](app/pocket) · [Relay](relay) |
| 工作台界面与流程 | [vimber-workstation](https://github.com/newObjectccc/vimber-workstation) |
| 差异审阅与交互 | [vimber-codediff](https://github.com/newObjectccc/vimber-codediff) |
| 任务映射 | [各来源独立仓库](README.zh-CN.md#任务从哪里来) |

独立插件在自己的仓库测试。宿主内的 SDK 快照可以复制到独立仓库，修改协议后请同时验证旧包和新包。更新 `app/plugins/sources/` 时只复制来自对应发布版的签名包，逐字节比对并运行宿主检查。不要直接编辑安装包。

## 本地检查

Linux 和 Windows 的 WSL 2 环境请先[安装构建依赖](guides/zh/start.md#linux-build)。在 `app` 下运行 `npm test` 和 `npm run build`，再在 `app/src-tauri` 下运行 `cargo test --locked --lib`。另见[安装包检查](RELEASING.zh-CN.md#linux-和-windows-安装包)。下文的 Mac 应用打包、Apple 签名和 Pocket 测试需在 Mac 上执行。

在 Mac 上安装 Node.js 22.14 或更高的 22.x（含 npm）、稳定版 Rust 1.97+ 和 Cargo、Xcode 命令行工具。终端测试还需要 tmux。参阅[环境检查](guides/zh/start.md#requirements)。以下命令从仓库根目录执行，常规检查不需要真实平台凭据。运行桌面开发服务可在 `app/` 执行 `npm run tauri -- dev`，请避免与已安装的应用共用运行中的数据目录。

```sh
(cd app && npm ci --ignore-scripts && npm test && npm run build)
(cd app/pocket && npm run build)
(cd app && node plugins/check.mjs plugins/sources/*.vimber)
(cd app/src-tauri && cargo test --locked --features e2e -- --test-threads=4)
(cd relay && npm ci --ignore-scripts && npm test)
```

### 实测驱动升级

在 `app/` 执行下面的命令。准备两个目录，每个各含 `work-station.vimber` 和 `codediff.vimber`，可从对应发行版复制并改名。至少一个插件需要较高的新版本，另一个允许提供相同文件以测试同版重装。测试先验签，再用独立的 HOME、SQLite 与 tmux 验证安装、拒绝篡改、更新、停用、重启和卸载。测试会打开原生窗口，文件选择用预置包代替。

```sh
npm run build
(cd src-tauri && cargo build --locked --release --features tauri/custom-protocol,e2e --bin vim-canvas)
sandbox="$(mktemp -d)"
cp "${CARGO_TARGET_DIR:-src-tauri/target}/release/vim-canvas" "$sandbox/Vimber"
export VC_TEST_BINARY="$sandbox/Vimber"
export VIMBER_RELEASES="$HOME/fixtures/previous"
export VIMBER_UPDATES="$HOME/fixtures/next"
node test/native/official-plugins.mjs "$sandbox"
node plugins/seed.mjs "$sandbox/Plugins" "$VIMBER_RELEASES"/*.vimber
node test/native/official-plugins.mjs "$sandbox"
```

测试二进制包含脚本执行入口，严禁对外分发。更多场景见[桌面手册](app/README.zh-CN.md)。对照[发行指南](RELEASING.zh-CN.md)从干净源码重新构建发布版。

### 实测没有系统 tmux 的首次启动

接上一步，将 `VIMBER_FULL_LOCAL` 指向自己在本机生成并验证过的完整版 ZIP 绝对路径。在 `app/` 下使用新目录解压，只替换临时副本里的测试程序。测试使用隔离的 socket、临时用户目录和本地模拟的 Pi，覆盖切换语言、输入项目路径、重新检测 CLI 以及接回同一个进程。

```sh
first="$(mktemp -d)"
ditto -x -k "$VIMBER_FULL_LOCAL" "$first"
test_bin="$first/Vimber.app/Contents/MacOS/Vimber"
cp "$VC_TEST_BINARY" "$test_bin"
VC_TEST_BINARY="$test_bin" node test/native/first-session.mjs "$first"
```

## 更新双语手册

成对修改[中英文原稿](guides/README.md)，保留相同的章节 ID。在 `app/` 装好依赖后，从主仓根目录运行以下命令。

```sh
node scripts/docs/build.mjs
node scripts/docs/build.mjs --check
node scripts/docs/examples.mjs
open docs/zh/index.html
```

检查中英文切换、搜索、窄屏和改过的例子。原稿和生成产物一起提交。[维护说明](scripts/docs/README.md)列出了离线检查和单独发布 Pages 的步骤。

## 推荐社区插件

使用[社区插件展示模板](.github/ISSUE_TEMPLATE/plugin-showcase.md)，说明兼容版本、权限、数据去向、虚构测试用例、校验值和回退方法。详见[插件贡献指南](guides/zh/contribute.md#plugin)。收录文档不会授予原生权限或官方签名。

## 提交前

- 一个 PR 解决一个问题，说明用户会看到的变化和验证结果。界面变动请附无个人信息的截图，注明键盘和触控板操作是否一致。
- 保留兼容旧数据和已有插件的测试。修改故障处理时请覆盖失败后重试，避免把凭据、真实任务或终端原文写入日志。
- 请使用有权提交的代码和素材，注明第三方来源与许可。提交前检查 `git diff --cached` 和 Git 提交邮箱的公开范围。项目许可见 [LICENSE](LICENSE)。
