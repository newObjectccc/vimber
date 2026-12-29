# Vimber 主题

[English](THEMES.md)

从底栏点 **主题**，或在画布、侧栏及插件里按 `Space C`。在终端里也能用 `⌘⇧,`。原有的 `Space T` 仍然选择模板，`Space t` 仍然调透明度。

- 按 `j` / `k` 或上下方向键直接预览，按 `/` 搜名字，例如 `mocha`。按 `Enter` 或双击应用，`Esc` 放弃整个预览。`Tab` 可以移到复选框，用空格开关。
- 勾选 **跟随系统**，用 `h` / `l` 或左右方向键分别挑浅色与深色。搜索框里左右键仍然移动光标。两个选项一起保存，窗口显示系统当前外观对应的主题。首次默认浅色为 Catppuccin Latte，深色为 Tokyo Night Moon。
- 在 Vimber 命令行输入 `:colorscheme` 打开列表，`:colo gruvbox-light` 直接固定为浅色 Gruvbox。`:colo classic` 使用 Vimber 经典，`:colo config` 回到自己的配置文件。切回跟随系统时仍然记得原来的深浅色组合。

## 内置配色

| 取色来源与版本 | 深色主题 ID | 浅色主题 ID |
| --- | --- | --- |
| [Tokyo Night](https://github.com/folke/tokyonight.nvim/tree/cdc07ac78467a233fd62c493de29a17e0cf2b2b6) | `tokyonight-moon`、`tokyonight-night`、`tokyonight-storm` | `tokyonight-day` |
| [Catppuccin](https://github.com/catppuccin/nvim/tree/edefef779ab08ce1a4a404713e3012b0d202bd35) | `catppuccin-mocha`、`catppuccin-macchiato`、`catppuccin-frappe` | `catppuccin-latte` |
| [Gruvbox](https://github.com/ellisonleao/gruvbox.nvim/tree/154eb5ff5b96d0641307113fa385eaf0d36d9796) | `gruvbox-dark` | `gruvbox-light` |
| [Everforest](https://github.com/sainnhe/everforest/tree/484dd560dccb2d2842685c441ad2b54a54ffef1b) | `everforest-dark` | `everforest-light` |

只输入系列名会选择该系列表中的第一款深色主题。颜色取自 Neovim 的 Normal、Visual、光标和终端 16 色。Vimber 单独调整界面中小字、风险提示和按钮的对比度。浅色内置主题在半透明窗口上为阅读区域补一层随透明度变化的底色。应用内置了[配色数据](src/themes/palettes.json)与[许可声明](public/theme-licenses.txt)，无需联网或安装插件就能使用这些配色。

## 让新开的 Neovim 跟随

勾选 **新开的 Neovim 跟随主题** 并应用。此功能默认关闭。Vimber 启动项目编辑器、共识 Markdown、草稿或配置文件的新 Neovim 进程时，在用户配置加载后调用 [`:colorscheme`](https://neovim.io/doc/user/syntax/#%3Acolorscheme)。[lazy.nvim](https://lazy.folke.io/spec/lazy_loading) 可以按需加载已配置的主题插件。Gruvbox 和 Everforest 共用各自的主题名，再通过 `background` 区分深浅色。

只对上表内置配色生效。Vimber 不会安装插件、改写 `init.lua` 或向已有编辑器发送命令。未安装对应主题时保留编辑器原配色。已打开的 Neovim 保持原来的会话，重新接回同一个 tmux 窗格不会再次套用配色。插件版本和个人高亮设置可能让细节有所差异。在 Neovim 内手动换色仅影响该编辑器。

## 个人配色

首次启动继续沿用 `~/.vim-canvas/config` 及它引用的 kitty 配色，`~/.vim-canvas/appearance.conf` 中启用的设置有更高优先级。按 `⌘,` 搜索「主题」可核对默认值，在 `keymaps.conf` 中可改主题选择器的键位。选择内置主题后，字体、透明度、模糊和边距仍由原设置控制。应用新主题会清除本次运行中用 `:set` 临时试过的颜色，取消预览会保留。可用 `:set` 核对当前配置来源。

也可以把独立的 kitty 配色放进 `~/.vim-canvas/themes/`。例如保存为 `Ocean.conf`，重新打开主题列表，选择 **Ocean** 或输入 `:colo file:Ocean`。

```conf
background #182838
foreground #fafafe
cursor #90dacb
selection_background #35586c
color6 #88bbbb
```

每个文件至少需要不同的 `background` 和 `foreground`。只读颜色，不展开 `include`，也不读取字体、透明度或编辑器命令。缺失的 ANSI 色从同深浅的默认配色补齐。最多读取 64 个普通 `.conf` 文件，每个不超过 32 KiB，忽略隐藏文件和符号链接。设置了 `VIM_CANVAS_HOME` 时，配置、主题目录和布局文件都跟随该数据目录。保存的主题文件丢失时自动回到可用配置。
