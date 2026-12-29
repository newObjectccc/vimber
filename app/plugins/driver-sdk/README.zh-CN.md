# Vimber Driver SDK v1

[English](README.md)

在「设置 → 语言」或运行 `:language zh-CN` 选择简体中文，默认英文。驱动初始化时从 `context.language` 取得当前偏好，返回的实例可实现 `setLanguage(value)` 即时更新。`i18n.js` 提供 `tr`、`translator` 和 `localize`，只翻译界面与提示，保留用户原文和任务标识。`plugin.json` 的 `changes` 默认英文，可选 `changesZh` 提供中文更新说明。命令行工具支持 `VIMBER_LANGUAGE=zh-CN`。

这份快照包含构建工具、签名工具和纯函数。插件仓库内的 `sdk/` 可以单独使用。升级 SDK 时整体替换快照，然后运行该仓库的测试。每个插件的发布版本由自己的 `package.json` 决定。

| 文件 | 作用 |
| --- | --- |
| `protocol.js` | 驱动封包格式、签名域、大小和版本检查 |
| `build.mjs` | 用 esbuild 把 `src/driver.js` 及样式打成一个不含外部导入的模块 |
| `keygen.mjs` | 为新发布者生成一对 Ed25519 密钥，私钥只写入指定的仓库外新文件 |
| `release.mjs` | 重建当前源码，核对 `publisher.json` 并使用指定私钥签名 |
| `verify.mjs` | 核验包的签名、标识、服务和接口版本，全程不运行模块 |
| `session.js`、`deadlines.js`、`text.js`、`ui.js` | 会话、日期、文本转义和界面辅助函数 |

## 插件仓库内使用

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run release -- "$VIMBER_SIGNING_KEY_FILE"
npm run verify -- dist/example-1.0.0.vimber
```

先将 `VIMBER_SIGNING_KEY_FILE` 指向维护者已有的 PKCS#8 私钥文件。前 3 条命令不需要私钥。最后一行的文件名换成实际产物。构建只读取本仓库。JS 使用 ESM，CSS 随包分离，入口默认导出 `{ kind, panel, create(context) }`。`create` 返回实现 `open` 和 `close` 的对象，可以提供 `dispose`。初始化时使用 `context.listen` 注册跨页面监听器，在停用或替换版本时随实例释放。

## 版本和信任

`plugin.json` 的 `api` 和 `serviceVersion` 都是整数 1。`entry.version` 固定原有的配置协议版本 `0.1`。发行版本是三段非负整数，例如 `1.2.0`。`.vimber` 是至多 512 KiB 的 UTF-8 JSON。`format` 为 `vimber-driver/1`，`payload` 为包含元数据、版本、JS 和 CSS 的原始字符串，`signature` 为标准 Base64。签名覆盖 UTF-8 编码的 `Vimber driver v1\n` 与原始字符串拼接后的字节。

签名驱动可以访问整个宿主窗口。维护者应先审核代码和依赖。公钥和插件 ID、宿主服务绑定。自己 fork 时用 `node sdk/keygen.mjs "$HOME/私有目录/新密钥.pem"` 创建新密钥，将输出的公钥写入 fork 的 `publisher.json`，同时在自己的 Vimber 构建中更新 `app/plugins/official-keys.json`。已发行的宿主不会接受陌生公钥。日常版本升级应沿用原密钥。

实现使用 [Node.js crypto](https://nodejs.org/api/crypto.html) 的 Ed25519 签名与验签接口。签名流程在本机完成，持续集成只打包未签名构建。
