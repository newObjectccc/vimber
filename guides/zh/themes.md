# 一张画布，十二种配色

用同样的六张卡片，对比待处理标记、终端文字和选框。示例窗口完全不透明，自己的背景和终端设置也会影响实际效果。

<a id="switch"></a>

## 在 Vimber 里换色

画布按 `Space C`，终端按 `⌘⇧,`。用 `/` 搜名字，按 `j` 和 `k` 实时预览。`Enter` 应用这一套，`Esc` 撤销整次预览。也能输入 `:colorscheme` 重新打开列表。

![Vimber 主题选择器同时预览界面与终端文字配色。](../../docs/media/picker.webp)

<a id="system"></a>

## 跟随 Mac 的深浅模式

勾选**跟随系统**，在搜索框外按 `h` 和 `l` 切换浅色与深色选项。分别挑好后按 `Enter` 一起保存。当前显示哪套由 Mac 的外观决定。初始组合为 Catppuccin Latte 和 Tokyo Night Moon。

<a id="nvim"></a>

## 让新开的 Neovim 跟随

如果 Neovim 里已经装了对应的配色插件，可以勾选「新开的 Neovim 跟随主题」。新编辑器载入个人配置后再尝试应用主题，现有编辑器保持不变。终端 ANSI 颜色会同步，各个 CLI 自己输出的真彩色仍由它们控制。

<a id="reset"></a>

## 切回个人配置

`:colo classic` 切回 Vimber 经典配色。要恢复自己的 [kitty 风格配置](settings.md#colors)，在画布输入以下命令。

```vim
:colo config
```

配色来自 Tokyo Night、Catppuccin、Gruvbox 和 Everforest。见[本地许可声明](../../docs/assets/theme-licenses.txt)与[上游版本记录](https://github.com/newObjectccc/vimber/blob/main/app/THEMES.md)。
