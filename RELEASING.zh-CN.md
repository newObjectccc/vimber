# 发布 Vimber

[English](RELEASING.md)

桌面、两个官方驱动和四个来源仓库分别维护版本、标签和 Release。首次公开时，先创建对应的仓库并启用私密漏洞报告。只有确认有权公开的代码和素材才可进入发行标签。提交历史、账号邮箱、实际下载文件都要单独检查。

## 1. 选择本次交付

| 要交付的内容 | 准备工作 |
| --- | --- |
| 纯主程序 | 只需本仓库。三个随附来源仍在宿主中，使用它们需要 Work Station。 |
| 纯主程序和预装版 | 另备独立发行的 [Work Station](https://github.com/newObjectccc/vimber-workstation/releases) 和 [Codediff](https://github.com/newObjectccc/vimber-codediff/releases) 签名安装包。 |
| 插件开发包 | 两种构建均自动生成。解压后的根目录有说明、SDK、示例和本机校验器。 |

在 Apple 芯片的 Mac 上打开一个干净的发布检出。需要 Node.js 22.14 或更高的 22.x、Rust stable、Xcode、Python 3 和 tmux。请先运行[贡献指南](CONTRIBUTING.zh-CN.md)的检查，确认三份桌面版本一致。不要把 Pocket 与桌面版本号绑在一起。

首次使用推荐**完整版**。[运行时构建脚本](scripts/macos-tmux.mjs)下载固定版本的 tmux、libevent、utf8proc 和 jemalloc 源码，核对 SHA-256 后用系统工具构建。离线时将 `VIMBER_RUNTIME_SOURCES` 指向包含这四个原名压缩包的目录。精简版跳过此步骤。完整版随附许可文件，先签名辅助程序和动态库，再签整个应用。

```sh
node -p 'require("./app/package.json").version'
node -p 'require("./app/src-tauri/tauri.conf.json").version'
grep '^version =' app/src-tauri/Cargo.toml | head -1
git status --short
git log --all --format='%an <%ae> | %cn <%ce>' | sort -u
(cd app && npm ci --ignore-scripts && node plugins/check.mjs plugins/sources/*.vimber)
```

涉及官方来源更新时，按各自仓库的说明重建并核验 `.vimber`，用 `cmp` 对照 `app/plugins/sources/` 中同 ID 的文件。检查主题、图标、运行时依赖与[第三方声明](THIRD_PARTY_NOTICES.md)。本机临时文件、真实账号、钥匙串导出和发布密钥均留在仓库外。

## Linux 和 Windows 安装包

两种架构的构建机使用同一份干净提交和版本。在 Debian 12 的 x86_64 和 ARM64 环境中按[Linux 构建要求](guides/zh/start.md#linux-build)安装开发包，另装 `rpm`、`zip` 和 `unzip`。从仓库根目录开始，每种架构使用新的输出目录。Node、Rust 和系统库都使用构建机本身的架构。

```sh
(cd app && npm ci --ignore-scripts)
arch=$(dpkg --print-architecture)
mkdir -p ../linux
node scripts/linux-release.mjs "../linux/$arch"
(cd "../linux/$arch" && sha256sum -c SHA256SUMS.txt)
```

每个目录含 DEB、RPM、tar 压缩包、内含同一份 DEB 的 Windows WSL 2 ZIP，以及校验清单。脚本检查架构、元数据、动态库和许可文件。Linux 包不预装驱动。请在干净发行版用系统包管理器试装，并完整保留每个架构的目录。

测试前用 `dpkg-query -W vimber` 或 `rpm -q vimber` 核对安装版本，再用 `dpkg -V vimber` 或 `rpm -V vimber` 核验已安装文件。Fedora 跨版本升级时，对新版 RPM 路径执行 `dnf install`。使用 `dnf reinstall` 即使返回成功，也可能仍然保留旧版。

在隔离测试机上准备 Bash、Xvfb、xauth、xdotool、D-Bus 和 ImageMagick。安装 DEB 后用普通用户运行以下命令。图形测试会使用独立显示器、配置、tmux 套接字和模拟 CLI，保留截图和打印出的临时主目录供检查。也可用它验证安装后的 RPM 或解压得到的 `vimber` 程序。

```sh
qa=$(mktemp -d)
bash scripts/test-linux-package.sh /usr/bin/vimber "$qa/screens"
bash scripts/test-wsl-package.sh "../linux/$(dpkg --print-architecture)"
```

第二项检查会模拟 APT，全程不提权。对外标注 Windows 已验证前，还要在装有 WSLg 的 Windows 上把整个 ZIP 解压到带空格的目录，双击 `Install-Vimber.cmd`，从开始菜单启动，再接回原来的终端。也要检查 WSL 1 或架构不匹配时的提示。

## 加入 Intel Mac 或 Linux 产物

Mac 发行脚本在 Apple 芯片 Mac 上运行。要增加 Intel 精简版，安装 Rust 目标并设置 `VIMBER_WITH_INTEL=1`。要加入 Linux 和 WSL 安装包，将完整的 `amd64` 和/或 `arm64` 目录复制到可信的本地文件夹，传入它们的父目录路径。不需要某个平台时可省略对应的环境变量。

```sh
rustup target add x86_64-apple-darwin
export VIMBER_WITH_INTEL=1
export VIMBER_LINUX_DIR="$PWD/../linux"
```

在同一 Shell 执行下面的演练或正式打包命令。脚本先核对各架构的 Linux 清单，再生成统一的 `SHA256SUMS.txt`。验证全部摘要，并与可信构建机上的原文件比对。Apple 签名和公证只覆盖 Mac 应用。完整版和随附的 tmux 仅供 Apple 芯片使用。标注 Intel 真机验证前需在 Intel 设备上运行。

## 单独发布 Linux 与 Windows WSL 2 安装包

在干净的 Apple 芯片 Mac 发布检出中，使用上面的 `VIMBER_LINUX_DIR` 汇总已测试的产物。每种架构都需要完整的 DEB、RPM、tar 包和 WSL 2 ZIP。脚本同时生成插件开发包、许可文件和校验清单。

```sh
tag="v$(node -p 'require("./app/package.json").version')"
node scripts/macos-release.mjs linux release
node scripts/macos-release.mjs verify-linux release "$tag"
```

进入下方 GitHub 发布步骤，把两处 `verify` 都改为 `verify-linux`。这个模式会逐字节核对 WSL 内的 DEB 与安装脚本，拒绝任何 Mac 包。只要发行包含 Mac 应用，就必须使用下方签名、公证和 `verify` 流程。

### 私有仓库可选的 Pocket 测试包

确认 GitHub 目标仓库仍为私有。若要随 Linux 和 WSL 包附上 Android 测试版，请先按 [Pocket 指南](app/pocket/README.zh-CN.md)构建 ARM64 发布包，构建前导出 `RUSTFLAGS="--remap-path-prefix=$HOME=/builder"` 隐去本机目录，用现有的测试密钥在仓库外签名，在测试设备上从旧版覆盖安装并检查偏好设置。准备 JDK 17 和 Android SDK Build Tools，设置 `ANDROID_HOME`。在上面的 `linux` 命令前为本次发布设置以下两项。

```sh
export VIMBER_PRIVATE_RELEASE=true
export VIMBER_POCKET_TEST_APK=/path/to/signed-pocket.apk
```

`verify-linux` 也要保留 `VIMBER_PRIVATE_RELEASE=true`。Actions 从 GitHub 读取仓库可见性。校验包含 Pocket 独立版本、包名、ARM64 架构、签名证书和文件摘要。发行说明要标明 `-test.apk` 是 Android 测试包。发布完清除这两项环境变量，转为公开前移除测试包并重新生成、复核清单。请勿上传私钥或密码。

## 2. 本机演练

在仓库根目录运行，输出目录必须不存在。脚本重新构建发行二进制，复制到新目录，核对驱动，附上声明，签名后压缩并解压复核。不要用测试构建替代这一步。

```sh
tag="v$(node -p 'require("./app/package.json").version')"
node scripts/macos-release.mjs local release
node scripts/macos-release.mjs verify-local release "$tag"
```

同时生成预装版，改用以下命令。两个驱动文件使用本机下载的实际路径。示例中 `WS_PACKAGE` 与 `DIFF_PACKAGE` 分别指向已验证的两个安装包。

```sh
node scripts/macos-release.mjs local release "$WS_PACKAGE" "$DIFF_PACKAGE"
```

本地 ZIP 带 `-local`，只供本机测试。安装验收请用隔离的数据目录和 tmux socket，确认裸版没有两个驱动，预装版能用 `Space w` 和 `Space g`，并确认首次启动、卸载、更新、已保存的快捷键和旧会话。不要覆盖在用的应用。

用登录环境里找不到 tmux 的测试账号打开完整版。确认首屏能找到随附的 tmux，提示缺少 CLI，补齐后可重新检测。创建会话，退出再打开，用 `i` 接回。[首次会话测试](app/test/native/first-session.mjs)使用隔离的测试应用和本地模拟 CLI。

## 3. 对外分发前签名和公证

配置 [Apple Developer ID 与公证](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。在本机钥匙串准备好签名身份和 `notarytool` 配置。仓库的 Actions 变量只需要公开团队编号 `VIMBER_TEAM_ID`。发布私钥、Apple 凭据和插件签名密钥都不要上传给 Actions。

- `VIMBER_TEAM_ID` 为十位团队编号。
- `VIMBER_DEVELOPER_ID` 为钥匙串中以 `Developer ID Application: ` 开头、以团队编号括号结尾的完整身份名称。
- `VIMBER_NOTARY_PROFILE` 为 `xcrun notarytool store-credentials` 保存的配置名称。

```sh
tag="v$(node -p 'require("./app/package.json").version')"
node scripts/macos-release.mjs public release "$WS_PACKAGE" "$DIFF_PACKAGE"
node scripts/macos-release.mjs verify release "$tag"
```

仅发纯主程序时省去最后两个包路径。`public` 会把应用提交给 Apple 公证，随后装订并校验证明。签名、团队编号、公证、系统评估或校验值有一项失败就停止。不要改名上传本机版。请在另一台干净的 Mac 上用实际下载的 ZIP 再验一次首次打开与插件安装。

## 4. GitHub Release

如有完整版，把 `-full-arm64.zip` 下载放在发行说明最前面，列出校验值、适用硬件、插件版本和[首次使用步骤](guides/zh/start.md)。宣传在线安装前，两个插件仓库需各自发布带签名安装包的正式版，再从发行包实测无需 GitHub 凭据的 `:plugins` 下载和 `u` 更新检查。

确认已登录预期发布账号、远端仓库和标签均正确。由维护者单独建立并推送对应已验收提交的 `vX.Y.Z` 标签。创建草稿前确认本次检出的提交与该标签一致，重新检查 `release/`，只上传验证过的目录。以下步骤需要发布权限，只有决定公开该版本时才执行。

```sh
set -e
repo=newObjectccc/vimber
tag="v$(node -p 'require("./app/package.json").version')"
test "$(gh api user --jq .login)" = newObjectccc
test "$(git rev-parse HEAD)" = "$(git rev-parse "$tag^{commit}")"
node scripts/macos-release.mjs verify release "$tag"
gh release create "$tag" release/* --repo "$repo" --draft --verify-tag --generate-notes
download="$(mktemp -d)"
gh release download "$tag" --repo "$repo" --dir "$download"
node scripts/macos-release.mjs verify "$download" "$tag"
```

在草稿里说明平台、预装插件版本、升级兼容性、已知限制和 SHA-256 校验方法。核对草稿附件和下载实测后，由维护者手动发布。发布后 [只读工作流](.github/workflows/release.yml) 会从 GitHub 重新下载并验证，也可选中对应标签手动重跑。它没有发布权限。

正式版出现问题时，先暂停推荐和下载，说明受影响版本与已知风险，保留原始证据。需要修复时发布新版本和新校验值，切勿静默替换同名资产。

## 5. 单独核对手册

打标签前，核对[手册](guides/README.md)中的文件名、版本、CLI 支持情况和命令示例。安装完主程序依赖后，运行 `node scripts/docs/build.mjs --check` 和 `node scripts/docs/examples.mjs`，逐项审阅两个语言版本及 `docs/` 中的公开内容。[启用 GitHub Pages](scripts/docs/README.md#publish-only-after-release-approval)单独确认。公开地址验证通过后再加入各仓库首页。
