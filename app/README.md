# vim-canvas

个人用的 agent 会话画布（macOS，Tauri v2）。左侧是项目目录，右侧是可自由摆放卡片的画布，卡片可以是 claude / codex / droid / pi 会话、待启动的任务或 Markdown 便签，全程键盘按 Vim 习惯操作。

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

运行中的会话优先读取 tmux 滚动记录。便签和待启动卡片也支持只读查看。休眠时，按原会话 ID 尝试读取 Claude、Codex、Droid、Pi 的本地用户和助手消息，缺失时显示卡片快照。日志只解析末尾 16 MiB，单次显示的终端或对话文本最多 2 MiB，截断时标注「仅最近内容」。阅读内容和搜索词不写入布局，卡片沿用已有的短预览。

## 用键盘编辑画布

`?` 显示当前模式的帮助。按 `Space`、`c`、`y`、`g`、`z` 等前缀后稍停，右下角会提示下一键。`Esc` 取消待输入的命令。下表中的空格用于分隔步骤，`Space` 表示真的按一次空格键。

### 写下一条指令

- `Enter` 只读浏览，`i`、`a` 进入原生 Agent 终端，`⌘;` 返回。`cc` 在画布编辑本卡草稿，`A` 在末尾另起一行。`r` 直接改标题，`Enter` 确认，`Esc` 放弃。
- 编辑器默认进入 Vim INSERT。`Enter` 换行，`Esc` 进入 NORMAL，`v` 选字，`u` 和 `Ctrl+r` 撤销与重做文本。NORMAL 下再按 `Esc` 收起并保留文本。`:w` 写盘，`:wq` 或 `⌘S` 保存并返回。不会把草稿传给终端。
- `Space c` 或 `:drafts` 列出本项目的独立和共同草稿。直接继续写，无需记住上次的选区。若涉及收起项，先询问是否放回。
- `⌘P` 从项目中插入相对路径。输入文件名筛选，`Tab` 进入目录，`↑ ↓` 或 `Ctrl+n/p` 选择，`Enter` 插入。支持 Markdown、代码块和系统复制粘贴。
- `⌘E` 在独立 tmux 会话中打开真实 Neovim，沿用登录环境和个人配置。`:wq` 后返回编辑器，`:q!` 丢弃尚未写盘的修改。`⌘;` 可以暂离，再按一次或用 `:draftedit` 接回。外部编辑期间锁住同一份草稿。`:draftcancel` 仅在 Neovim 已退出时可用，会保留内置草稿并丢弃外部文件。
- `Space p` 或 `:plan` 先选 Agent、建卡并写草稿。`Space d` 在相同目录复制 Agent 类型，不复制会话 ID、对话或进程。两种操作都等你按 `i` 或明确确认发送才启动进程。

### 整理、分组与恢复

| 操作 | 按键 |
|---|---|
| 移动焦点 | `h j k l`、`w b`、`s`、`gg G`，也支持 `2l`。`/` 搜索标题、分组、草稿、便签和屏幕预览，`n N` 切换结果 |
| 移动卡片 | `H J K L`，如 `3L`。遇到障碍物停止。`Ctrl+w` 后按大写方向键交换单卡位置 |
| 多选 | `v` 选中当前卡，移动后按 `Space` 继续勾选或取消。`a` 全选，`V` 选当前组，`Ctrl+v` 以起点和焦点框选。`Esc` 退出 |
| 编辑选区 | `HJKL` 整体移动，`=` 排列，`g` 或 `zf` 建组，`D` 或 `zd` 移出分组，`d` 收起，`c` 写共同草稿，`S` 逐卡预览 |
| 吸附与排列 | `==` 吸附到空网格，`=a` 或 `:arrange` 排列当前工作区并适应窗口，同组尽量相邻 |
| 分组 | `zf` 或 `:group 名称` 新建或改名，`zc` 折叠，`zO` 或 `Enter` 展开，`zd` 解散。折叠组上的 `r` 修改组名，停止和删除要先展开选中具体卡片。`zo` 在折叠组上展开，在普通卡片上缩小。`za` 适应窗口 |
| 定位 | `ma` 设标记，`'a` 跳回，大写标记跨项目。`]a [a` 跳到等待回应的会话，`]d [d` 找完成的会话，可找回仍在运行的收起项 |
| 撤销与重做 | 画布 `u`、`Ctrl+r` 处理最近 100 次本地编辑。关窗后不保留撤销栈，已投递的消息和停止的进程不能撤回 |

**`dd` 只收起，后台继续运行。** 按 `u` 放回，或 `Ctrl+h` 进入侧栏找到收起项，按 `l` 放回，`Enter` 只读浏览。`:stop`（别名 `:kill`）会停掉这张卡的 Agent、Neovim、Yazi，保留卡片和草稿。`:delete` 还会删除该卡的本地记录、相关共同草稿、标记并清空撤销栈，保留 CLI 自己的历史文件。两者都需要 `y` 确认。`:shutdown` 会停止所有托管进程，包括收起项及外部编辑器。

### 传递回答、便签与模板

- `yy` 从会话 ID 对应的本地记录读取最近一条助手文本，便签则复制正文。没有可用记录时不会悄悄改抄终端。`yv` 显式复制卡片的屏幕预览，`yd` 复制草稿，`p` 追加到目标草稿或便签，均不发送。
- `"ayy`、`"ap` 使用 a–z 命名寄存器，画布和编辑器共享文字寄存器。`"+yy`、`"+p` 使用系统剪贴板。`:registers` 查看和选择。寄存器仅驻留本次运行内存。`c/y/d` 后可用 `ic`、`ig`、`ip` 指定本卡、当前组、本项目，例如 `cig` 编辑全组草稿。
- `Space o` 或 `:note` 创建 Markdown 便签。`⌘Enter` 切换当前行待办，`:check 2` 在画布切换第 2 个待办。`Space a` 选 Agent 后把便签或当前指令交给独立计划卡，保留原文。
- `Space T` 选模板，选区用 `t`，编辑器用 `⌘T`。用 `⇧⌘T` 或 `:template save 名称` 保存，`:template 名称` 套用，`:template remove 名称` 移除自定义模板。`{{标题}}`、`{{项目}}`、`{{agent}}` 按目标卡片展开。
- `qa` 录制本地宏，`q` 结束，`@a` 回放，`@@` 重复，`.` 重复上一次可重复的编辑。支持移动、交换、排列、套模板和从本地寄存器粘贴。宏保留到下次启动，寄存器内容需重新准备。每个宏最多 100 步，单次回放最多 1000 步，不能嵌套。宏不记录终端输入、发送、审批、收起、停止或删除。

### 批量准备与确认发送

1. `v` 选卡后按 `c` 写共同草稿，混合选区会略过便签并注明数量。`Esc` 退回画布后可用 `Space c` 找回，也可以重选相同卡片继续写。`⌘S` 只把共同内容追加到各卡草稿，保留选区，按 `S` 可预览全部。`⌘Enter` 直接预览，确认前不会改写原来的各卡草稿。
2. 单卡可用 `Space s` 或 `:send`，选区可用 `S` 预览各卡已有的草稿。`j k` 逐条核对目标和全文，`Space` 取消或恢复勾选，`PageUp/PageDown` 翻阅长文，`⌘Y` 复制当前条目，`Esc` 返回。普通回车不提交。
3. 再按 `⌘Enter` 才按顺序提交。确认后跳过或失败的内容保留在目标草稿。等待审批、工作中、未接回、身份或输入状态不明的会话不会自动提交。`:checked` 在人工核对后解除“待核对”标记，保留草稿且不重发。

新卡首条消息通过单独的 CLI 启动参数传入，可能出现在本机进程参数中。已有会话仅向已识别的空闲输入框使用 tmux 括号粘贴，回显一致且状态稳定才发回车。长文本被折叠、自动折行或界面异常时可能停在“已粘贴未回车”。先用 `i` 查看原终端，再决定是否提交。**提交回执只说明本地终端操作结果，不能保证模型已接单或任务完成。** 自定义 Agent、命令式前缀、控制字符和超过 64 KiB 的文本需手动处理。

草稿、便签、模板、分组、宏随画布保存在 `~/.vim-canvas/state.json`，使用同目录临时文件原子替换，文件权限 `0600`。Neovim 草稿位于 `~/.vim-canvas/drafts/`，成功写回后清理。请勿把密钥写进未加密的草稿或模板，也不要让两个应用实例同时写入同一个数据目录。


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
npm test
(cd src-tauri && cargo test --locked --lib)
```

### 键盘回归

- 浏览器测试使用 `npm run dev` 提供的 `/test/keyboard.html`。该页面只在开发服务器使用，Tauri 接口由本地样例替代，不调用任何真实 Agent。每个新的 URL 查询串是一份独立数据。
- 原生回归需要 macOS、Python 3、C 编译器、tmux、Neovim 和 Yazi。在 `app` 目录执行以下命令。脚本使用临时 HOME、独立 tmux 服务和本地测试进程，测试控制器与截图命令只在 `e2e` 构建中启用。测试会关闭自己启动的进程。截图、日志和样例数据保存在主 checkout 的 `.e2e/runs/keyboard-native-*/` 中。

```sh
npm run build
(cd src-tauri && cargo build --release --locked --features tauri/custom-protocol,e2e)
python3 test/native/keyboard.py
node test/reader.e2e.mjs
```

重新执行 `npm run tauri -- build` 生成不含测试入口的发布包。
