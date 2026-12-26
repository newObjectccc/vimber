# 给 vim-canvas 写自己的工作台

**插件 API v1** 支持在侧栏顶部注册任务列表、命令和快捷键，声明数据来源、项目映射、默认 Agent 和复审方式。宿主管理视图、授权、任务与会话。插件文件使用 JSON，不能执行脚本、直接读令牌、发送按键、启动进程或任意访问网络。内置 Work Station 和自定义视图经过同一个注册表。

## 先试一次

1. 在应用内按 `Space P` 或输入 `:plugins`，选「创建派生插件」。保留默认值会生成独立的 `My Focus`。勾选来源并确认。按 `Space i` 或输入 `:focus` 打开，原入口 `Space w` 仍然可用。
2. 如果想看无账号的数据接入，点「安装示例插件」。按 `Space r` 打开 Team Triage。它从 `feeds/triage.json` 加载两条示例任务。修改文件中的标题后在页面点同步，可以看到原任务更新。此处为真实本地任务，确认前不会运行 CLI。
3. 只想调整内置入口时用「生成个人配置」。打开插件目录并编辑 `personal.json`，例如把 `PAY` 改为自己的团队代号，把 `checkout` 改成画布中唯一的工作区名或绝对路径。点「重新加载」生效。在每个插件的「有效配置」里核对合并结果。
4. 点击「停用」会隐藏入口、命令和快捷键。停用或删除清单不会取消已确认的工作，插件管理会保留未结束流程的入口。点「跟随配置」可清除界面的开关覆盖。
5. 真实任务会发给所选会话。只想体验操作请在 Work Station 切到「示例」，那里不调用 Agent、不访问外部来源，也不会写入项目。

## 文件布局

默认数据根目录是 `~/.vim-canvas/`。测试可用 `VIM_CANVAS_HOME` 指向独立目录。`VIM_CANVAS_SOCKET` 用于分开 tmux 服务。CLI 的登录账号和会话文件另行管理。

```text
~/.vim-canvas/
  plugins/          本地清单和个人覆盖，一文件一个对象
    personal.json
    focus.json
    triage.json
  feeds/            由自己维护的完整任务快照
    triage.json
  station.sqlite3   工作台数据库，由宿主管理
  state.json        画布、会话布局、本机项目映射
  worktrees/        可选的独立 Git 工作树
```

宿主先加载内置清单，再按文件名加载 `plugins/` 下最多 64 个非隐藏的 `.json` 普通文件。单个清单最大 64 KiB，UTF-8，拒绝符号链接。**只复制需要的清单**。内置 [work-station.json](work-station.json) 是参考，重复安装会冲突。任务文件和 JSON Schema 请留在各自目录。配置文件里不要写令牌。

## 三种写法

### 只覆盖已有插件

[personal.json](examples/personal.json) 会保留同一个 ID、入口及历史，仅覆盖指定字段。每个基础版本只接受一份个人覆盖。版本号按原字符串精确匹配，`0.1` 与 `0.1.0` 不等价。改变列表会整体替换数组，对象递归合并。`keys.open` 写为 `null` 可以解除绑定。

```json
{
  "extends": "work-station@0.1",
  "opts": {
    "workspaceByProject": { "PAY": "checkout" },
    "workflow": "implement-then-review"
  }
}
```

### 派生独立入口

[focus.json](examples/focus.json) 展示自定义来源。下面这份示例对应应用内向导默认值。自己的 `id`、`version`、`command` 必填。派生只读取完整插件的原始默认值，基础插件的个人覆盖、开关、快捷键和本机映射不会带过来。派生视图本身也可以用 `{"extends":"focus@1.0","view":{"title":"我的任务"}}` 单独覆盖。

```json
{
  "extends": "work-station@0.1",
  "id": "focus",
  "version": "1.0",
  "command": "focus",
  "keys": { "open": "<Space>i" },
  "view": { "title": "My Focus", "icon": "bookmark" },
  "opts": { "sources": ["linear.mine"] }
}
```

### 从空白开始

[triage.json](examples/triage.json) 是一个完整插件。完整清单必须包含 `api`、`id`、`version`、`command`、`view.slot`、`view.kind`、`view.title`。

```json
{
  "api": 1,
  "id": "triage",
  "version": "1.0",
  "command": "triage",
  "keys": { "open": "<Space>r" },
  "view": { "slot": "sidebar.top", "kind": "taskList", "title": "Team Triage", "icon": "layers" },
  "opts": {
    "sources": ["file.triage"],
    "workspaceByProject": { "WEB": "storefront" },
    "agent": "codex",
    "workflow": "implement-only"
  }
}
```

| 字段 | 约定 |
|---|---|
| `api` / `extends` | 完整清单写 `api: 1`。继承配置只写 `extends` 指定 `id@固定版本`。允许一层派生和一份个人覆盖，禁止循环或多级派生。 |
| `id` / `command` | 1 至 40 位，以小写英文字母开头，可含小写字母、数字和连字符。命令省略前导 `:`。不可覆盖宿主命令。 |
| `version` | 两段或三段数字，最长 24 字符。更改版本后同步更新继承方。 |
| `keys.open` | `<Space>` 加一个小写字母。预留 `f b n t m x e h p o a c s d l`。重名命令和按键会报错，停用的注册也保留名称。 |
| `view` | v1 的位置为 `sidebar.top`，类型为 `taskList`。标题最多 36 个 UTF-16 单元，图标可用 `inbox`、`layers`、`bookmark`。 |
| `opts.sources` | 默认空数组，最多 16 项且不可重复。手动任务在所有视图共享，其他任务由来源筛选。数据归宿主所有，同一条任务不会因在两个插件显示而获得两次派发权。 |
| `opts.workspaceByProject` | 从项目代号到画布目录全路径或唯一名称。优先使用界面为该插件记住的本机目录，随后匹配清单。已配置但缺失或同名时要求手选，未配置时默认当前或第一个工作区。不会自动派发。 |
| `opts.agent` | 默认 `codex`。可填本机 Agent ID，用户在派发前选择实际可用的 CLI。 |
| `opts.workflow` | `implement-only` 为完整插件默认值。`implement-then-review` 预选新会话复审。两者都需要确认，不能通过插件启用自动执行。 |
| `enabled` | 默认 `true`，界面开关优先，选择「跟随配置」取消界面覆盖。 |

加载顺序为完整清单 → 派生 → 个人覆盖 → 本机开关及项目选择。错误在插件管理逐文件显示。视图模块首次打开时才加载。已连账号可在包含该来源的其他视图使用，视图之间没有独立的账号权限边界。

## 接入自己的数据源

最短的路径是让现有工具导出一个文件。比如在清单声明 `"sources": ["file.triage"]`，在数据根目录写入 `feeds/triage.json`。可以让日常使用的脚本把其他服务转换成这种格式。v1 只读取已完成的快照，不会执行脚本。内置网络来源走宿主自己的客户端。

```json
{
  "api": 1,
  "account": "my-team",
  "items": [
    {
      "id": "WEB-18",
      "title": "补全搜索框的键盘操作",
      "body": "方向键选择建议，Esc 关闭建议并保留输入。",
      "project": "WEB",
      "priority": 2,
      "url": "https://example.org/issues/WEB-18",
      "updated": "2026-12-26T08:31:00Z"
    }
  ]
}
```

- `file.` 之后使用与插件 ID 相同的命名规则。UTF-8 普通文件，最大 4 MiB、2,000 项。`account` 是稳定的账号或团队标识，最长 200 字节。`items` 是完整列表，允许为空。建议先写同目录临时文件，成功后原子替换。移除一项会让它退出待派发，已派历史依然可见。读取失败保留上次成功同步的列表。
- 每项要求稳定、在文件内唯一的 `id` 和非空 `title`。账号、来源和 ID 一起标识任务，重名不会合并。`priority` 取 1、2、3、4 表示紧急、高、中、低，0 或省略表示未排，后排显示。正文最多 16,000 个字符，链接只接受无用户名及密码的 HTTPS 地址。`updated` 表示上游版本，不要在每次轮询时写当前时间。
- 应用按规范化后的记录计算版本。列表及原文预览会清理控制字符、丢弃无效 URL 并裁剪过长字段。为避免静默损失，离线工具会提前拒绝超长字段和无效链接。通过文件接入时仍请去掉不应发送给 Agent 的信息。
- 点同步可重读文件。修改已派发任务的正文，再确认交付，可以看到「原任务内容已变化」和两栏对照。主动选定版本才准备复审。来源已移除、账号变化或文件不可读时流程会暂停。

## 内置服务的授权

打开「我的任务 → 数据源」。每个内置来源同时支持一个账号。选择换号时先断开原账号。输入令牌后先校验身份再读取任务，默认只在进程内保管。选择保存才写入 macOS 钥匙串。令牌到期后用「更新授权」重新连接。此版本需要自己提供用户令牌，未内置 OAuth 登录或自动续期。

| 来源标识 | 实现范围 | 需要的凭证 |
|---|---|---|
| `linear.mine` | 当前组织指派给我的 Issue，排除 completed 和 canceled。团队 key 用作项目代号。每页 100，最多 30 页。 | 具有读取权限的 `lin_api_` 个人密钥或 OAuth 用户访问令牌。[Linear GraphQL](https://linear.app/developers/graphql) |
| `outlook.flagged` | 一个邮件文件夹，默认 inbox。按旗标筛选，只展示主题、邮件预览和原文引用，不下载附件。每批最多取 10 页，未结束时可继续同步。游标过期可全量同步。 | Microsoft Graph 用户访问令牌，委托权限 User.Read 与 Mail.Read。[邮件增量同步](https://learn.microsoft.com/en-us/graph/api/message-delta?view=graph-rest-1.0) · [用户身份](https://learn.microsoft.com/en-us/graph/api/user-get?view=graph-rest-1.0) · [不可变 ID](https://learn.microsoft.com/en-us/graph/outlook-immutable-id) |
| `feishu.my_tasks` | 国内飞书任务中心「我负责的」未完成任务，不读取聊天。每页 100，最多 30 页。 | `user_access_token`，需要读取任务权限 `task:task:read` 及当前用户身份信息。[飞书任务列表](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/task-v2/task/list) · [登录用户信息](https://open.feishu.cn/document/server-docs/authentication-management/login-state-management/get) |

打开工作台时，宿主尝试刷新配置的本地文件和上次成功同步已超过五分钟的已授权网络来源。也可主动点同步。同步失败不会清空上次列表。未选钥匙串的账号重启后需要重新连接。断开会清除相应令牌和同步缓存，不删除已有工作流的原始快照、代码或历史会话。工作台的 SQLite 数据库包含明文工作资料和差异，请使用可信设备及目录。

## 先验证，再加载

在项目的 `app/` 或开发包根目录运行以下命令。使用 Node 22+，无需安装插件依赖。检查会自动装入内置清单，并且只读取命令行指定的其他文件。

```sh
node plugins/check.mjs plugins/examples/triage.json plugins/examples/focus.json plugins/examples/personal.json --feed plugins/examples/triage.feed.json
```

检查失败返回非零退出码。检查本机安装组合时可指定 `"$HOME"/.vim-canvas/plugins/*.json`。编辑器可以把 [清单 Schema](manifest.schema.json) 和 [任务 Schema](feed.schema.json) 关联到对应文件。Schema 使用 JSON Schema 2020-12。请在编辑器设置中关联，清单里追加 `$schema` 属性会被拒绝。版本依赖、跨文件冲突、字节限制、来源连通性、令牌权限仍需运行校验器或在应用中确认。

## 宿主接口及执行边界

下面供维护 vim-canvas 的开发者核对。插件作者只依赖上面的声明和数据格式。内部通道为 Tauri 的 `plugin_host` 命令，参数形如 `{ "request": { "api": 1, "op": "catalog" } }`。命令和字段采用 camelCase。v1 插件无法调用这个内部通道。宿主按 UI 操作调用它，接口返回普通 JSON 或错误提示。

| 操作 | 参数与结果 | 约束 |
|---|---|---|
| `catalog` · `install` · `derive` | 文件和开关列表，安装内置示例，或传 `draft {parent,id,title,key,sources}` 与 `save` 生成派生清单 | `save=false` 返回候选文件，再用真实注册表校验。只新建，不覆盖。 |
| `toggle` · `openFolder` | `plugin` 和 `enabled`，或 `folder` | `null` 恢复配置。目录只允许 plugins / feeds。 |
| `snapshot` | `since` 为本机修订号，未变返回 null，首读传 null | 返回任务、隐藏项、流程和来源状态，剔除授权令牌与增量游标。重启检查未完成工作，不会自动重发。 |
| `sync` · `disconnect` | `config {source,token?,remember?,folder?,full?}` 或 `source` | 每个来源串行处理。只允许固定服务和受控的文件来源。游标和任务合批提交。 |
| `manual` · `hide` · `original` | 标题、正文、项目、URL、可选先前版本，或 `{id,version,hidden}`，或任务 ID | 编辑、归档与恢复要匹配原版本。归档只影响本机，原文链接由用户主动打开。 |
| `preview` · `preflight` | `plan` 或 `{workspace,id,isolated}` | 预览读取指定版本的任务全文，自动模式另查 Git HEAD、分支及可选工作树路径。预览不会创建会话、分支或工作树。 |
| `dispatch` | `plan` 包含 UUID、插件、任务引用、工作区、Agent、目标卡片和会话、补充条件、复审及执行选项 | 一条主任务和最多五条关联资料。相同 ID 与相同计划重试返回原记录。目标或版本变化会拒绝。自动模式还需预览得到的基线与分支。 |
| `action` | `action {id,seq,kind,summary?,verification?,reviewStatus?}` | 旧序号、非法步骤或重复提交被拒绝。操作包括 sent、deliver、reviewed、accept、sendBack、recheck、useNew、takeOver、cancel。 |
| `prompt` · `copyPrompt` · `patch` · `revealWorktree` | 按流程 ID 查看或复制开发 / 复审材料、冻结差异、定位目录 | 复制只在显式操作下发生，未自动粘贴或发送。 |

- 任务流程由宿主持久化，页面和画布使用同一记录。手动模式是草稿 → 用户发送 → 提交实际交付及验证 → 重读 → 独立复审草稿 → 用户发送 → 记录结论 → 验收。停用插件不会停止进程。
- 归档与验收按任务版本生效。同步到同一 ID 的新版本会重新进入待派发，支持与上次验收内容对照。验收旧版不会同时隐藏已同步的新要求。版本包含来源更新时间，仅时间戳变化也可能触发提醒。断开连接后清除该来源缓存，重连后可能重新看到先前的任务。
- 自动模式仅对新 Codex 会话开放。开发使用 `workspace-write`，独立复审使用新的 `read-only` 会话。只有合法线程、单轮事件、结构化回执和成功退出都通过后才推进。不会用终端安静、提示符或普通会话结束作交付信号。[Codex 非交互执行](https://developers.openai.com/codex/noninteractive/)
- 直接执行需要干净的 Git 根目录。勾选独立工作树会从当前提交新建分支并保留工作目录。开发和复审卡片同属原项目，但实际在新目录运行。Git 工作树用于隔离工作副本，不能代替操作系统权限或数据保密控制。
- 自动交付会冻结差异并在复审前后、验收时核对。空差异、超过 128 个文件、超过 384 KiB、二进制或已识别的敏感路径会阻止自动推进。文件名检查无法识别所有敏感内容。人工模式在无法冻结时仍可记录交付和验证，请自行核对范围。
- 复审会读原任务、补充条件、验证记录和可用差异，不继承开发聊天。需求变化时用户先核对版本。发现问题可「退回修改」，原子地把任务关联转移给原会话上的新草稿，不自动再跑。复审结果为需修改或受阻时，人工验收必须附依据。
- 工作台做本地流程编排，不能保证第三方 CLI 的所有具体行为。请先审查仓库、Agent 配置和准备发送的内容。用户主动确认的自动执行可能消耗额度，材料可离开本机。此版不自动回写工单，不代替用户合并分支，不提供通用脚本、任意前端面板或可编程 DAG。
