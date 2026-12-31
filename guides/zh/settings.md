# 配置 Vimber

先按 `⌘,`，用操作名、按键、文件名或设置名查当前值。在画布上试一次临时调整，合适再写进配置文件。

<a id="files"></a>

## 找到配置文件

在画布依次按 `Space ,`，用本机的 Neovim 打开设置。`:w` 保存后约一秒生效，`:wq` 保存并退出，`:q!` 放弃尚未保存的修改。也可以用其他编辑器。

| 编辑器内 | `~/.vim-canvas/` 下的文件 | 用途 |
| --- | --- | --- |
| `⌘1` | `appearance.conf` | 字体、侧栏宽度、留白、透明度、动效和颜色 |
| `⌘2` | `keymaps.conf` | 分模式按键、本机 Agent 与启用的插件 |
| `⌘3` | `config` | 原有的 kitty 风格配置和引用文件 |
| 单独编辑 | `agents.json` | 自定义 CLI 启动参数 |
| 独立目录 | `plugins/` 和 `feeds/` | 本地 JSON 视图与输入快照 |

如果设置了 `VIM_CANVAS_HOME`，以上路径都从实际数据目录开始。这个目录可能包含对话、本机路径和账号数据，请勿整份公开。

<a id="appearance"></a>

## 调整透明度、侧栏宽度与动效

在**画布**输入以下命令。用 `:set` 查看当前值，`:set opacity&` 恢复配置里的透明度。

```vim
:set opacity=0.85
```

输入 `:appearance`。如果希望背景更实一些，可以在 `appearance.conf` 里修改对应行。默认终端字号为 13，默认不透明度为 0.5，设成 1 则完全不透明。

```conf
background_opacity 0.85
background_blur 8
font_size 15
window_padding_width 14
sidebar_width 320
motion auto
```

修改前可先[检查配置](#reference)。用 `:motion` 预览选框移动方式。`motion auto` 跟随 macOS「减弱动态效果」。本次运行可用 `:set motion=off` 关闭，长期关闭可在文件里写 `motion off`。删除对应行或用 `#` 注释即可恢复继承值。

**让项目名显示得更完整。** 在画布用 `:set sidebar_width=320` 临时加宽侧栏。用 `:set sidebar_width?` 查询设置值，`:set sidebar_width&` 恢复文件中的值。要保留改动，按 `⌘,` 搜索「侧栏宽度」，在 `appearance.conf` 里把 `# sidebar_width 250` 改成 `sidebar_width 320`，用 `:w` 保存。窗口变窄时会给画布预留 600 像素，拉宽后侧栏恢复到设定宽度。

**显卡加速。** 所有终端默认用显卡绘制，包括 Neovim 和 yazi。Agent 频繁刷新画面时更省 CPU，内存占用会多一些。显卡不可用或中途停止响应时，会自动改用普通绘制，会话不会中断。想一直用普通绘制，可以先用 `:set gpu=off` 试试，或在 `appearance.conf` 里保存 `gpu_acceleration off`，已打开的会话会立即切换。在终端里用彩色方块全屏播放视频时，普通绘制更快。

<a id="reference"></a>

## 检查外观配置

在交互版手册里，可用下方编辑框检查 `appearance.conf` 片段。试试把 `font_size` 改成 `80`，再改回 `15`。检查采用主程序的解析规则，只验证单行设置。引用文件和字体是否安装仍需在 Mac 上核对。阅读 Markdown 时，也可在应用里按 `⌘,` 查生效值和报错。

| 设置名 | 可填的值 | 用途 |
| --- | --- | --- |
| `background_opacity` | 0 到 1 | 窗口不透明度，默认 0.5 |
| `background_blur` | 0 到 100 的整数或 `auto` | 背景模糊，0 关闭 |
| `window_padding_width` | 0 到 200 或 `auto` | 终端四边留白，单位为像素 |
| `sidebar_width` | 200 到 480 的整数 | 项目与资源侧栏宽度，默认 250 像素 |
| `motion` | `auto` 或 `off` | 跟随系统或关闭过渡动画 |
| `gpu_acceleration` | `on` 或 `off` | 用显卡绘制终端，默认 `on`，`off` 始终用普通绘制 |
| `font_family` | 字体名称 | 如 `Sarasa Mono SC` |
| `font_size` | 6 到 72 或 `auto` | 自动时终端 13、只读 14 像素 |
| `foreground`、`background` | 十六进制颜色 | 正文与窗口底色 |
| `cursor`、`cursor_text_color` | 十六进制颜色 | 光标与光标下的文字 |
| `selection_background` | 颜色或 `auto` | 终端选区 |
| `color0` 到 `color15` | 每行一种颜色 | ANSI 常规色和高亮色 |

颜色可以写成 `#abc` 或 `#aabbcc`。别名 `opacity` 和 `transparent` 都对应 `background_opacity`，`blur`、`font`、`size`、`padding`、`gpu` 依次对应模糊、字体、字号、留白和显卡加速。重复设置同一项时，后面的有效行会覆盖前面的值。保存前先备份，优先只改要调整的行。

<a id="colors"></a>

## 决定配色从哪里读

先读取 `config` 和它引用的 kitty 配置，再逐项应用 `appearance.conf` 里启用的设置。已经使用 kitty 时，可以引用现有文件。

```conf
include ~/.config/kitty/kitty.conf
```

选择[内置主题](themes.md)后会使用主题的颜色，字体、留白、模糊和透明度仍由原设置控制。`:colo config` 切回配置文件，`:colo classic` 切到经典配色。应用新主题也会清除本次临时试用的颜色。

<a id="keymaps"></a>

## 改一个常用键

搜索 `:keys canvas.draft`，再编辑 `keymaps.conf`。默认行以 `#` 开头，每个动作只留一条生效声明。以下配置在默认前缀下把编辑草稿设为 `Space j`。

```conf
map canvas.draft <Leader>j
map canvas.down j <Down>
map read.down J
```

字母区分大小写。连续按键写在一起，多个备选用空格分开。`<D-x>`、`<C-x>`、`<A-x>` 和 `<S-Tab>` 分别表示 Command、Control、Option 与 Shift 组合键。`none` 取消绑定。

![在设置里搜索草稿操作，检查已经生效的新按键。](../../docs/media/keys.webp)

加上 `mapleader ,` 可以把前缀换成逗号。此时 `,j` 编辑草稿，`,,` 打开设置，依赖前缀的插件键位也会一起变化。

> 同一模式有重复键或前缀冲突时，应用会提示行号，沿用上次成功加载的整套键位。首次加载可退回默认值。注释冲突行，保存后按 `⌘,` 复查。底栏「设置」按钮始终可用。

<a id="agents"></a>

## 加一个 Agent CLI

先按 `o` 检查登录终端 PATH 里已识别的命令。若需自行添加，编辑 `agents.json`。已有文件时，把新对象加入原数组。以下示例假定已经安装 `aider`，且 `a` 尚未被占用。

```json
[
  { "id": "aider", "key": "a", "command": ["aider"], "resume": [] }
]
```

启动命令使用参数数组。ID 应唯一且不能含空白，按键不能是 `q` 或与其他项重复。重新打开 Vimber 后检查选择器。`resume` 为空时可接回存活进程。若要在退出后恢复历史，CLI 须支持在启动和恢复命令中通过 `{id}` 指定同一会话 ID。没有钩子时，状态由终端活动估算。

<a id="notes"></a>

## 给多个会话复用 Markdown

按 `Space d` 在 Neovim 里写共识。保存后按 `Space l` 连接同一项目中的会话。改一次共识，在下次提问前核对卡片上的状态。只有保存过的内容才会提供给 CLI，连线不会自动发消息。

从 Vimber 新建会话时，主程序只为这次启动的进程连接共识，保留用户自己的 CLI 配置。请按所用的 CLI 选择接入方式。

| CLI | 共识怎样进入提问 |
| --- | --- |
| Claude Code、Droid、Pi | 每次提问前由钩子附上已保存正文 |
| Codex | 在 `/hooks` 中核对并信任一次钩子 |
| GitHub Copilot 1.0.111+、Qwen Code 0.14.0+ | 达到最低版本后，每次提问前由钩子附上正文 |
| OpenCode 1.2.9+、MiMo Code（实测 0.1.0） | 每次提问时由 CLI 重新读取已连接的文件 |
| Kimi Code、Gemini CLI、ZCode | 先按[桌面手册](https://github.com/newObjectccc/vimber/blob/main/app/README.zh-CN.md#支持共识的-cli)配置一次钩子，再开新会话 |
| Grok Build、Aider、DeepSeek Harness、Devin、Cursor Agent、Crush 和其他未接入的命令 | 选中共识，执行 `:mdpath`，复制路径请 CLI 读文件。改动后再次提醒 |

**看懂连线状态。** 钩子能反馈正文是否已提供给 CLI。OpenCode 和 MiMo 不反馈实际读取情况，超过 32 KB 的共识会改为提供一条按需读取全文的命令。若登录环境已设置 `OPENCODE_CONFIG_CONTENT` 或 `MIMOCODE_CONFIG_CONTENT`，Vimber 会保留原值，对应 CLI 无法自动连接共识。

若提示「未连接」，先在登录终端核对版本，按 `o` **新建会话**后重新连线。解除连线只影响以后的提问。发给外部模型的内容可能包含共识正文，连线前请检查是否有敏感信息。

<a id="mcp"></a>

## 接入本机 MCP 客户端

在画布按 `Space M`（大写 M）、输入 `:mcp` 或点底栏「MCP」，保持桌面应用运行。先按想做的事选范围。**只查进度时选「项目只读」**，无需授权读取对话正文。

| 角色 | 可以试着对客户端说 | 在 Vimber 里核对 |
| --- | --- | --- |
| 单会话只读 | 列出这张卡连着的共识和提供状态 | 只看到这张卡和它当前连接、已保存的共识 |
| 项目只读 | 把未读回复和待处理会话分开列出，附完成时间或待处理原因 | 和画布对应项目对照。查询不会清掉未读标记，同一会话可能出现在两份列表里 |
| 项目可提案 | 提议创建两张待启动卡，分别负责实现和验收，先不启动 | 底栏出现待审提案。核对目录、目标卡、草稿与操作后再确认或拒绝 |

1. 按 `1` 到「客户端」。新建授权按 `n`，名称可留空。核对范围和项目目录，单会话还要指定卡片。按 `Ctrl Enter` 或 `⌘ Enter` 创建。已有授权按 `j k` 选中，按 `c` 接入 CLI。
2. `Space` 勾选信任的本机 CLI，`a` 全选可接入项，`Ctrl Enter` 应用。每个 CLI 在个人配置里获得独立密钥，使用该配置的所有会话共享授权范围。取消勾选并应用可单独断开。遇到同名配置或手动修改时会保留原条目。
3. 新开 CLI 会话或重连，按需确认信任提示。让它调用 `get_capabilities`，再按 `4` 核对记录。`Tab` 和 `Shift Tab` 切换控件，`Esc` 返回。移动应用或丢失条目后按 `c`，选择「修复」并应用。

**未检测到或无法接入？** 按 `r` 刷新，核对配置路径、授权状态及项目显隐。其他支持 stdio 的客户端可在新建授权后按 `m` 手动配置。复制内容含密钥，退出后无法再取回，请勿贴进仓库、对话或日志。

Work Station 的工单需要另行授权。要接入自己的程序，查看 [MCP 工具、分页与回执](https://github.com/newObjectccc/vimber/blob/main/app/MCP.zh-CN.md)。
