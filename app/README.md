# vim-canvas

个人用的 agent 会话画布（macOS，Tauri v2）。左侧是项目目录，右侧是可自由摆放卡片的画布，卡片可以是 claude / codex / droid / pi 会话、待启动的任务、个人 Markdown 便签或与会话连线的共识 Markdown，全程键盘按 Vim 习惯操作。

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
| `Space w` / `:work` | 打开 Work Station，看今天要处理的事、风险和等你回应的会话 |
| `Space P` / `:plugins` | 管理插件、创建派生视图、生成个人配置、重新加载 |
| `Space d` / `:md [标题]` | 新建会话共识 Markdown，自动用 nvim 打开 |
| `Space l` / `gl` / `:link` | 从共识或会话两端管理连线，`:unlink` 只列出已连接项 |
| `e` / `:mdpath` | 在共识卡上继续编辑 / 选中文件路径，按 ⌘C 复制 |
| `⌘i` `⌘e` `⌘y` | 会话里切 agent / nvim / yazi |
| `⌘;` | 回画布 |
| `⇧Enter` | agent 输入框换行 |
| `H J K L` / `dd` / `u` | 移动卡片 / 收起 / 撤销 |
| `]a` / `[a` | 下一个 / 上一个待处理的会话，包括审批、提问、登录和失败 |
| `:resume` / `:resume all` | 接回当前卡片 / 当前项目中已退出、休眠或启动失败的卡片。运行中的会话保持原进程 |
| `:restart` / 终端里的 `⌘r` | 确认后重启所选进程，接回已保存的对话 |
| `:kill` / `:shutdown` | 确认后停止这张卡片的进程 / 所有 tmux 进程。Work Station 自动流程需在流程页单独停止 |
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
- `Space p` 或 `:plan` 先选 Agent、建卡并写草稿。`Space D` 在相同目录复制 Agent 类型，不复制会话 ID、对话或进程。两种操作都等你按 `i` 或明确确认发送才启动进程。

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


## 第一次用 Work Station

1. 按 `Space w`。首次空白时进入示例，有自己的会话会优先显示实际状态。点「看示例」可以随时体验。展开「看依据」核对 PAY-248 和来信，点「体验 AI 整理」选择「我现在只有 15 分钟」，看第一步如何变为准备回复。这里的建议是示例，不调用模型。
2. 切到我的工作。可以直接查看画布里等待回应的会话，按 `q` 从只读页返回。点「连接来源」接入 Linear 指派给我的未关闭 Issue、Outlook 某个文件夹的标旗邮件或飞书任务中心「我负责的」。各来源独立授权，只读同步。按 `a` 也可以直接粘贴要跟进的内容。
3. `j` / `k` 选事项，`l` 看依据，`Enter` 进入下一步，`s` 稍后看，`/` 搜索全部资料。按 `g` 核对要交给 Codex 的摘要，可以取消勾选、说明偏好再同意整理。使用默认登录，跳过 CLI 用户配置，可能消耗模型额度。随时可以停下或恢复本地排序。
4. 选「交给 Agent」或「接续」。在确认页核对原文、目标工作区和会话。最多可附加 5 条资料，AI 建议要先核对采用才会加入说明。带项目代号的事项可点「记住此项目的目录」。接续会检查原卡片、Agent、工作区和可用的会话 ID。按 `⌘Enter` 预览。
5. 默认「保存草稿并关联」。点「复制并打开会话」前先确认允许替换剪贴板。确认终端适合输入再粘贴，自己发送。点终端顶部的流程标签回到工作台，选「我已发送」。完成后填写实际交付与验证结果。复审同样由你发送、记录结论。忙碌或等待授权的会话不会被自动输入。
6. 要自动跑两段，选新建 Codex 会话，启用「使用 Codex 自动执行」，保留独立复审。先核对发送内容、Git 版本、目录与费用提示，再授权。建议勾选独立工作树，尤其当原目录已有改动时。复审完成后由你验收或退回修改。

使用 `Space P` 可直接创建一个独立的派生插件，或试用从本地文件取任务的 Team Triage。详见 [插件与数据源开发指南](plugins/README.md)。

在画布按 `Enter` 可只读查看派发卡片。尚未启动的会话显示任务快照，已有记录时优先显示终端或本地对话。按 `q` 返回，按 `i` 请求交互。自动执行中或原会话身份对不上时会打开流程说明，不会另开一个会话。

`:resume all` 会跳过未启动的派发草稿和需要核对的卡片。自动执行独立于 tmux，`:shutdown` 只停止终端。要停止自动流程，请点画布上的流程标签，在工作台确认停止。

本地归档与验收只对相应版本生效。后续同步发现同一任务有新版本时，它会回到待派发。点「对照版本」并排查看上次验收的内容和最新要求。仅更新了来源时间戳也可能触发提醒。

### 执行和数据边界

- 本地会话需要已安装的 CLI。运行中的卡片按原 tmux 会话接回。已退出进程只有能核实原会话的 Codex、Claude、Droid 才允许在派发流程内接续。无法确定 ID 时保留草稿。Pi 和自定义 Agent 可新建或关联正在运行的终端。
- 自动模式需要支持 `exec --json` 和回执格式的 Codex CLI，已用 `0.180.0` 验证。任务原文会发给本机 CLI 配置的模型。自动复审还会发送本次差异与验证记录。请先确认数据可发送、仓库和 CLI 配置可信。应用运行期间保持开启，每个自动会话有一小时上限。关闭或崩溃后需核对已有进程和改动，不能据此推断任务已停止或交付。
- 直接执行要求独占且干净的 Git 仓库根目录。独立工作树从已提交的 HEAD 新建本地 `vim-canvas/<任务短 ID>` 分支和 `~/.vim-canvas/worktrees/<任务短 ID>` 目录，不带入未提交文件或未跟踪依赖。流程页可在访达中打开目录。停止、验收、停用插件都会保留它。宿主不代替你提交、合并、推送或删除工作树。
- 自动复审核对来源版本和冻结的代码差异。一轮结束、提示符或进程退出都不能单独算交付。原文变化、缺失、授权过期、差异过大或有异常时请查看暂停原因。复审需修改时可退回原开发卡片，只生成草稿。复审未通过时人工验收需写明依据。
- `station.sqlite3` 在应用数据目录保存任务缓存、派发快照、验收记录和冻结差异，未加密。令牌默认只放内存，可选 macOS 钥匙串。断开连接清除该来源同步缓存和授权，历史派发记录和会话仍保留。不要同时运行共用同一数据目录的其他版本。用 `VIM_CANVAS_HOME` 和 `VIM_CANVAS_SOCKET` 隔离布局、任务库及 tmux 时，CLI 的账号和会话目录仍取决于登录环境。

## 会话共识 Markdown

`Space o` 创建的便签只在布局中保存，可用于临时记录。`Space d` 创建的共识有独立的 Markdown 文件。选中共识后按 `Enter` 只读查看已保存内容，`/` 搜索，`q` 返回，`e` 进入 nvim。两种卡都能移动和分组。共识卡不会作为 Agent 收到批量草稿。

同一工作区内，一张共识卡可以连到多个会话，一个会话也可以连接多份共识。新建时没有任何连线。

1. 在工作区点 **＋ 共识** 或按 `<Space>d`。应用在项目目录中启动你自己的 `nvim`，打开一份独立的 Markdown 文件，沿用你的配置和插件。也可以输入 `:md 订单约定` 预填第一行标题。
2. 在 nvim 中用 `:w` 保存，`:wq` 退出。按 `⌘;` 可以暂回画布，稍后按 `e` 接回原缓冲区。画布取首个非空行作为标题，预览随后几行。只有保存过的内容会提供给会话。
3. 把共识卡的 **连接会话** 拖到目标会话卡，或反向拖动。也可以点连线按钮、按 `<Space>l`，用 `j` / `k` 选目标，空格或 Enter 切换，Esc 返回。对已连接的两张卡再次拖线就会断开，拖动中按 Esc 可取消。
4. 连线保存后，在会话里**下一次提问**时读取最新文件。编辑不打断当前任务，也不会自行发消息。连线面板和会话顶部会提示等待保存、首次信任、下次提问生效或已提供给 CLI。后者代表本地 hook 已输出该版本，无法保证模型一定会遵守。
5. `dd` 收起卡片。若涉及共识，请先核对断开的连线数量，然后按 `y` 确认。收起共识会保留文件和已打开的 nvim。按 `u` 可连同原连线一起恢复，`⌃r` 重做。从侧栏历史手动放回后需要重新连接。停掉所有进程前请先保存草稿。

文件默认保存在 `~/.vim-canvas/consensus/<工作区名>-<路径标识>/md-<UUID>.md`。设置了 `VIM_CANVAS_HOME` 时跟随应用数据目录。改标题或移动卡片不改文件名。点击卡片底部的保存状态或用 `:mdpath` 查看路径。找不到 nvim 时文件仍保留，安装后按 `e` 重试。文件丢失时，按提示把它恢复到原位置，也可以直接断开。应用不会向项目写入公共指令文件。

**生效范围**

- Claude Code、Droid、Codex 使用 `UserPromptSubmit`，Pi 使用 `before_agent_start`。连线绑定画布中的会话卡 ID，每次启动再核对当前进程。工作台自动执行的独立进程不读取画布连线。旧版已在运行的进程若显示 `需 :restart`，等手头任务完成后选中会话再重启。自定义 CLI 暂不支持。
- Codex 启动时可能先显示 `Hooks need review`。选择 `Review hooks`，在 `UserPromptSubmit` 中核对应用数据目录下的 `hooks/vc-consensus.sh`，按 `t` 单独信任。也可稍后输入 `/hooks`。跳过或禁用 hook 时不会提供共识。应用不代为授信。
- 每次最多直接附加 6,000 个正文字符，短文档剩余的额度由长文档使用。节选会带一个按当前连线重新校验的全文读取命令，执行还要遵循该 CLI 的工具权限。
- 断开后，后续提问不再附加这份文件，原有全文命令也会失效。若所有共识都失效，曾收到共识的会话下次提问会收到一次不含文档内容的失效提示。CLI 仍可能保留或重发历史消息。连线只控制应用主动提供的上下文，无法阻止拥有本机文件权限的程序直接读取目录。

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
| Codex | `resume ID` | 支持时使用 `--no-daemon`。共识使用独立的提问 hook。按 tmux 进程或 npm 启动器的直属 Codex 进程打开的记录核对身份，再增量读取 JSONL |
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
npm test
npm run build
(cd src-tauri && cargo test --locked --features e2e)
node plugins/check.mjs plugins/examples/triage.json plugins/examples/focus.json plugins/examples/personal.json --feed plugins/examples/triage.feed.json

# macOS 原生验收，需要 Python 3、tmux 和 nvim。临时 HOME 与独立 socket，
# 使用本机 nvim 和离线会话替身，不调用线上模型。测试构建只用于本机验证。
(cd src-tauri && cargo build --release --features e2e,tauri/custom-protocol)
python3 test/consensus_e2e.py
```

在 `app/` 下运行接入测试，需要 macOS、tmux、Python 3.9+ 以及上述构建环境。使用临时 HOME、独立 tmux 服务、空白项目和带 `e2e` 功能的测试构建。

```sh
npm run test:agents                 # 可重复的本地 CLI 测试程序，覆盖异常、并发、退出和恢复
npm run test:agents -- --installed  # 额外调用 PATH 中的 claude、codex、pi、droid
```

`--installed` 用本地回环 HTTP 服务模拟三家的模型响应，验证多轮交互、中断、401、再次成功、重开应用和停止服务后的恢复。支持 `StopFailure` 的 Claude Code 还会收到连续两次交互式提问。旧版核对屏幕中的 401 和本轮状态。Droid 只验证未登录页面，不登录或向它发送提示词。新版本的 CLI 可能更改引导、终端文案或协议。`--binary 文件` 可复用已构建的测试程序，`--artifacts 路径` 可保存截图。测试会显示原生窗口，结束时只清理本次创建的服务。

只读浏览测试需要 tmux、nvim 和 yazi。工作台自动流程测试需要 Codex CLI。在 macOS 上测试原生 WebView、独立 tmux、重启恢复和真实 CLI。请在项目根目录的 `.e2e/runs/` 放置包含 `*` 的 `.gitignore`，然后在 `app/` 下运行。测试使用独立目录及回环地址上的确定性模型响应，无需真实令牌。只有测试构建启用脚本入口。

```sh
npm run tauri build -- --debug --features e2e --no-bundle
node test/reader.e2e.mjs src-tauri/target/debug/vim-canvas ../.e2e/runs/reader
bash test/native/work-station.sh ../.e2e/runs
node test/native/today.mjs ../.e2e/runs
node test/native/codex-workflow.mjs ../.e2e/runs
VC_TEST_ISOLATED=1 node test/native/codex-workflow.mjs ../.e2e/runs
VC_TEST_ISOLATED=1 VC_TEST_CHANGES=1 node test/native/codex-workflow.mjs ../.e2e/runs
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
