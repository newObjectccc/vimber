# vim-canvas

个人用的 agent 会话画布（macOS，Tauri v2）。左侧是项目目录，右侧是可自由摆放卡片的画布，每张卡片是一个真实的 claude / codex / droid / pi 会话，全程键盘按 Vim 习惯操作。

## 构建和运行

需要 `tmux`、Node 22+、Rust（`brew install tmux rustup && rustup default stable`），agent CLI 在登录 shell 的 PATH 里。

```sh
cd app
npm install
PATH="/opt/homebrew/opt/rustup/bin:$PATH" npx tauri build
open src-tauri/target/release/bundle/macos/vim-canvas.app
```

## 常用按键

窗口底部始终列出当前模式的常用键。画布和只读视图用 `?` 查看帮助，任何模式都可以用 `⌘/`，终端里的 `?` 仍交给当前程序。帮助页用 `j k`、`⌃u ⌃d` 翻阅，`q` 或 `Esc` 关闭。

| 按键 | 作用 |
|---|---|
| `:add ~/项目`（或直接 `:~/项目`） | 添加项目目录。边输边列出子文件夹，`⌃n` `⌃p` 选择，`Tab` 进入，`⌃w` 上一级，`Enter` 添加 |
| `o` | 新建会话并选择 agent |
| `h j k l` / `Enter` / `i` | 切换卡片 / 只读浏览 / 进入交互 |
| `⌘i` `⌘e` `⌘y` | 会话里切 agent / nvim / yazi |
| `⌘;` | 回画布 |
| `⇧Enter` | agent 输入框换行 |
| `H J K L` / `dd` / `u` | 移动卡片 / 收起 / 撤销 |
| `]a` / `[a` | 下一个 / 上一个待处理的会话，包括审批、提问、登录和失败 |
| `:resume` / `:resume all` | 接回当前卡片 / 当前项目中已退出、休眠或启动失败的卡片。运行中的会话保持原进程 |
| `:restart` / 终端里的 `⌘r` | 确认后重启所选进程，接回已保存的对话 |
| `:kill` / `:shutdown` | 确认后停止这张卡片的进程 / 所有托管进程 |
| `:fps` / 状态栏 FPS 按钮 | 帧率和最慢帧显示开关 |
| `<Space>,` / `:set` | 编辑外观配置 / 临时改外观 |

## 只读浏览

在画布或项目栏选中会话，按 `Enter` 放大阅读。可以先看完 Agent 的输出，再决定要不要按 `i` 回复。浏览期间不会启动或接入终端，也不会把按键发给 Agent。

| 按键 | 作用 |
|---|---|
| `h l` | 在当前项目内按阅读顺序切到上一个或下一个会话，首尾循环。已收起的卡片单独循环 |
| `j k` / `⌃d ⌃u` | 向下或向上滚动一行 / 半页，支持 `3j` 这样的次数前缀 |
| `gg` / `G` | 到顶部 / 清除搜索并刷新到底部。上翻时停在原处，回到终端底部跟随输出 |
| `/` 输入文字，`Enter` 确认 | 在当前内容中逐字查找，忽略大小写。`n N` 跳到下一处或上一处，`Esc` 取消输入或清除高亮 |
| `Tab` | 有提示时，在本地对话和终端记录或快照间切换 |
| `i` / `q` | 进入选中会话的交互终端 / 返回画布并保留选择 |

项目栏里的历史卡片按 `Enter` 只查看，`q` 返回时保持收起。按 `l` 仅放回画布，在只读视图按 `i` 会放回并进入交互。

运行中的会话优先读取 tmux 滚动记录。休眠或已收起时，按原会话 ID 尝试读取 Claude、Codex、Droid、Pi 的本地用户和助手消息，缺失时显示卡片快照。日志只解析末尾 16 MiB，单次显示的终端或对话文本最多 2 MiB，截断时标注「仅最近内容」。阅读内容和搜索词不写入布局，卡片沿用已有的短预览。

## 外观

配置文件是 `~/.vim-canvas/config`，首次启动时生成（全部注释掉，外观不变）。`<Space>,` 用 nvim 打开它，`:wq` 保存后约 1 秒内生效，用别的编辑器保存也一样。写法和 kitty.conf 相同：

```conf
background_opacity 0.5      # 0 到 1
background_blur 8           # 模糊半径，0 关闭；不写时用系统毛玻璃
font_family Sarasa Term SC Nerd
font_size 13
window_padding_width 14     # 终端四周留白
include ~/.config/kitty/kitty-themes/Monokai_Pro.conf
```

- 想和 kitty 完全一致，只写一行 `include ~/.config/kitty/kitty.conf` 即可，之后改 kitty 配置这里也跟着变。
- 颜色项：`foreground`、`background`、`cursor`、`cursor_text_color`、`selection_background`、`color0` 到 `color15`。界面跟着主题走，强调色取 `color6`。
- `include` 的主题文件里，本应用没有的设置直接忽略；自己写错的行会提示文件和行号，并沿用原值。
- `:set opacity=0.8`（别名 `opacity` `blur` `font` `size` `padding`，或用全名）只在本次运行有效；`:set` 查看当前值，`:set opacity&` 回到配置值。
- `<Space>t` 照旧在几档透明度间切换并记住；配置文件里写了 `background_opacity` 时，重启后以配置为准。
- nvim、yazi 和各 agent 有自己的配色，不受这里影响。
- `background_blur` 调用 macOS 私有接口（kitty 用的是同一个）；系统以后如果移除它，只有这一项失效。

## 会话怎么托管

- 进程跑在独立的 tmux 服务里（`tmux -L vimcanvas`），退出应用后继续运行。你自己的 tmux 和 `~/.tmux.conf` 不受影响。
- 重新打开应用后，按 `i` 接入仍在运行的终端。进程已退出时，应用先用原始会话 ID 查找唯一的本地记录，再核对项目目录和记录内容。恢复的是对话历史，进程中尚未保存的操作不会续跑。
- 记录丢失、重复或不匹配时会保留卡片和预览。按 `Enter` 查看可用记录，找回文件后按 `i` 重试，或按 `o` 另开会话。刚启动就退出的 CLI 可能尚未创建记录。
- 数据在 `~/.vim-canvas/`。`status/` 下每次启动都有独立的事件文件，`*.run` 记录卡片与会话的关联。不要单独删除关联文件。进程启动参数只对当前进程生效。

| CLI | 恢复方式 | 状态来源 |
|---|---|---|
| Claude Code | `--resume ID` | 通过 `--settings` 加载进程级钩子。根据 `--version` 选择可用事件，版本不明时只用基础钩子 |
| Codex | `resume ID` | 支持时使用 `--no-daemon`。按 tmux 进程或 npm 启动器的直属 Codex 进程打开的记录核对身份，再增量读取 JSONL |
| Droid | `--resume ID` | 进程级 `--settings` 钩子。空闲通知不代表本轮成功 |
| Pi | `--session 文件路径` | `--extension` 监听提问、重试、最终结果和取消。新建才用 `--session-id` |

卡片的「本轮结束」表示 CLI 报告本轮结束，不保证代码或任务验收通过。审批菜单和首次启动提示可能只出现在屏幕上，因此也会读终端尾部的文字。CLI 改版、语言或自定义主题可能影响识别。若 Codex 未写入本地记录、使用共享守护进程或无法核实打开的文件，应用会给出提示，不会按目录和时间猜会话。支持登录环境中的绝对路径 `CODEX_HOME`、`CLAUDE_CONFIG_DIR`、`PI_CODING_AGENT_DIR` 和 `PI_CODING_AGENT_SESSION_DIR`。

## yazi 图片预览

终端支持 sixel 和 iTerm2 图片协议，yazi 里直接预览图片，不需要装 chafa。yazi 只在启动时探测终端能力：改过版本后，已经开着的 yazi 按 `q` 退出，再按 `⌘y` 打开。

## 其他 agent

在 `~/.vim-canvas/agents.json` 里加。`command` 和 `resume` 是参数数组。`id` 不能包含空白或控制字符，单字符快捷键不能使用 `q` 或和已有项重复。没有钩子时只按终端活动和可见提示估计状态。

如果 CLI 允许指定会话 ID，可在 `command` 里传入 `{id}`，让它实际使用生成的 UUID。`resume` 也需要 `{id}` 来接回同一条记录，具体恢复语义由自定义 CLI 负责。未配置 `resume` 或未取得 ID 时仍能接入存活进程，停止后不会用新建命令替代恢复。

```json
[{ "id": "aider", "key": "a", "command": ["aider"], "resume": [] }]
```

## 测试

```sh
npm test                         # 状态、Pi 事件、并发启动、布局与阅读
(cd src-tauri && cargo test)     # 会话归属、恢复、事件解析、配置与阅读
```

在 `app/` 下运行接入测试，需要 macOS、tmux、Python 3.9+ 以及上述构建环境。使用临时 HOME、独立 tmux 服务、空白项目和带 `e2e` 功能的测试构建。

```sh
npm run test:agents                 # 可重复的本地 CLI 测试程序，覆盖异常、并发、退出和恢复
npm run test:agents -- --installed  # 额外调用 PATH 中的 claude、codex、pi、droid
```

`--installed` 用本地回环 HTTP 服务模拟三家的模型响应，验证多轮交互、中断、401、再次成功、重开应用和停止服务后的恢复。支持 `StopFailure` 的 Claude Code 还会收到连续两次交互式提问。旧版核对屏幕中的 401 和本轮状态。Droid 只验证未登录页面，不登录或向它发送提示词。新版本的 CLI 可能更改引导、终端文案或协议。`--binary 文件` 可复用已构建的测试程序，`--artifacts 路径` 可保存截图。测试会显示原生窗口，结束时只清理本次创建的服务。

原有的只读浏览端到端测试还需要 nvim 和 yazi。在 `app/` 下运行，测试会创建临时 HOME、独立的 tmux 服务和本地测试程序。发布应用时使用上面的常规构建命令，避免带入测试钩子。

```sh
npm run tauri -- build --features e2e --no-bundle
node test/reader.e2e.mjs
```
