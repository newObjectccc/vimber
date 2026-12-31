# 官方插件与发行包

[English](DRIVERS.md) · [图解安装、升级与回退](../../guides/zh/updates.md)

在 Vimber 的 **Settings → Language** 选择「简体中文」，或输入 `:language zh-CN`。Work Station 从 1.5.0 起、Codediff 从 1.1.0 起跟随主程序切换。手动安装或锁定的旧版会优先加载，请在 `:plugins` 中核对版本。命令行工具设置 `VIMBER_LANGUAGE=zh-CN` 显示中文提示。

用户可以单独安装和更新 Work Station、Codediff。主程序构建时无需这两个仓库、签名密钥或预先生成的包。官方插件在主窗口里运行，具备和 Vimber 相同的访问权限。写普通插件请从 [API v2 独立面板](PANELS.zh-CN.md) 开始。

## 用户安装

1. 完整版已经随附两个插件。在画布输入 `:plugins` 或按 `Space P`。精简版可选「从 GitHub 获取」预览公开正式版，或选「安装插件…」打开签名的 `.vimber` 文件。
2. 核对名称、签名提示、版本和访问范围。确认后，侧栏、命令、快捷键和 macOS 菜单同步生效。
3. 按 `u` 检查后选「查看更新」，或在同一张卡片上选「从文件更新…」。选到其他插件、签名不匹配、版本不兼容或快捷键冲突时，当前版本保持不变。选择更低版本时会明确显示「回退」。
4. 停用或卸载保留项目、文档、已有会话、来源授权和个人配置。若要断开来源，请先在相应界面断开。卸载不会停止运行中的会话。随应用附带的插件卸载后，重启仍保持卸载，可在管理页恢复。

| 仓库 | 包标识 | 服务 | 默认入口 |
| --- | --- | --- | --- |
| `vimber-workstation` | `work-station` | `workflow` v1 | `:work` · `Space w` |
| `vimber-codediff` | `codediff` | `repository` v1 | `:diff` · `Space g` |

## Work Station 提供的数据来源接口

从 1.4.0 起，签名版 Work Station 声明 `extensionPoints["workstation.source"] = 1`。Vimber 0.2.1 支持按需安装[独立来源包](SOURCES.zh-CN.md)。来源只提交任务数据，复用工作台提供的界面和交互。宿主内置的 `plugins/sources/source-linear.vimber` 是独立 Linear 仓库的签名发布产物。

从 Work Station 1.4.1 起，可以通过可选的 `sources.installOfficial(id, stillSelected)` 请求安装主程序内的 Outlook 或飞书签名包。宿主在异步加载后检查 `stillSelected()`，用户已离开时不再弹窗。确认安装成功并关闭对话框后才返回 `true`，随后由 `sources.sync` 单独请求连接授权。旧版宿主和自定义来源沿用 `sources.manage("install", id)` 文件导入，传入的标识必须与所选包一致。

## 三种版本各自负责什么

- **发行版本** 取自各自仓库的 `package.json`。示例 `1.0.0`，按三段整数比较。
- **接口版本** 由 `api` 和 `serviceVersion` 协商。当前都支持整数 `1`。更换不兼容的服务接口需要先升级宿主，再发布依赖新接口的插件。
- **配置版本** 由 `entry.version` 表达。保留 `work-station@0.1` 和 `codediff@0.1` 兼容原有的 `extends`。卸载期间个人覆盖休眠，重装后继续生效。工作台的旧版简报派生视图仍能独立运行。

## 插件维护者

每个仓库包含 `plugin.json`、`package.json`、锁文件、源码、测试、`publisher.json` 和 [SDK 快照](driver-sdk/README.zh-CN.md)。改动只涉及当前能力内的界面、键盘、工作流或交互时，在对应仓库测试并签发即可。普通面板沿用可独立导出的 `npm run plugin:kit`。新增原生服务或新的可信发布者需要主程序变更与审核。

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run release -- "$VIMBER_SIGNING_KEY_FILE"
name="$(node -p 'require("./plugin.json").id + "-" + require("./package.json").version')"
npm run verify -- "dist/$name.vimber"
```

签发时需要维护者在本机将环境变量指向匹配 `publisher.json` 的私钥文件。发布只使用经过验证的 `.vimber`。没有密钥时可构建、审查并测试未签名包。不要把私钥、令牌、应用数据或用户截图放进仓库。请自行备份每把发布私钥。遗失密钥、换钥或撤销发布者时，必须更新宿主信任清单并发布新版宿主。

宿主仓库中的 `npm run plugin:check -- <包路径>` 和离线开发包内的 `node plugins/check.mjs <包路径>` 都可单独验证官方签名、接口版本与入口冲突，不会执行插件。可在同一条命令中追加本地 JSON 和 API v2 面板包。

## Vimber 发行维护者

默认从本仓库构建纯主程序。在仓库根目录执行以下命令可同时生成纯主程序和带两个驱动的预装版。变量指向各仓库已验证的签名安装包，输出目录须不存在。

```sh
(cd app && npm ci --ignore-scripts)
node scripts/macos-release.mjs local release "$WS_PACKAGE" "$DIFF_PACKAGE"
```

脚本先核对插件身份、版本与签名，随后调用 `plugins/seed.mjs` 写入临时副本，不会改动已安装的应用。本地测试包只用于本机。正式分发的签名、公证、附件和下载检验详见[发行指南](../../RELEASING.zh-CN.md)。

## 代码与数据边界

1. [原生存储](../src-tauri/src/driver_store.rs) 从应用资源的 `Plugins/` 或开发二进制旁的同名目录读取可选文件。每个 ID 单独绑定 [公钥与服务](official-keys.json)。原生层通过 [ed25519-dalek](https://docs.rs/ed25519-dalek/) 验证签名，拒绝无效版本和过大文件。
2. 应用数据目录里的 `drivers.sqlite3` 保存用户安装包或卸载标记。每次安装、卸载、恢复都在 SQLite 事务中比较并轮换修订号，过期的确认框不能覆盖新选择。用户安装版本优先于随附版本。损坏的覆盖包会提示修复，不会静默运行其他版本。
3. [注册表](../src/plugins/official/catalog.js) 在消费端使用 [TweetNaCl](https://github.com/dchest/tweetnacl-js) 再验一次签名，合并本地 JSON 和隔离面板，解决名称、按键和个人配置。手工编辑 JSON 或设置 `builtin` 字段无法注册官方身份。没有有效签名时不会导入代码。
4. [运行时](../src/plugins/official/runtime.js) 只为激活的驱动挂载界面与 CSS。卸载、更新、停用会释放旧监听器和样式。安装时验证启用版本的模块导出和实例工厂。已停用版本等到启用时加载。
5. [接口适配器](../src/plugins/official/context.js) 提供面板生命周期、对话框、提示和当前会话。`workflow` 调用文档、来源和双会话服务。`repository` 使用卡片 ID 和类型化操作，写入仍经本机仓库状态、预览和确认校验。原生服务仅接受已挂载的版本。替换或卸载会撤销访问，另一个窗口的过期请求同样被拒绝。适配器用于控制版本耦合。签名驱动有 DOM 访问权，必须按同等于宿主代码的标准审查。
6. [画布](../src/plugins/paired-sessions.js) 继续维护已有双会话的卡片、身份和关联。API v2 面板继续在隔离的 QuickJS 中运行，无法通过请求服务或声明标识获得官方驱动权限。

### Linear 项目与直接委派

`item.linearProject` 保存 Linear 项目的 `id` 和 `name`。空的两个字段表示未归属，缺少整个对象表示旧缓存尚未同步。`item.project` 仍为团队代号，供已有的本地目录映射使用。分组、筛选与搜索在本机完成。

检测到 `workflowDelegate === 1` 后，Work Station 可调用 `workflow('delegateLinear', {plan: {id, item: {id, version}, workspace, executor}})`。每次新的委派生成一个 UUID，响应丢失时复用同一编号。宿主校验来源、版本、目录和 CLI，预留记录后仅启动一个跟进会话。首条提示引用 `~/.vim-canvas/linear-delegations/<UUID>/issue.json`。快照里的正文和评论均按外部资料处理。无需提交两份文档，也不会创建验收会话或挂接交接循环。

返回的记录包含 `work`、`manual` 和 `error`。历史从 `snapshot.delegations` 获取，与双会话的 `snapshot.launches` 独立。对需要手动提交提示的 CLI 或送达不明的会话，用 `workflow('delegationPrompt', {id})` 取回本次提示供用户复制。原生回归入口为 `test/agents/linear_delegate.py`，在独立目录和模拟服务里验证工作台到终端的交付。

### 按需读取 Linear 评论

Work Station 检测到 `workflowComments === 1` 后可调用 `workflow('linearComments', {id, version})`。两个参数均来自当前本地 Issue。宿主校验驱动、账号和任务版本，再使用该来源已有的只读授权分页读取正文与回复。返回的每条记录包含 `id`、`parentId`、`author`、`createdAt`、`body`、`quotedText`、`resolved` 和 `url`。正文是未受信任的 Markdown，显示时禁用原生 HTML，仅允许从 Linear 上传域加载图片。

评论读取不会更新已读状态或将全文写入本地任务快照。缺少此能力时只能显示列表摘要。分页缺失、账号变化或讨论超出读取上限时返回错误，界面应提示重试或打开原文。

## 原生回归

以 `cargo build --locked --features e2e,tauri/custom-protocol --bin vim-canvas` 构建测试程序前，先在 `app/` 运行 `npm run build`，然后进入 `src-tauri/`。测试程序只用于隔离环境。把同一个可执行文件分别复制到空目录、已按上文装入 `Plugins/` 的目录。

从 `app/` 运行 `node test/native/official-plugins.mjs /tmp/vimber-driver-tests`，设置 `VC_TEST_BINARY`、`VIMBER_RELEASES` 和 `VIMBER_UPDATES`。后两者为签名包目录，都使用 `work-station.vimber` 与 `codediff.vimber` 两个文件名。测试用升级包在临时源码中把版本改为 `1.0.1`，在两个页头的 `h1` 结束前加入 ` · 1.0.1`，并在 `.ls-top` 与 `.cd-top` 分别设置 CSS 属性 `--release-marker:101`，用于排除只更新版本文本的假阳性。测试会隔离数据目录和 tmux，替代文件选择结果，实际验证 WKWebView、AppKit 菜单、签名校验、重启与卸载。纯主程序的常规构建及单元测试无需上述密钥和文件。

## 检查、锁定与回退

在插件管理中按 `u` 检查更新，按 `j` / `k`、方向键或 Tab 选择操作，Enter 打开，⌘Enter 确认弹窗。启动及每六小时仅检查已安装且允许自动检查的官方插件。侧栏显示可用更新数。每个插件都可以单独锁定版本。锁定随附版会保存一份已验证的副本，升级 Vimber 不会改变已锁定版本。回退到上一个已安装版本时也会锁定，可以随时解除。

- 默认检查随附版和应用数据目录里的 `plugin-updates/`。点「本机更新目录」即可打开。把签名文件保存为 `work-station.vimber` 或 `work-station-1.2.0.vimber` 等匹配插件标识和真实版本的文件名。
- 在「更新源」选「使用官方 GitHub」或填写公开仓库的 `owner/repo`，保存时会检查最新正式版。选「仅本机」并保存可停止联网检查。标签格式为 `v1.2.0`，在 Release 中上传上述同名签名附件。Vimber 不使用个人 Git 凭据，不下载源码或执行仓库脚本。尚未发布时可留空。
- 版本说明来自签名负载的可选 `changes` 字段。仅检查不会导入新代码。确认后，宿主核对签名、服务、版本、入口和快捷键，再试加载并替换。离线或验证失败时保留现状。
- 有正在运行的工作流时，可确认「空闲后更新」。本机只保存这次确认的包，重启后仍可取消。流程结束并离开正在使用的插件页后再次校验、安装。改变来源或卸载会清除待更新包。API v2 独立面板仍从文件安装并逐项授权。

### MCP 能力

已签名 Work Station 驱动可声明 `mcp: "workstation/1"`，返回 `mcp: {api:1, enabled, scopes, accepts, call}`。宿主维护工具名、参数校验、客户端授权和审计，驱动维护账号、团队、Issue 版本与流程的绑定。跨异步边界需重新校验 scope。客户端如何授权及增量读取见 [MCP](../MCP.zh-CN.md)。

### AI 值班与插件生命周期

Vimber 0.2.0 的官方 workflow 驱动可检测 `h.workflowDuty === 1`。Work Station 1.3.0 在此条件下提供值班页。驱动 API 与入口版本保持不变，旧宿主没有值班入口。宿主拥有会话、终端和权限，插件只保存绑定、增量游标、建议与处理进度。

- `h.duty.agents()` 和 `sessions(path)` 返回可选的内置 CLI 及普通会话。`bind(path,id,agent,title)` 使用现有卡片或新建待启动卡片，不切换当前工作区。绑定需要和本地布局一起保存。
- `card(binding)` 重新校验项目和会话身份。`wait(binding)` 返回当前阻塞原因。`send(binding,text,check,ref)` 要求先保存投递编号，再经 `review_delivery` 和 `deliver_watch` 二次核对会话和 Linear 项目资料。该操作不代答终端授权。无法确认是否送达时保留投递标记，禁止静默重试。
- `h.workflow('dutyDraft',{item:{id,version},account,team})` 只做文档起草。驱动检查显式授权、新分配与建议动作。宿主检查来源、版本、团队、关联流程、优先级、标题、截止日及敏感词，在 SQLite 中为尝试占用配额，再在隔离目录调用只读 Codex。提交模型的是任务资料，不接受建议文本作为命令。只返回 Markdown 草稿，不发布。
- 轮询跳过 `h.dutySuspended()` 时段。驱动的 `updateBusy()` 阻止更新打断提交和编辑，`pauseBackground()` 用于停用、卸载或回退到不支持值班的版本。外部 MCP 客户端仅能按显式允许的工具读取或提建议，无法使用上述宿主适配器。

回归入口见 [README](../README.zh-CN.md)。运行原生测试时使用独立的测试目录、回环模型和签名包，禁止将生产配置、密钥或真实 Issue 带进测试。
