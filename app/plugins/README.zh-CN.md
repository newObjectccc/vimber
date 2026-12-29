# 给 Vimber 写插件

[English](README.md)

在 Vimber 0.2.2 的 **Settings → Language** 选择「简体中文」，或输入 `:language zh-CN`。Work Station 1.5.0 和 Codediff 1.1.0 跟随主程序切换。手动安装或锁定的旧版会优先加载，请在 `:plugins` 中核对版本。命令行工具设置 `VIMBER_LANGUAGE=zh-CN` 显示中文提示。

- 想把自己的工单、邮件或任务放进 Work Station 时，请看[独立来源包开发指南](SOURCES.zh-CN.md)。来源包可以单独安装、更新和回退，复用工作台的键盘、主题、派发和 AI 值班。
- 需要自己的交互逻辑、面板和偏好时，先看 [API v2 独立插件开发指南](PANELS.zh-CN.md)。可从「插件管理」安装会话时间线，或在仓库外编写、打包并更新 `.vimber` 插件。
- 安装、更新、构建或随附官方插件时，先看[官方插件与发行包](DRIVERS.zh-CN.md)。
- 需要调整官方插件、复用工作台模板、接入任务文件时，继续阅读本页。已有 API v1 配置可原样使用。

## 现有工作台与模板

**插件 API v1** 支持在侧栏顶部注册每日简报或资料列表、命令和快捷键，声明数据来源、整理偏好、项目映射、默认 Agent 和复审方式。宿主管理视图、授权、任务与会话。插件文件使用 JSON，不能执行脚本、直接读令牌、发送按键、启动进程或任意访问网络。已安装的 Work Station、Codediff 和自定义视图经过同一个注册表。

## Codediff

安装并启用后，[兼容配置](codediff.json) 默认注册 `Space g` 和 `:diff`。使用方法见 [用 Codediff 审阅一个会话](../README.zh-CN.md#用-codediff-审阅一个会话)。插件管理可停用这个入口。个人覆盖可通过 `"extends": "codediff@0.1"` 重命名或改键。`codeDiff` 仅供官方签名驱动使用，不支持派生或交由本地清单注册。

审阅页中，`b` 切换会话，`w` 浏览工作树，`B` 管理本地分支，`4` 查看与本地 `main` 的已提交差异。宿主从保存的会话卡定位仓库，返回该仓库内的分支和工作树标识。跨目录审阅和分支对比使用只读预览。暂存、提交和远端操作始终绑定原会话目录。

创建分支、创建独立工作树或在指定目录切换分支需先预览，再以同一组选择和确认值请求执行。宿主重新核对分支、提交和目录。前端不能传任意路径或 Git 参数。已有分支按本地引用选择，创建时只接受新分支名、起点标识和是否创建独立目录。

## Work Station

`Space w` 打开已安装的 Linear 双会话页面（自动返工需要 Work Station 1.1 和支持交接的宿主）。浏览器授权只申请 `read` 权限。选择 Issue，写共识和验收两份 Markdown，明确启动后由两个 Agent 分别执行和验收。验收退回时，原执行会话收到问题与证据，交付后仍由原验收会话复验。默认共三轮（含首次）。宿主只转发明确的交接标记和报告，合并与验收判断都由 Agent 负责。自动发现的兼容 CLI 可使用本机交接脚本，普通插件清单不能声明此能力。参见[键盘操作和数据边界](../README.zh-CN.md#第一次用-work-station)。

`work-station@0.1` 仍是 API v1 的继承模板。宿主将无自定义来源或简报设置的默认入口解析为 `linearPipeline`，该类型仅供官方签名视图使用。已有的独立派生插件继续继承 `dailyBrief`，也可声明 `taskList`。只改按键、标题、项目映射或 Agent 仍使用新的默认入口。显式覆盖 `view.kind`、`opts.sources`、`opts.sessions`、`opts.briefPrompt` 或 `opts.workflow` 时沿用 v1 视图。

## 每日简报视图

打开 `dailyBrief` 视图。默认进入自己的工作，首次可以粘贴一件事、连接来源或选择「试试示例」。有内容时点「看示例」。在「试试 AI 安排」中选择「我现在只有 15 分钟」，退款示例会把第一步改为先回支付组。示例使用内存数据和预写建议，重置即可重来。

- 最上面显示一个优先动作，下面是接下来的几件事。点风险提示筛选，点「看原文」核对依据。`j` / `k` 选择，`Enter` 进入下一步，`l` 看原文或会话，`/` 搜索全部资料，`a` 手动输入，`s` 稍后再看。只在自己的「今天」中明确按 `⌘V` 或点「粘贴第一件事」时读取剪贴板文字，点「加入今天」才保存。可展开「其他日期与未排期」并选择「今天处理」。
- 本地先看逾期、临近截止、紧急或阻塞状态、今天指定的事项和会话状态。风险与截止时间分开。今天收到的标旗邮件明确要求今天回复时会显示文字提示。单独的收件时间、修改时间、普通会话结束都不会生成截止日。稍后再看最多一小时，最晚到今天 23 时 59 分或已知截止时间，按当前页面时钟刷新。待办标记仅在今天、当前插件和内容版本下生效。来源更新会重新进入判断。
- 仅在有唯一编号锚点时关联跨来源资料，例如邮件正文提到 `PAY-248`，同时存在对应 Linear 条目。单一账号同一线程中未提到编号的邮件也可以聚合。有多个候选、只相似的标题或提到多个编号时会分开。同编号会话必须在目标工作区且候选唯一才会建议接续。推荐、选择和预览都不会发送。
- 等你处理的事与待回应的会话共用一份清单。只有进行中的工作放在「Agent 在做」。同一件事只派发一次。普通会话从只读查看开始，`q` 返回，`i` 才接入终端。待确认草稿、原文改变、运行结果不明、复审意见及验收会指向对应流程。侧栏数字合计今天可处理的事项和等待回应的会话。
- 上次发送待核对、请求失败、启动受阻、异常退出或中断会提示你查看。共识文档、便签、计划卡、有未发草稿或待核对发送的卡片不会被自动推荐为接续目标。确认在原应用处理后，可在「我已处理」中核对要在本机归档的资料。在「全部资料」中可以逐条恢复。
- 明确要求本人回复或审批的内容可能保留独立提醒，交付和验收不会替你确认。检测使用标题及正文的前 700 个字符，依赖中英文规则，可能漏判或误判。接续前后的提醒使用原文或复审采用的版本。回复状态按资料 ID 和版本保存在本机布局，派生视图共享同一版本的标记。复制不结束提醒，已标记的提醒可从流程恢复。已归档的旧流程不会在升级后批量产生待办。
- 资料来自最后成功的本地快照。打开和停留在前台的今天视图时，已连接的来源约每五分钟检查一次是否需要同步。本地文件打开时也会重读。出错、断连、部分同步和较旧的缓存会显示提醒。点来源图标可以核对最近同步时间或重新连接。

## 用 Codex 整理

有可整理的资料时按 `g`。填写今天的侧重点，逐项取消无需交给模型的内容。确认后本机 Codex CLI 会将选中的摘要交给模型，可能消耗额度。一次最多 12 件事、24 份摘要，每件最多取前 3 份，每份标题至多 160 字，正文至多 360 字。可点「整理下一批」，或在依据中选择「只整理这件」。输入包含偏好、当地日期、来源名称、编号、标题、截取的正文、优先级、状态和来源的时间字段。宿主不另附账号标识、链接字段、工作区路径或终端记录。原文里仍可能包含敏感内容，发送前请逐项检查。

整理在单独的空目录运行 `codex exec`，使用默认登录并跳过自定义 CLI 配置，不读取项目说明、会话记忆或加载用户的 MCP 配置。该功能需要支持 `--ignore-user-config`、`--ephemeral`、`--output-schema` 及相关功能开关的版本。开发验证使用 Codex CLI 0.180.0。模型建议必须指向选中的资料并带有能在标题或摘要里找到的原文片段。引用匹配只能说明文字存在，仍请核实判断。资料变动会使相应建议失效。模型超时、失败或停止时保留原安排。

整理结果只在本次应用运行的当天使用。回复草稿可编辑后复制，审批由本人在原应用处理。派发说明需要先核对并采用。整理本身不会启动开发、发送回复或更改外部状态。外部工作区的配置不会授予模型授权。

## 先试一次

1. 在应用内按 `Space P` 或输入 `:plugins`，选「创建派生插件」。初次保留默认值会生成独立的 `My Focus`，按 `Space i` 或输入 `:focus` 打开。已有同名插件或按键时，向导会建议空闲项。原入口 `Space w` 仍然可用。
2. 如果想看无账号的数据接入，点「安装示例插件」。按 `Space r` 打开 Team Triage。它从 `feeds/triage.json` 加载两条示例任务。修改文件中的标题后在页面点同步，可以看到原任务更新。此处为真实本地任务，确认前不会运行 CLI。
3. 只想调整已安装的 Work Station 入口时用「生成个人配置」。打开插件目录并编辑 `personal.json`，例如把 `PAY` 改为自己的团队代号，把 `checkout` 改成画布中唯一的工作区名或绝对路径。点「重新加载」生效。在每个插件的「有效配置」里核对合并结果。
4. 点击「停用」会隐藏入口、命令和快捷键。停用或删除清单不会取消已确认的工作，插件管理会保留未结束流程的入口。点「跟随配置」可清除界面的开关覆盖。
5. 核对派发时检查目标、关联原文和执行模式。需要改动可点「调整安排」。新会话可以先存草稿，符合条件的 Codex 项目可明确授权后在独立目录执行。已有会话通过身份和输入状态检查后才会提供「确认并发送」。

同一工作区、同一 Agent 下的同名会话沿用画布的 `#1`、`#2` 等显示编号。简报、接续列表与确认页按全部卡片计算，过滤掉不可接续的卡片后不重排号码。编号仅作显示，实际关联使用卡片 ID 和可用的会话 ID，原始标题和发给 Agent 的内容保持不变。

## 跟随应用的菜单和外观

侧栏、macOS 顶部「插件」菜单、`:命令`、`Space` 提示和 `?` 从同一份已启用清单生成。标题、图标、命令或快捷键有改动时，在插件管理点「重新加载」。长标题可以在侧栏悬停查看。未绑快捷键时仍可从菜单、侧栏或命令进入。弹窗、帮助和命令输入期间暂停菜单跳转，系统原有的编辑和窗口快捷键保留。

| 在插件里操作 | 预期结果 |
|---|---|
| `Space C` 或 `:colorscheme` | 原地预览[配色](../THEMES.zh-CN.md)。`Esc` 还原，`Enter` 确定。插件保留当前视图，`colo` 和 `colorscheme` 是宿主命令。 |
| `Space t` 或 `:set opacity=0.75` | 透出同一扇窗口背后的内容。调整背景时，文字与图标保持清晰。确认框有单独的高遮挡背景。 |
| `:set motion=off` 或 `:set motion=auto` | 立即关闭进入视图、按钮和对话框的过渡，或跟随系统的「减弱动态效果」。`:set motion&` 恢复文件设置。 |
| `Space e` | 收起或恢复侧栏，插件布局随可用宽度调整。 |
| `Space ,` | 用 Neovim 打开宿主配置。保存后约一秒更新，退出或按 `⌘;` 回到原入口。 |
| `:set`、`:set size=16`、`:set size&` | 看设置、临时试用、回到文件中的值。取消命令或关闭帮助时保留插件现场。 |
| `Esc`、`⌘;` | 返回上一层、回到画布。输入框和确认框会先处理自己的按键。 |

窗口的 `background_opacity` 和 `background_blur` 只由宿主应用一次。`foreground`、`background`、`color1` 到 `color6`、`cursor`、`selection_background`、`font_family`、`font_size` 和 `window_padding_width` 由宿主转换成视图共用的颜色、字号和留白。浅色主题会调整浅强调色的对比度。界面基准字号限制在 12–18 px，设置的内容边距限制在 8–40 px，窄详情栏最高 24 px。原生菜单使用 macOS 系统外观。清单不接受独立样式、透明度、脚本或系统快捷键。

插件没有单独的动效开关。宿主在窗口不可见或系统要求减弱动态效果时暂停过渡。入口和菜单的选中状态立即更新，不等待动画结束。向清单添加 `motion`、`style` 等字段会触发校验错误。要永久关闭动效，在应用配置里写入 `motion off`。

### 新插件的外观

从清单新增或派生的插件直接使用宿主模板。主题、背景、字号、留白、光标、选区和动效随窗口更新，无需在清单里重复配置。调整 `:set transparent=0.4` 时，经典主题的正文保留 60% 窗口背景。浅色主题沿用会话页的浅色底，浮在文字上方的对话框和窄屏对照资料保留高遮挡背景。

维护内置模板时，将内容挂在 `PluginHost.page`。宿主在 [appearance.css](../src/plugins/appearance.css) 里统一提供以下样式。

- 普通页面直接继承颜色、字体和两侧留白。分栏外壳可设 `padding-inline:0`，在标题、正文和列表里分别用 `--vc-gutter`、`--vc-body-gutter`、`--vc-list-gutter`。窗口变窄时，由宿主收紧留白。
- 主阅读区保持背景透明。次级面板或小控件可用 `--vc-paper`、`--vc-base`，弹层用 `--surface-dialog`。不要给整页设置 `opacity` 或再叠一层窗口底色。
- 用 `aria-selected="true"` 或 `aria-current="true"` 表达当前项。宿主立即高亮整行，按钮跟随全局动效，分区用留白和浅底色，不画侧边竖条。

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
  state.json        画布、会话布局、本机项目映射、按标识和版本保存的今天选择
  worktrees/        可选的独立 Git 工作树
```

宿主先加载已验证的官方插件和独立面板，再按文件名加载 `plugins/` 下最多 64 个非隐藏的 `.json` 普通文件。单个清单最大 64 KiB，UTF-8，拒绝符号链接。**只复制需要的清单**。[work-station.json](work-station.json) 是参考，重复安装会冲突。任务文件和 JSON Schema 请留在各自目录。配置文件里不要写令牌。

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
  "view": { "title": "My Focus" }
}
```

默认略去 `view.icon` 与 `opts.sources`，沿用固定版本基础插件的图标和来源。选择「单独选择来源」会写入 `opts.sources`，支持内置服务和多个本地文件名。文件名用逗号分隔，`triage, inbox` 对应 `file.triage` 和 `file.inbox`。全部取消勾选并留空文件名会写入空数组，仅保留手动录入。已经显式配置过来源的插件继续使用自己的选择。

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
| `view` | 位置为 `sidebar.top`。`work-station@0.1` 的派生视图默认继承 `dailyBrief`。保留列表请显式写 `"view": {"kind":"taskList"}`。标题最多 36 个 UTF-16 单元，图标可用 `sunrise`、`inbox`、`layers`、`bookmark`、`diff`。 |
| `opts.briefPrompt` | 可选的单行整理偏好，最多 400 个 UTF-16 单元。显示在整理确认页，可编辑。不能触发自动调用。 |
| `opts.sessions` | `all` 为默认，`workspace` 仅展示当前工作区的普通会话。已派发的流程仍按插件和资料范围显示。 |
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
      "due": "2026-12-27T10:00:00+08:00",
      "url": "https://example.org/issues/WEB-18",
      "updated": "2026-12-26T08:31:00Z"
    }
  ]
}
```

- `file.` 之后使用与插件 ID 相同的命名规则。UTF-8 普通文件，最大 4 MiB、2,000 项。`account` 是稳定的账号或团队标识，最长 200 字节。`items` 是完整列表，允许为空。建议先写同目录临时文件，成功后原子替换。移除一项会让它退出待派发，已派历史依然可见。读取失败保留上次成功同步的列表。
- 每项要求稳定、在文件内唯一的 `id` 和非空 `title`。账号、来源和 ID 一起标识任务，重名不会合并。`priority` 取 1、2、3、4 表示紧急、高、中、低，0 或省略表示未排，后排显示。正文最多 16,000 个字符，链接只接受无用户名及密码的 HTTPS 地址。`updated` 表示上游版本，不要在每次轮询时写当前时间。
- 可选 `due` 接受有效日期（如 `2026-12-27`）或含秒和时区的时间（如 `2026-12-27T10:00:00+08:00`）。只有日期时保留整天，精确时间按本机时区显示。未知请省略。来源截止、时区、全天标志、收件时间和进度字段纳入内容版本。旧数据可直接打开。升级后首次同步若补入了新字段，工作台会提示版本变化。
- 应用按规范化后的记录计算版本。列表及原文预览会清理控制字符、丢弃无效 URL 并裁剪过长字段。为避免静默损失，离线工具会提前拒绝超长字段和无效链接。通过文件接入时仍请去掉不应发送给 Agent 的信息。
- 点同步可重读文件。修改已派发任务的正文，再确认交付，可以看到「原任务内容已变化」和两栏对照。主动选定版本才准备复审。来源已移除、账号变化或文件不可读时流程会暂停。

## 内置服务的授权

在今天点「连接来源」或右上角的来源图标。每个内置来源同时支持一个账号。选择换号时先断开原账号。输入令牌后先校验身份再读取任务，默认只在进程内保管。选择保存才写入 macOS 钥匙串。令牌到期后用「更新授权」重新连接。此版本需要自己提供用户令牌，未内置 OAuth 登录或自动续期。

时间字段分别取自 [Linear 的 dueDate](https://raw.githubusercontent.com/linear/linear/master/packages/sdk/src/schema.graphql)、[Outlook 标旗的 dueDateTime](https://learn.microsoft.com/en-us/graph/api/resources/followupflag?view=graph-rest-1.0) 和 [飞书 Task v2 的 due](https://raw.githubusercontent.com/larksuite/oapi-sdk-go/v3_main/service/task/v2/model.go)。飞书全天任务按时间戳的 UTC 日期解释。Outlook 支持显式偏移、IANA 名称及常用 Windows 时区映射。未知或夏令时有歧义时显示待核对，保留原始时间，不假定为本机时间。

| 来源标识 | 实现范围 | 需要的凭证 |
|---|---|---|
| `linear.mine` | 当前组织分给我的未关闭 Issue。新入口用浏览器授权的 MCP，每页 25 条，最多 40 页。v1 视图兼容原有 GraphQL 配置。 | 具有读取权限的 `lin_api_` 个人密钥或 OAuth 用户访问令牌。[Linear GraphQL](https://linear.app/developers/graphql) |
| `outlook.flagged` | 一个邮件文件夹，默认 inbox。按旗标筛选，只展示主题、邮件预览和原文引用，不下载附件。每批最多取 10 页，未结束时可继续同步。游标过期可全量同步。 | Microsoft Graph 用户访问令牌，委托权限 User.Read 与 Mail.Read。[邮件增量同步](https://learn.microsoft.com/en-us/graph/api/message-delta?view=graph-rest-1.0) · [用户身份](https://learn.microsoft.com/en-us/graph/api/user-get?view=graph-rest-1.0) · [不可变 ID](https://learn.microsoft.com/en-us/graph/outlook-immutable-id) |
| `feishu.my_tasks` | 国内飞书任务中心「我负责的」未完成任务，不读取聊天。每页 100，最多 30 页。 | `user_access_token`，需要读取任务权限 `task:task:read` 及当前用户身份信息。[飞书任务列表](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/task-v2/task/list) · [登录用户信息](https://open.feishu.cn/document/server-docs/authentication-management/login-state-management/get) |

打开 v1 视图时，宿主尝试刷新配置的本地文件和上次成功同步已超过五分钟的已授权网络来源。也可主动点同步。同步失败不会清空上次列表。未选钥匙串的账号重启后需要重新连接。断开会清除相应令牌和同步缓存，不删除已有工作流的原始快照、代码或历史会话。工作台的 SQLite 数据库包含明文工作资料和差异，请使用可信设备及目录。

## 先验证，再加载

在项目的 `app/` 或开发包根目录运行以下命令。使用 Node 22+，无需安装插件依赖。离线检查默认模拟已安装两个官方插件的组合，并且只读取命令行指定的其他文件。

```sh
node plugins/check.mjs plugins/examples/triage.json plugins/examples/focus.json plugins/examples/personal.json --feed plugins/examples/triage.feed.json
```

检查失败返回非零退出码。检查本机安装组合时可指定 `"$HOME"/.vim-canvas/plugins/*.json`。编辑器可以把 [清单 Schema](manifest.schema.json) 和 [任务 Schema](feed.schema.json) 关联到对应文件。Schema 使用 JSON Schema 2020-12。请在编辑器设置中关联，清单里追加 `$schema` 属性会被拒绝。版本依赖、跨文件冲突、字节限制、来源连通性、令牌权限仍需运行校验器或在应用中确认。

## 宿主接口及执行边界

`src/plugins/registry.js` 解析完整清单、固定版本派生和个人覆盖，`baseByRef` 提供向导使用的原始版本。菜单从 `registry.active` 读取。`src/plugins/menu.js` 只将已启用的 `id/title/command/key` 传给 Tauri 的 `plugin_menu`，状态更新只传选中 ID 和可用性。`src-tauri/src/plugin_menu.rs` 通过 `vc:plugin-menu` 返回 ID，前端重新核对弹窗与注册状态。这个通道只用于导航。新增宿主命令时请同步 `registry.js`、清单 Schema 和 `test/plugin-shell.test.js`，例如 `:mobile`、`:fork`、`:origin`、`:mcp`、`:showall`、`:hideall` 和 `:only` 都由宿主保留。

下面供维护 Vimber 的开发者核对。插件作者只依赖上面的声明和数据格式。内部通道为 Tauri 的 `plugin_host` 命令，参数形如 `{ "request": { "api": 1, "op": "catalog" } }`。命令和字段采用 camelCase。v1 插件无法调用这个内部通道。宿主按 UI 操作调用它，接口返回普通 JSON 或错误提示。

| 操作 | 参数与结果 | 约束 |
|---|---|---|
| `catalog` · `install` · `derive` | 文件和开关列表、安装示例，或传 `draft {parent,id,title,key,sources?}` 与 `save` 生成派生清单 | `save=false` 返回候选文件，再用真实注册表校验。省略来源沿用父级，空数组仅手动添加。只新建，保留已有文件。 |
| `toggle` · `openFolder` | `plugin` 和 `enabled`，或 `folder` | `null` 恢复配置。目录只允许 plugins / feeds。 |
| `snapshot` | `since` 为本机修订号，未变返回 null，首读传 null | 返回任务、隐藏项、流程和来源状态，剔除授权令牌与增量游标。重启检查未完成工作，不会自动重发。 |
| `briefPreview` | `topics: [{hint,items:[{id,version}]}]` → 摘要 | `hint` 可为 personal、reply 或 delegate，按本地快照读取，排除被占用、隐藏、更新的版本。 |
| `brief` · `cancelBrief` | `{job,day,goal,topics}` → 建议，或 `{job}` 停止 | 每次调用由使用者确认，一次运行一个整理任务，100 秒上限。返回建议需通过结构、编号、引用与版本检查，无派发权限。 |
| `sync` · `disconnect` | `config {source,token?,remember?,folder?,full?}` 或 `source` | 每个来源串行处理。只允许固定服务和受控的文件来源。游标和任务合批提交。 |
| `manual` · `hide` · `original` | 标题、正文、项目、URL、可选先前版本，或 `{id,version,hidden}`，或 `{id,version?}` | 编辑、归档与恢复要匹配原版本。只有指定仍存在的精确版本才能打开已归档的原文链接。 |
| `archiveBrief` | `{items:[{id,version}]}` | 本地整组归档，事务内核对每条资料的存在、版本及占用情况。任意一条失效则全部保留。 |
| `preview` · `preflight` | `plan` 或 `{workspace,id,isolated}` | 预览返回原文组成的 `prompt` 和需要手动操作的提示 `manual`。自动模式另查 Git HEAD、分支及可选工作树路径。预览不会创建会话、分支或工作树。 |
| `repository` | 持久化的会话卡 ID 和固定类型的 `action` | `repository`、`stats` 读取本地分支、工作树和可见行状态。`list`、`patch` 支持只读目标和 `compare` 范围。`branchPlan`、`branchApply` 预览并确认创建或切换。`stage`、`commit` 核对预览后写入，`preview`、`sync` 核对远端并确认操作。 |
| `dispatch` | `plan` 包含 UUID、插件、任务引用、工作区、Agent、目标卡片和会话、补充条件、复审及执行选项 | 一条主任务和最多五条关联资料。相同 ID 与相同计划重试返回原记录。目标或版本变化会拒绝。自动模式还需预览得到的基线与分支。 |
| `action` | `action {id,seq,kind,summary?,verification?,reviewStatus?}` | 旧序号、非法步骤或重复提交被拒绝。操作包括 sent、deliver、reviewed、accept、sendBack、recheck、useNew、takeOver、cancel。 |
| `prompt` · `copyPrompt` · `patch` · `revealWorktree` | 按流程 ID 查看或复制开发 / 复审材料、冻结差异、定位目录 | 复制只在显式操作下发生，未自动粘贴或发送。 |

- 任务流程由宿主持久化，页面和画布使用同一记录。手动模式是草稿 → 用户发送 → 提交实际交付及验证 → 重读 → 独立复审草稿 → 用户发送 → 记录结论 → 验收。停用插件不会停止进程。
- 从「今天」接续到原会话时，宿主按卡片、会话 ID、Agent、目录和实际文本调用 `review_delivery`。点「确认并发送」后，先关联流程，重新核对目标与文本，持久化待核对状态，再用 `deliver_draft` 发送。只有明确的本地回执才登记 `sent`。状态不明时保留核对提示，由用户查看原会话决定，不自动重试。此操作不会授予插件执行权限。
- 归档与验收按任务版本生效。同步到同一 ID 的新版本会重新进入待派发，支持与上次验收内容对照。验收旧版不会同时隐藏已同步的新要求。版本包含来源更新时间，仅时间戳变化也可能触发提醒。断开连接后清除该来源缓存，重连后可能重新看到先前的任务。
- 自动模式仅对新 Codex 会话开放。开发使用 `workspace-write`，独立复审使用新的 `read-only` 会话。只有合法线程、单轮事件、结构化回执和成功退出都通过后才推进。不会用终端安静、提示符或普通会话结束作交付信号。[Codex 非交互执行](https://developers.openai.com/codex/noninteractive/)
- 直接执行需要干净的 Git 根目录。勾选独立工作树会从当前提交新建分支并保留工作目录。开发和复审卡片同属原项目，但实际在新目录运行。Git 工作树用于隔离工作副本，不能代替操作系统权限或数据保密控制。
- 自动交付会冻结差异并在复审前后、验收时核对。空差异、超过 128 个文件、超过 384 KiB、二进制或已识别的敏感路径会阻止自动推进。文件名检查无法识别所有敏感内容。人工模式在无法冻结时仍可记录交付和验证，请自行核对范围。
- 复审会读原任务、补充条件、验证记录和可用差异，不继承开发聊天。需求变化时用户先核对版本。发现问题可「退回修改」，原子地把任务关联转移给原会话上的新草稿，不自动再跑。复审结果为需修改或受阻时，人工验收必须附依据。
- 工作台做本地流程编排，不能保证第三方 CLI 的所有具体行为。请先审查仓库、Agent 配置和准备发送的内容。用户主动确认的自动执行可能消耗额度，材料可离开本机。此版不自动回写工单，不代替用户合并分支，不提供通用脚本、任意前端面板或可编程 DAG。
