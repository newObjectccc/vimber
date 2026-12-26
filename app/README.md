# vim-canvas

个人用的 agent 会话画布（macOS，Tauri v2）。左侧是项目目录，右侧可以摆放 claude / codex / droid / pi 会话和 Markdown 共识卡。可全程用 Vim 风格按键操作。

## 构建和运行

需要 `tmux`、Node 22+、Rust（`brew install tmux rustup && rustup default stable`），agent CLI 在登录 shell 的 PATH 里。

```sh
cd app
npm install
PATH="/opt/homebrew/opt/rustup/bin:$PATH" npx tauri build
open src-tauri/target/release/bundle/macos/vim-canvas.app
```

## 常用按键

应用里按 `?` 看全部。

| 按键 | 作用 |
|---|---|
| `:add ~/项目`（或直接 `:~/项目`） | 添加项目目录。边输边列出子文件夹，`⌃n` `⌃p` 选择，`Tab` 进入，`⌃w` 上一级，`Enter` 添加 |
| `o` | 新建会话并选择 agent |
| `<Space>d` / `:md [标题]` | 新建会话共识 Markdown，自动用 nvim 打开 |
| `<Space>l` / `gl` / `:link` | 从共识或会话两端管理连线，`:unlink` 只列出已连接项 |
| `e` / `:mdpath` | 在共识卡上继续编辑 / 选中文件路径，按 ⌘C 复制 |
| `h j k l` / `i` | 切换卡片 / 进会话 |
| `⌘i` `⌘e` `⌘y` | 会话里切 agent / nvim / yazi |
| `⌘;` | 回画布 |
| `⇧Enter` | agent 输入框换行 |
| `H J K L` / `dd` / `u` | 移动卡片 / 收起 / 撤销 |
| `:shutdown` | 停掉所有托管进程 |
| `:fps` / 状态栏 FPS 按钮 | 帧率和最慢帧显示开关 |
| `<Space>,` / `:set` | 编辑外观配置 / 临时改外观 |

## 会话共识 Markdown

同一工作区内，一张共识卡可以连到多个会话，一个会话也可以连接多份共识。新建时没有任何连线。

1. 在工作区点 **＋ 共识** 或按 `<Space>d`。应用在项目目录中启动你自己的 `nvim`，打开一份独立的 Markdown 文件，沿用你的配置和插件。也可以输入 `:md 订单约定` 预填第一行标题。
2. 在 nvim 中用 `:w` 保存，`:wq` 退出。按 `⌘;` 可以暂回画布，稍后按 `e` 接回原缓冲区。画布取首个非空行作为标题，预览随后几行。只有保存过的内容会提供给会话。
3. 把共识卡的 **连接会话** 拖到目标会话卡，或反向拖动。也可以点连线按钮、按 `<Space>l`，用 `j` / `k` 选目标，空格或 Enter 切换，Esc 返回。对已连接的两张卡再次拖线就会断开，拖动中按 Esc 可取消。
4. 连线保存后，在会话里**下一次提问**时读取最新文件。编辑不打断当前任务，也不会自行发消息。连线面板和会话顶部会提示等待保存、首次信任、下次提问生效或已提供给 CLI。后者代表本地 hook 已输出该版本，无法保证模型一定会遵守。
5. `dd` 收起卡片并断开相关连线。收起共识会保留文件和已打开的 nvim。按 `u` 可连同原连线一起恢复，`⌃r` 重做。从侧栏历史手动放回后需要重新连接。停掉所有进程前请先保存草稿。

文件默认保存在 `~/.vim-canvas/consensus/<工作区名>-<路径标识>/md-<UUID>.md`。设置了 `VIM_CANVAS_HOME` 时跟随应用数据目录。改标题或移动卡片不改文件名。点击卡片底部的保存状态或用 `:mdpath` 查看路径。找不到 nvim 时文件仍保留，安装后按 `e` 重试。文件丢失时，按提示把它恢复到原位置，也可以直接断开。应用不会向项目写入公共指令文件。

**生效范围**

- Claude Code、Droid、Codex 使用 `UserPromptSubmit`，Pi 使用 `before_agent_start`。连线绑定画布中的会话卡 ID。旧版已在运行的进程若显示 `需 :restart`，等手头任务完成后选中会话再重启。自定义 CLI 暂不支持。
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
- 电脑重启后按 `i` 接回原对话（claude `--resume`、droid `--resume`、pi `--session-id`、codex `resume`）。
- 状态来自各 agent 的 hooks（通过启动参数注入）。Codex 的状态仍从会话记录和屏幕读取，共识用独立的提示 hook。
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
npm test                         # 状态、布局、外观、连线与共识显示
(cd src-tauri && cargo test)     # 文件、工作区隔离、按会话读取、历史失效提示等

# macOS 原生验收，需要 Python 3、tmux 和 nvim。临时 HOME 与独立 socket，
# 使用本机 nvim 和离线会话替身，不调用线上模型。测试构建只用于本机验证。
npm run build
(cd src-tauri && cargo build --release --features e2e,tauri/custom-protocol)
python3 test/consensus_e2e.py
```
