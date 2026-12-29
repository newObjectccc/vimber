# 写一个可独立安装的 Vimber 插件

[English](PANELS.md)

**Plugin API v2 · 面板**。只需编写 `plugin.json` 和 `main.js`，交付一个 `.vimber` 文件。作者可以在自己的仓库开发，用户可单独安装和更新。添加普通面板无需修改或重新编译 Vimber。

适合做会话看板、项目概览、个人清单、会话跳转、文本处理、固定公开数据源查询。若只想按现有来源生成每日简报或任务视图，继续使用 API v1 JSON。Work Station 的双 Agent 协作和 Codediff 的 Git 写入使用独立签名的官方驱动。普通面板不能声明这些权限。

## 语言设置

Vimber 0.2.2 起默认英文。进入 **Settings → Language** 选择「简体中文」，也可执行 `:language zh-CN` 或 `:language en`。命令行工具使用 `VIMBER_LANGUAGE=zh-CN` 显示中文提示。

清单里的 `view.title` 和 `description` 使用英文。可选的 `locales` 只能提供 `"zh-CN"`，其下同时提供 `title` 和 `description`，长度限制与英文相同。旧版宿主可能拒绝新字段。脚本根据 `ctx.language === 'zh-CN'` 选择界面用语，其余值回退英文。切换语言时保留用户内容、动作标识和命令。参见[双语计数器示例](PANELS.md#remember-a-preference)。

## 先跑一个零权限插件

打开开发包的根目录或主仓库的 `app/`。打包工具只依赖 Node.js，已在 Node.js 22 验证。选用一个不存在的目录和输出文件名。

```sh
node plugins/pack.mjs --init my-counter
node plugins/pack.mjs my-counter
node plugins/check.mjs my-counter.vimber
```

1. 在 Vimber 按 `Space P` 或输入 `:plugins`，点「安装插件…」选中 `my-counter.vimber`。核对名称、版本和命令，点「安装插件」。
2. 输入 `:my-counter`，按 `a` 或点「加一」。计数应增加，`R` 刷新保留计数。按 `Esc` 离开再打开，计数从零开始。
3. 只改 `my-counter/main.js` 的界面文字，把 `plugin.json` 的 `version` 改为 `1.0.1`。运行 `node plugins/pack.mjs my-counter my-counter-1.0.1.vimber`，从原插件的「更新…」选择新文件。再次打开即可看到新文字。

工具不会覆盖已有目录或输出文件。也可在独立项目中用绝对路径运行开发包里的脚本。发布时只需分发生成的 `.vimber`，可附源代码和变更记录。请保留上一版安装包以便回退。

## 一个会读写偏好的版本

用下面两个文件替换示例，再用新文件名打包。安装时只勾选「保存偏好」，关掉应用再打开仍应保留计数。撤销权限后按本次打开的临时计数运行。

**`plugin.json`**

```json
{
  "api": 2,
  "id": "my-counter",
  "version": "1.1.0",
  "description": "记录核对过的事项数量。保存偏好后可跨次保留。",
  "view": { "slot": "sidebar.top", "kind": "panel", "title": "核对计数", "icon": "chart" },
  "command": "my-counter",
  "keys": {},
  "permissions": ["storage"]
}
```

**`main.js`**

```js
let total = 0;

function render({ event, storage }) {
  if (event.type === 'open') total = Number(storage?.count) || 0;
  if (event.type === 'action' && event.id === 'add') {
    total++;
    if (storage) storage.count = total;
  }
  return [
    { type:'metric', label:'已核对', value:total, tone:'accent' },
    { type:'button', label:'加一', action:'add', key:'a', primary:true },
    { type:'caption', text:storage ? '保存在本机' : '本次打开有效' },
  ];
}
```

更完整的[会话时间线清单](examples/session-timeline/plugin.json)和[脚本](examples/session-timeline/main.js)演示了权限不足时的引导、实时更新、筛选、翻页、收藏和打开只读会话。在「插件管理」点「查看并安装」即可试用同一份源码。也可运行 `node plugins/pack.mjs plugins/examples/session-timeline`。

## 清单与入口

清单格式见 [panel.schema.json](panel.schema.json)。它引用同目录的 [manifest.schema.json](manifest.schema.json)。不要在清单或代码中存放密钥。

| 字段 | 约束 |
| --- | --- |
| `api`、`view` | API 固定为 `2`，位置为 `sidebar.top`，类型为 `panel`。标题为单行文字，最多 36 个 UTF-16 单元。图标从 `inbox layers bookmark sunrise diff clock spark chart plugin` 选择 |
| `id`、`command` | 小写字母开头，可用小写字母、数字和连字符，最长 40 个字符。命令不含冒号。`id` 是安装、更新和存储的身份，发布后保持不变 |
| `version`、`description` | 版本为 `主.次` 或 `主.次.修订`，如 `1.2.0`。描述为最多 200 个 UTF-16 单元的单行文字 |
| `keys` | 使用 `{}` 可避免占键。可声明 `{"open":"<Space>v"}`，后缀为一个未占用的小写字母。用户改了 `mapleader` 时跟随用户的前缀 |
| `permissions` | 必填数组，可留空。只列出需要的权限 |
| `events` | 可选数组，订阅下表的变更事件，需声明对应权限 |
| `endpoints` | 仅在申请 `network.read` 时填写 1 至 4 个固定 HTTPS 地址，不含登录信息或片段 |

`.vimber` 是包含 `manifest` 对象和 `code` 字符串的 UTF-8 JSON，最大 256 KiB。Vimber 最多同时安装 32 个独立插件。安装前检查标识、命令、默认快捷键和个人改键的冲突。与已停用入口冲突时也可能被拒绝。可在 `keymaps.conf` 写 `map plugin.my-counter <Leader>i` 绑定个人键位，或用 `map plugin.my-counter none` 取消绑定。

## 运行时契约

`main.js` 是严格模式脚本，需定义同步的 `render(ctx)`，返回组件数组。数据通过 JSON 传入。顶层变量保留到离开面板、重新加载或修改授权。输入是一次快照，修改 `ctx.sessions` 等不会改变宿主。唯一可回写的字段为授权后的 `ctx.storage`。

每个面板单独使用 Worker 内的 [QuickJS WASM](https://github.com/justjake/quickjs-emscripten)。不能导入模块、操作 DOM、调用 Tauri、访问浏览器存储、设置定时器、直接联网或运行 Shell。只提供下列数据与宿主控件。脚本不会在应用启动时批量执行。安装时只编译检查语法，打开面板才会执行代码。

| 授权 | 传给 `render` 的字段或允许的动作 | 可选变更事件 |
| --- | --- | --- |
| `projects.read` | `ctx.projects` 最多 500 项，每项 `{name,current}`，不含路径 | `project.changed` |
| `agents.read` | `ctx.agents` 最多 128 项，每项 `{id,name,available}`，不含启动命令 | `agents.changed` |
| `sessions.read` | `ctx.sessions` 为当前项目中前 500 张会话卡，每项 `{id,title,agent,status,updatedAt}`。`id` 是卡片标识，`updatedAt` 为活动或启动时间，未知时为 0。不提供终端内容、对话正文和 CLI 会话 ID | `sessions.changed`、`session.finished` |
| `canvas.read` | `ctx.canvas` 为这些会话卡的 `{id,x,y}` 数组 | `canvas.changed` |
| `sessions.open` | 用户点击宿主管理的「查看」按钮后跳转到只读会话 | — |
| `terminal.open` | 用户点击并再次确认具体会话后才进入交互。插件不能读写终端 | — |
| `storage` | `ctx.storage` 为本插件的 JSON 对象，初始为 `{}`。最多 64 KiB，非加密凭据库 | — |
| `files.pick` | 用户自己在系统弹窗选择一个不超过 64 KiB 的 UTF-8 普通文本文件，只返回文件名和内容 | — |
| `network.read` | 每次都要点击并确认完整 URL 才会请求。固定 GET，不带凭据、不跟随跳转、禁止自定义头和请求体。要求数据源允许跨域，超时 10 秒，最多 64 KiB UTF-8 文本 | — |

`canvas.read`、`sessions.open`、`terminal.open` 还需 `sessions.read`。`ctx.permissions` 仅列出实际获准的权限。未授权的数据字段缺席，相关宿主控件自动隐藏。使用条件判断和空状态提示保证用户可以继续操作。

### 处理事件

每次调用只处理一个 `ctx.event`。

| `event.type` | 触发方式及附加字段 |
| --- | --- |
| `open` / `refresh` | 新实例首次打开 / 用户按 `R` 刷新现有实例 |
| `action` | 点按钮、使用局部快捷键或在输入框按回车。`event.id` 对应按钮 `action` 或输入框 `name`，`event.values` 包含面板全部输入值 |
| `file` | 完成选择后读取 `event.name`、`event.content`。取消不会发送事件 |
| `network` | 请求成功后读取 `event.index`、`event.content`。请求失败由宿主提示 |
| 订阅的变更事件 | 面板打开期间，宿主比较相邻快照，仅在获准的数据变化时派发。`session.finished` 的 `event.ids` 包含已知会话转入 `done`、`error`、`interrupted` 或 `exited` 的卡片 ID |

切换页面会停止实例。输入框聚焦、弹窗打开、上次处理尚未完成时暂停变更检查。连续变化可能合并，勿将事件当作后台任务队列。`render` 首次运行及每次刷新都应能用当前快照重建视图。

### 返回界面

每个节点为带 `type` 的普通对象。文字按纯文本显示，配色、字体、焦点和表单由宿主管理。支持的 `tone` 为 `default muted accent success warning danger`。

| 组件 | 字段和行为 |
| --- | --- |
| `stack`、`row`、`grid`、`panel` | `children` 为组件数组，分别是纵向、换行横排、自适应网格、有边框分组 |
| `space`、`rule` | 可伸缩的间距、分隔线 |
| `heading`、`text`、`caption`、`badge` | 必填 `text`，可选 `tone`。文字非空，最多 4,096 个 UTF-16 单元 |
| `metric` | `label`、`value` 和可选的 `tone`，数值显示最长 48 个单元 |
| `field` | 唯一 `name`、`label`、可选 `value`，单行最多 512 个单元。提交后通过返回的 `value` 决定保留还是清空 |
| `button` | `label`、`action`，可选 `primary:true` 和 `key`。按键为单个小写字母或数字，不能重复或绑定 `q`。应用全局按键和用户映射优先 |
| `session`、`terminal` | `id` 必须对应 `ctx.sessions` 中的卡片。操作前宿主重新核对目标 |
| `file`、`network` | 选择文本文件，或读取清单中第 `index` 个地址。索引从 0 开始，插件不能传 URL |

每次最多返回 400 个节点，最多 8 层、16 个输入框。界面和偏好序列化后合计不超过 256 KiB。较长的列表需分页。输入框内按 `Esc` 先离开输入框，`q` 或 `Esc` 返回，`?` 看帮助。打开只读会话后按 `q` 可回到原插件的新实例。

## 更新、排错和发布

- 安装与更新均默认不授权。更新保留启用状态和已有偏好，需重新勾选权限。停用会移除命令、按键和菜单入口。撤销权限后旧偏好仍保留，已保存过的字段不会自动从偏好中清除。卸载会删除插件记录、授权及偏好，不删除会话。
- 检查同一组插件的冲突可运行 `node plugins/check.mjs a.vimber b.vimber`。工具只校验语法和清单，不执行脚本，不读取用户的实际配置。安装时再按本机完整注册表、键位和运行时语法验证。
- 语法错误会阻止安装或替换。合法语法但缺少 `render`、组件格式错误、超时等会在打开或操作时显示「插件已停止」。从该页可重试、回管理页更新或停用，也可选择之前保留的同 ID 包回退。
- 单个实例的 QuickJS 内存限额为 16 MiB，栈为 384 KiB。脚本初始化和单次事件分别设有约 200 ms、150 ms 的中断预算，另有 Worker 启动和响应超时。拆小计算、缩短字符串、分页显示可降低超限风险。
- 包可用文本编辑器查看，当前没有发布者签名或自动更新。仅安装信任的来源，核对 ID、权限和固定地址。会话标题、文本文件以及已授予的偏好也可能含有敏感信息。
- 若需新的原生数据、写入 Git、对接 OAuth、绘制新的宿主控件或后台执行任务，需要先在 Vimber 增加相应的受控接口。已有组件、事件和权限范围内的功能可以独立发版。
