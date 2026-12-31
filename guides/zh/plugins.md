# 开发一个插件

做一个独立面板，或把团队工单接进 Work Station，都可以在自己的目录里开发和发包。用户按需安装，主程序无需跟着修改。

<a id="choose"></a>

## 先选扩展方式

只想使用现成的插件？先看[安装和更新插件](updates.md)。这里介绍如何自己开发，安装签名包无需准备开发环境。

| 我想做什么 | 从这里开始 | 交付文件 |
| --- | --- | --- |
| 添加自己的操作、界面和数据 | [面板 API v2](#panel) | `.vimber` |
| 把工单送进 Work Station | [来源 API v1](#source) | `.vimber` |
| 复用简报或任务列表 | [视图 API v1](#view) | JSON |
| 新增 Git 写入、工作流派发或带认证的网络服务 | [先讨论宿主接口](#drivers) | 需宿主评审 |

前两种使用 Node.js 22，在解压后的 **Plugin Kit** 根目录或主仓的 `app/` 执行。两处都含 `plugins/` 目录。请用未占用的项目名与输出文件名，工具会拒绝覆盖。

<a id="panel"></a>

## 做一个零权限计数器

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

1. 在 Vimber 输入 `:plugins`，点「安装插件」，选择 `my-counter.vimber`。检查命令、版本 1.0.0 和空权限列表。
2. 在画布输入 `:my-counter`。按三次 `a`，数字应变成 3。按 `R` 刷新，计数仍保留。
3. 按 `Esc` 离开后重新打开，计数回到 0。这个示例只在当前面板的内存中保存数字。

![本地安装生成的面板，再将计数从零增加到三。](../../docs/media/counter.gif)

<a id="language"></a>

## 给插件添加中英文界面

在 Vimber 的英文界面打开 `:my-counter`，确认按钮是 **Add one**。按 `Esc` 退出，执行 `:language zh-CN` 再打开，同一操作会显示「加一」。用 `:language en` 切回英文。

- 默认用英文，在清单的 `locales["zh-CN"]` 里同时提供 `title` 和 `description`，供插件列表显示。
- 在 `render` 里读取 `ctx.language`，翻译界面文字，保留 ID、命令和用户内容。旧宿主没有传语言时回退到英文。
- 用 `VIMBER_LANGUAGE=zh-CN node plugins/check.mjs my-counter.vimber` 可以查看中文诊断。这只影响本次工具运行。

<a id="render"></a>

## 修改面板并更新

生成的 `plugin.json` 描述面板。保留原 `id`，把 `version` 改成 `1.0.1`，再用下面的示例替换 `my-counter/main.js`。每次打开或触发动作时，宿主都会调用 `render`，按返回的组件绘制界面。按钮和对应的按键会触发同一个动作。

```js
let reviews = 0

function render({ event, language }) {
  const zh = language === 'zh-CN'
  if (event.type === 'action' && event.id === 'review') reviews++
  return [
    { type: 'heading', text: zh ? '审阅队列' : 'Review queue' },
    { type: 'metric', label: zh ? '已审阅' : 'Reviewed', value: reviews, tone: 'accent' },
    { type: 'button', label: zh ? '标记为已审阅' : 'Mark reviewed', action: 'review', key: 'a' }
  ]
}
```

```sh
node plugins/pack.mjs my-counter my-counter-1.0.1.vimber
node plugins/check.mjs my-counter-1.0.1.vimber
```

在原计数器上点「更新…」，选新文件并重新核对授权。打开 `:my-counter`，按 `a` 应看到「已审阅」变成 1。保留旧包供回退。

![更新到 1.0.1 后，同一面板上的新按钮记录了 1 次审阅。](../../docs/media/updated.webp)

<a id="contract"></a>

## 从计数器改成自己的面板

在新的空目录里按计数器示例生成一份项目。先改 `plugin.json` 里的 `view.title`，再改 `main.js` 返回的组件。开发时保留一份旧版安装包，确认更新前后用户已有的命令和快捷键都还可用。

| 要改的部分 | 约定 |
| --- | --- |
| 身份和入口 | `id` 与 `command` 以小写字母开头，最长 40 个字符，只用小写字母、数字和连字符。命令名不写冒号。公开后保持 `id` 稳定 |
| 面板位置 | `api` 为 2，`view.slot` 为 `sidebar.top`，`view.kind` 为 `panel`。标题不超过 36 个 UTF-16 单元 |
| 操作 | `button.action` 对应 `event.id`。每个按钮可绑定一个不重复的小写字母或数字，`q` 保留给退出。快捷键冲突时用户设置优先 |
| 布局 | 用 `stack` 垂直排列，`row` 横排，`grid` 自动分列，`panel` 分组，子项写进 `children` |
| 输入和结果 | `field` 需要唯一的 `name` 和可读的 `label`。用 `text`、`badge` 或 `metric` 展示结果。初次打开和刷新都应能绘出完整界面 |

想给团队做一个会话列表时，先在 `permissions` 里声明 `sessions.read`。需要自动刷新才在 `events` 中订阅 `sessions.changed`。用 `ctx.permissions` 判断实际授权，未获授权时说明原因，已授权但没有会话时展示空状态。要让用户点击进入只读会话，还要声明 `sessions.open`。授权并不会交出终端正文。

遇到安装错误，先检查 `plugin.json` 的版本和命令是否冲突，再在同一开发包里重跑 `plugins/check.mjs`。脚本报错时，缩减到一个标题组件，逐一恢复动作和权限。更完整的例子见[会话时间线](https://github.com/newObjectccc/vimber/tree/main/app/plugins/examples/session-timeline)。

<a id="source"></a>

## 把本地任务文件接进工作台

先回到开发包根目录或 `app/`。来源接口需要 Vimber 0.2.1 和 Work Station 1.4.0 或兼容后续版本。以下步骤以 Vimber 0.2.8 和 Work Station 1.6.0 为例。可在 `sync` 中读取 `ctx.language` 切换诊断用语。导入的标题、账号 ID、任务编号和链接保留原值。

```sh
node plugins/source-sdk/init.mjs my-company
cd vimber-source-my-company
npm test
npm run build
node ../plugins/check.mjs dist/*.vimber
```

1. 在画布依次按 `Space w`、`s`、`a`，选择「从文件安装」和 `dist/` 里的包。核对读取范围后确认。
2. 选中新来源，按 `m` 展开管理，按 `f` 打开数据目录。把 `sample.json` 复制到这里并命名为 `source-my-company.json`。如果提前连接，会先看到缺少文件的提示。
3. 按 `Enter` 连接，应有一条 `#42`「检查发布说明」。只改副本里的标题，按 `r` 刷新，原条目应更新。
4. 在 `src/source.js` 修改映射。保持账号 `account` 稳定且每项 `external` 唯一。生成器函数 `sync` 每次交付完整快照，快照中不再出现的条目会离开活动列表。

在 `plugin.json` 声明名称、输入和能力，在 `package.json` 调整发行版本，从 `sdk/source.d.ts` 查字段。生成的项目可以独立维护。如果希望不复制文件就看到两条工单，去看[另一个离线示例](workflows.md#ticket)。

<a id="mapping"></a>

## 把任务映射成工单

用下面的内容替换示例的 `src/source.js`，在生成的目录里再运行 `npm test` 和 `npm run build`。示例的 `sample.json` 应映射出 `demo` 账号下的 `#42`。`task.id` 在本例中是字符串。接入自己的格式时，先改测试里的输入和断言，确保改标题不会创建第二张工单。

```js
function* sync({ snapshot, language }) {
  const zh = language === 'zh-CN'
  if (!snapshot || !Array.isArray(snapshot.tasks)) throw zh ? '缺少任务列表' : 'Missing tasks'
  if (!snapshot.account) throw zh ? '缺少账号' : 'Missing account'
  const items = snapshot.tasks.map(task => ({
    external: task.id,
    code: '#' + task.id,
    title: task.title,
    body: task.description || ''
  }))
  yield { account: snapshot.account, items }
}
```

数据量大时可以多次 `yield`。第一批必须带账号，所有批次合起来代表本次完整结果。读取中途失败就报错，避免把截断的数据当成完整清单。若只有部分字段变化，也要交付全部工单。需要分组、评论或附件时，分别声明 `projects`、`comments` 或 `attachments` 能力，并参照 `sdk/source.d.ts` 的 `WorkItem` 类型。

已安装过示例时，发布更新前还要递增 `package.json` 的版本，重新构建并校验新文件。调试请用虚构数据，保留 SDK 自带的许可证和声明。

<a id="view"></a>

## 用 JSON 组合视图

想复用现成的数据结构，可以新建 UTF-8 文件 `triage.json`。以下视图读取一个指定名称的本地任务源，不包含脚本，也不占用新快捷键。

```json
{
  "api": 1,
  "id": "triage",
  "version": "1.0",
  "command": "triage",
  "view": { "slot": "sidebar.top", "kind": "taskList", "title": "Team Triage" },
  "keys": {},
  "opts": { "sources": ["file.triage"] }
}
```

把清单复制到 `~/.vim-canvas/plugins/triage.json`，把主仓的 `app/plugins/examples/triage.feed.json` 复制到 `~/.vim-canvas/feeds/triage.json`。复制前检查是否已有同名文件。在 `:plugins` 点「重新加载」，输入 `:triage` 查看。数据文件留在插件目录之外。也可以用 `work-station@0.1` 这样的精确引用继承现有模板。

![Team Triage 从样例文件中读取了两条虚构任务。](../../docs/media/triage.webp)

<a id="permissions"></a>

## 缩小权限范围

- 面板在独立的 QuickJS Worker 里运行。可按需申请项目名、会话元数据或用户选择的文件。会话标题本身也可能含隐私。插件无法直接读取终端正文、操作 DOM 或运行 Shell。
- `storage` 每个插件最多存 64 KiB 偏好，请勿存凭据。`network.read` 使用预先声明的 HTTPS 地址，经用户确认后发送不附带凭据的 GET。
- 自建来源只读取包内数据或同名快照。用单独授权的导出程序更新本地 JSON。安装包和测试中不要放入令牌或真实工单。
- 检查器验证语法和声明。还应实测打开界面、拒绝授权、更新、卸载与命令冲突。停用会移除入口，卸载面板会删除它保存的偏好。

<a id="drivers"></a>

## 独立发布

请提供带版本号的文件、兼容版本、校验值、许可证、权限清单和回退方法。社区面板和本地来源可以自行分发。进入展示目录不代表获得官方签名。

Codediff 等官方驱动拥有主窗口权限。新增原生操作、受信发布者或带认证的数据输入时，请先讨论宿主设计。参阅[插件贡献](contribute.md#plugin)、[面板契约](https://github.com/newObjectccc/vimber/blob/main/app/plugins/PANELS.zh-CN.md)、[来源类型](https://github.com/newObjectccc/vimber/blob/main/app/plugins/source-sdk/source.d.ts)与[驱动边界](https://github.com/newObjectccc/vimber/blob/main/app/plugins/DRIVERS.zh-CN.md)。
