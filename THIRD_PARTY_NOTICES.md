# 第三方组件

Vimber 自有代码见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。依赖和素材沿用各自的许可。版本以发布标签下的锁文件为准。

| 范围 | 来源与声明 |
| --- | --- |
| 主题和配色 | [theme-licenses.txt](app/public/theme-licenses.txt) |
| 插件脚本运行时 | [QuickJS 及其绑定](app/public/plugin-runtime-licenses.txt) |
| 桌面 JavaScript 与 Rust | [npm 锁文件](app/package-lock.json) · [Cargo 锁文件](app/src-tauri/Cargo.lock) · [清单生成器](scripts/notices.mjs) |
| 完整版终端 | [构建脚本与上游源码](scripts/macos-tmux.mjs)固定 tmux、libevent、utf8proc、jemalloc 的版本与 SHA-256。对应许可原文随应用放在 `Contents/Resources/Licenses/`。 |
| 可选的官方驱动 | Work Station 签名负载中的 `notices` 提供浏览器依赖声明。Codediff 的 esbuild 仅用于构建。各驱动的发布目录含自己的 LICENSE 和 NOTICE。 |
| 移动端与中继 | Pocket 复用桌面的 npm 锁文件，原生版本见 [Pocket Cargo.lock](app/pocket/src-tauri/Cargo.lock)。独立的 [Relay](relay/package-lock.json) 使用 [ws](https://github.com/websockets/ws) 和 [MIT 许可](scripts/licenses/ws.txt)。移动端和中继均不在 macOS 应用压缩包内。 |

## 桌面应用

在目标 Mac 上安装锁定的依赖后，从仓库根目录运行 `node scripts/notices.mjs /tmp/vimber-notices.txt`，输出路径须不存在。发行脚本在签名前将生成的 `dependencies.txt` 和上述声明放入 `Vimber.app/Contents/Resources/Licenses/`。清单按目标列出版本、许可证、原始包链接及随包文本，包含可能未被打包器选中的依赖。若新增依赖缺少许可文本，构建将停止，需补查上游。

部分 crate 的发布包未附根目录的许可。以下文件随本仓库保存，供离线生成声明。

- [alloc-stdlib](scripts/licenses/alloc-stdlib.txt) 来自[上游对应提交](https://github.com/dropbox/rust-alloc-no-stdlib/blob/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE)。
- [objc2 许可说明](scripts/licenses/objc2.md) 来自[上游工作区](https://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md)。使用其 [MIT 许可选项](scripts/licenses/objc2-MIT.txt)。
- [Mozilla Public License 2.0](scripts/licenses/MPL-2.0.txt) 对应包含 `selectors` 在内的 MPL 组件。可按清单里的 crates.io 地址下载发布版所用的原始源码。若将来修改这些组件，请在发布前同步更新源码获取方式。

新增主题、图标、字体、运行时依赖、随附插件或新的平台构建时，请一并复核来源、再分发条件和实际打包内容。
