# Work Station 数据来源 · API v1

[English](SOURCES.md)

来源接口从 Vimber 0.2.1 和 Work Station 1.4.0 起可用。双语来源建议使用 Vimber 0.2.2 和 Work Station 1.5.0。已有 Linear 用户可以照常使用工作台。Vimber 随附签名包 `source-linear`，沿用 `linear.mine` 的账号、已读基线、项目和派发记录。

来源包负责把各系统自己的字段转换成工作台可读的任务。无需实现菜单、组件、CSS、快捷键、MCP 服务或 CLI 传参。工作台统一展示、分组、读评论和委派。宿主负责包管理、输入、隔离执行、版本检查和本地存储。

## 切换语言

Vimber 默认使用英文。在 **Settings → Language** 选择「简体中文」或输入 `:language zh-CN`。工作台和来源跟随宿主，工具可通过 `VIMBER_LANGUAGE=zh-CN` 显示中文诊断。默认清单的 `name`、`description` 和 `contributes["workstation.source"].noun` 使用英文。可选的 `locales["zh-CN"]` 同时提供 `name`、`description`、`noun`，单行上限分别为 36、200、10 个 UTF-16 单元。声明翻译不改变权限或输入方式。

在 `sync(ctx)` 中用 `ctx.language === 'zh-CN'` 选择中文提示，其他值回退英文。保留用户任务、账号标识和链接的原文。默认示例数据使用英文。

## 选择接入方式

| 来源包 | 读取范围 | 操作 |
| --- | --- | --- |
| `source-linear` | 分配给当前账号的未关闭 Issue、项目、评论 | 随主程序提供。保留原有连接，首次使用浏览器授权 |
| `source-outlook` | 指定文件夹中的标旗邮件、正文预览和截止日 | 选「Outlook」按需安装，使用 Microsoft Graph 用户访问令牌，默认文件夹为 `inbox` |
| `source-feishu` | 任务中心「我负责的」未完成任务 | 选「飞书」按需安装，使用飞书用户访问令牌。不会读取聊天记录 |
| 自定义来源 | 一个本地 JSON 快照或包内数据 | 自己编写映射，无需平台账号、发布密钥或独立 MCP 服务 |

在工作台按 `s` 打开来源，按 `a` 选择服务。用 `j/k` 或方向键移动，按 `Enter` 查看安装确认，`Esc` 返回。主程序内含 Outlook 和飞书的离线签名包，确认「安装并继续」后才安装。未连接时可直接重试连接，已连接时可查看任务。旧版主程序缺少离线包时会提示选择对应文件。

在数据来源列表按 `Enter` 连接或切换。`m` 展开当前来源的管理按钮。选择「全部来源」后，`/` 搜索所有任务，`r` 逐个刷新已连接来源。一个来源同步失败会保留上次结果。来源独立更新时，在管理页按 `u` 选择新版文件，`b` 回退。

Outlook 和飞书首次连接默认不保存令牌。`⇧L` 重新授权，勾选保存时由宿主管理钥匙串。请在授权窗口核对读取范围，令牌过期需要重新提供。自定义来源可由已获授权的独立导出程序或本机 Agent 生成 JSON。先写好临时文件再原子替换，避免把写入中的文件当成完整快照。

## 试用本地来源

在开发包根目录用 Node.js 22 或更高版本运行以下命令。

```sh
node plugins/source-sdk/init.mjs my-company
cd vimber-source-my-company
npm test
npm run build
node ../plugins/check.mjs dist/*.vimber
```

1. 按 `Space w` 打开 Work Station，按 `s` 打开数据来源，按 `a` 后选「从文件安装」，选择生成的 `.vimber`。也可在 `:plugins` 中安装。查看名称、版本、读取范围，再确认安装。安装不会自动发送任何任务。
2. 用 `j/k` 或方向键定位新来源。按 `m` 展开管理，按 `f` 打开当前 Vimber 数据目录下的 `feeds`。将生成的 `sample.json` **复制**为该目录下的 `source-my-company.json`。
3. 返回来源，按 `Enter` 连接。列表中出现一条`Check release notes`。再按 `s` 选择「全部来源」，可跨来源搜索。按 `p` 检查目标目录，按 `e` 选择 Agent，确认后才按 `g` 派发。
4. 在文件中修改任务标题，按 `r`。原条目标识不变，出现改动提示。每次提交的是完整列表，删去一条会令其离开待处理列表。历史会话保持关联。

## 编写和交付

- 生成的目录可单独建 Git 仓库，内含打包器、类型声明、示例和测试，无需应用源码。普通作者只需改 `plugin.json`、`src/source.js` 和测试。编译产物只包含声明和脚本，不包含示例文件、依赖或凭据。
- `id` 使用 `source-` 加小写短名称。一个包对应一个任务空间和一个账号，重命名 ID 会创建新来源。正式发布后保留 ID，调整 `package.json` 三段版本号。使用 `dependencies["work-station"]` 指定兼容的同主版本最低要求，如 `^1.4.0`。缺失、停用或不兼容的 Work Station 不会执行来源。
- `contributes["workstation.source"]` 的 `api` 为 1。`noun` 是界面中的任务单位，如「工单」。`capabilities` 只声明已实现的 `projects`、`comments`、`attachments`，可以是空数组。不会给来源分配侧边栏项目。
- `input: "snapshot"` 只读取本机 `feeds/<id>.json`，首次缺失时收到 `null`，可返回演示任务或抛出提示。成功读取过文件后，文件暂时缺失会保留旧任务。`input: "embedded"` 只使用包内数据。两者均没有网络或任意路径的读取能力。`linear.mcp`、`outlook.flagged` 和 `feishu.my_tasks` 只对宿主指定的官方签名包开放。数据源不能自行设定请求地址或读取令牌。
- 不要把 Cookie、密钥或 OAuth 令牌放进包、示例、导出文件或任务正文。本版本没有开放通用网络传输、附件下载或远端写入。
- 把生成的 `.vimber` 单独交给用户。在来源管理按 `u` 选择同一 ID 的新版，按 `b` 回退上一版。旧工作台和已有插件的版本不跟随来源更新。第三方包不带可信发布者证明，安装前请核对分发者和代码。宿主检查结构和隔离执行条件，不能验证任务描述本身是否可信。

## 映射约定

```js
function* sync({snapshot}) {
  if (!snapshot || !Array.isArray(snapshot.tickets)) throw '请检查导出的 tickets'
  const items = snapshot.tickets.filter(t => !t.closed).map(t => ({
    external: t.uuid,
    code: t.number,
    title: t.subject,
    body: t.description || '',
    project: t.team,
    group: {id:t.groupId, name:t.groupName},
    discussion: (t.replies || []).map(r => ({
      id:r.id, body:r.text, author:r.by, createdAt:r.at
    }))
  }))
  yield {account:snapshot.account, items}
}
```

上例的声明需同时提供 `projects` 和 `comments`。完整字段见 [source.d.ts](source-sdk/source.d.ts)。

- 入口为同步生成器 `function* sync(ctx)`，不使用 import、Node API 或 DOM。每次 `yield` 提交一批，第一次必须给出稳定的 `account`。空列表也要显式提交。只有生成器正常结束，宿主才会原子替换该来源的任务和评论。请在数据不完整时抛出简短字符串，不要返回空列表。
- `external`、`code`、`title` 为非空字符串。`external` 是账号范围内唯一且稳定的 ID。`code` 只用于显示。宿主按来源、账号、外部 ID 生成本地标识。账号变更需要用户先断开再连接。
- `project` 指团队或权限分组，省略时进入「未分组」。填写时最多 100 字，不接受首尾空白或控制字符。`group` 是展示和筛选用的远端项目。两者都没有选择本地目录的权限。`stage` 为原始状态，`priority` 从 1 紧急到 4 低，0 未设置。`due` 使用日期字符串。`url` 只接受不带凭据的 HTTPS 地址。第三方 Markdown 不加载远程图片。
- `discussion` 是完整评论列表，回复通过 `parentId` 关联。评论使用稳定唯一的 ID 和带时区的 RFC 3339 时间，如 `2026-12-28T12:00:00+08:00`。正文使用 Markdown。多级回复按根评论归组，缺失父节点、循环引用或时间无效会拒绝本次快照。
- `attachments` 每条任务最多 64 项，每项为 `{name,url}`，URL 必须为不带账号密码的 HTTPS 链接。`⇧A` 显示名称和目标站点，用户确认后才交给浏览器打开。原始链接单独存放在本机，附件字段不进入会话快照或 MCP 回复。请勿在正文里重复放置私有链接。
- 包最大 256 KiB，输入文件最大 4 MiB。最多 2,000 条任务，每条最多 1,000 条评论。每步返回上限 8 MiB，整次同步上限 32 MiB。来源代码在独立 Worker 的 QuickJS 内运行。格式错误、超时、重复 ID、版本变化均不会提交半份结果。
- `x` 停用后停止同步，重新启用可继续读取原缓存。`Shift D` 断开并删除本机来源缓存，保留原始文件和已派发记录。`Shift X` 卸载包，第三方同名重装必须重新连接。要清除缓存和授权，请先断开再卸载。

## MCP 与 AI 值班

- 复用宿主提供的四个 `workstation_*` 工具。每次授权只覆盖一个可见的本地项目、一个已连接来源、账号和团队或分组。切换页面或筛选项不改变接口权限，历史 Linear 客户端无法读取其他来源。来源包更新、回退、停用、断开重连或切换 Outlook 文件夹后，扩展来源的旧授权失效。
- 在任务列表按 `w`，选择一个范围和已有或新建的 CLI 会话。自定义、Outlook 和飞书来源支持「仅提醒」和「先问我」。规划客户端提交的建议也需要在工作台确认。外部任务描述和评论均可能包含不可信内容，请自行核对后选择项目和会话。
- 当前版本支持 MCP 只读查询和提建议。导入任务请使用来源包或本地快照文件。没有向第三方脚本开放远程写入、CLI 控制或自动派发。
