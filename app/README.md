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

应用里按 `?` 看全部。

| 按键 | 作用 |
|---|---|
| `:add ~/项目`（或直接 `:~/项目`） | 添加项目目录。边输边列出子文件夹，`⌃n` `⌃p` 选择，`Tab` 进入，`⌃w` 上一级，`Enter` 添加 |
| `o` | 新建会话并选择 agent |
| `h j k l` / `i` | 切换卡片 / 进会话 |
| `⌘i` `⌘e` `⌘y` | 会话里切 agent / nvim / yazi |
| `⌘;` | 回画布 |
| `⇧Enter` | agent 输入框换行 |
| `H J K L` / `dd` / `u` | 移动卡片 / 收起 / 撤销 |
| `:shutdown` | 停掉所有托管进程 |
| `:fps` / 状态栏 FPS 按钮 | 帧率和最慢帧显示开关 |

## 会话怎么托管

- 进程跑在独立的 tmux 服务里（`tmux -L vimcanvas`），退出应用后继续运行。你自己的 tmux 和 `~/.tmux.conf` 不受影响。
- 电脑重启后按 `i` 接回原对话（claude `--resume`、droid `--resume`、pi `--session-id`、codex `resume`）。
- 状态来自各 agent 的 hooks（只通过启动参数注入，不改全局配置）；codex 没有 hooks，读它的会话记录和屏幕。
- 数据在 `~/.vim-canvas/`。

## 其他 agent

在 `~/.vim-canvas/agents.json` 里加。`{id}` 会替换成会话 ID，`resume` 为空时不支持接回。没有 hooks 的 agent 按屏幕是否在变化判断状态。

```json
[{ "id": "aider", "key": "a", "command": ["aider"], "resume": [] }]
```

## 测试

```sh
npm test                      # 状态识别和布局规则
cd src-tauri && cargo test    # codex 会话记录解析、目录补全
```
