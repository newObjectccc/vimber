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
| `:shutdown` | 停掉所有托管进程 |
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
- 电脑重启后按 `i` 接回原对话（claude `--resume`、droid `--resume`、pi `--session-id`、codex `resume`）。
- 状态来自各 agent 的 hooks（只通过启动参数注入，不改全局配置）；codex 没有 hooks，读它的会话记录和屏幕。
- 数据在 `~/.vim-canvas/`。

## yazi 图片预览

终端支持 sixel 和 iTerm2 图片协议，yazi 里直接预览图片，不需要装 chafa。yazi 只在启动时探测终端能力：改过版本后，已经开着的 yazi 按 `q` 退出，再按 `⌘y` 打开。

## 其他 agent

在 `~/.vim-canvas/agents.json` 里加。`{id}` 会替换成会话 ID，`resume` 为空时不支持接回。没有 hooks 的 agent 按屏幕是否在变化判断状态。

```json
[{ "id": "aider", "key": "a", "command": ["aider"], "resume": [] }]
```

## 测试

```sh
npm test                         # 状态、布局、外观、只读搜索与模式提示
(cd src-tauri && cargo test)     # 日志提取、目录补全、include 展开
```

原生端到端测试需要 macOS、tmux、nvim 和 yazi。在 `app/` 下运行，测试会创建临时 HOME、独立的 tmux 服务和本地测试程序。发布应用时使用上面的常规构建命令，避免带入测试钩子。

```sh
npm run tauri -- build --features e2e --no-bundle
node test/reader.e2e.mjs
```
