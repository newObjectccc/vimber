# Themes in Vimber

[简体中文](THEMES.zh-CN.md) · [Desktop guide](README.md)

Open **Theme** in the bottom bar or press `Space C` on the canvas, in the sidebar or inside a plugin. From a terminal use `⌘⇧,`. `Space T` selects a template and `Space t` adjusts opacity.

- Use `j/k` or the arrows to preview, `/` to search by name, `Enter` or double-click to apply and `Esc` to cancel all preview changes. Press `Tab` and Space to toggle a checkbox.
- Enable **Follow system** to choose light and dark schemes separately. Move between them with `h/l` or the left and right arrows. Inside search those arrows move the caret. Both choices are saved, starting with Catppuccin Latte for light mode and Tokyo Night Moon for dark mode. This option controls appearance only. **Settings → Language** is independent.
- `:colorscheme` opens the list. `:colo gruvbox-light` selects light Gruvbox, `:colo classic` restores Vimber Classic and `:colo config` returns to your configuration. Your light and dark choices remain available.

## Included palettes

| Source and revision | Dark IDs | Light IDs |
| --- | --- | --- |
| [Tokyo Night](https://github.com/folke/tokyonight.nvim/tree/cdc07ac78467a233fd62c493de29a17e0cf2b2b6) | `tokyonight-moon`, `tokyonight-night`, `tokyonight-storm` | `tokyonight-day` |
| [Catppuccin](https://github.com/catppuccin/nvim/tree/edefef779ab08ce1a4a404713e3012b0d202bd35) | `catppuccin-mocha`, `catppuccin-macchiato`, `catppuccin-frappe` | `catppuccin-latte` |
| [Gruvbox](https://github.com/ellisonleao/gruvbox.nvim/tree/154eb5ff5b96d0641307113fa385eaf0d36d9796) | `gruvbox-dark` | `gruvbox-light` |
| [Everforest](https://github.com/sainnhe/everforest/tree/484dd560dccb2d2842685c441ad2b54a54ffef1b) | `everforest-dark` | `everforest-light` |

A family name alone selects its first dark variant. Vimber uses Neovim Normal, Visual, cursor and 16 terminal colors. The app adjusts contrast for small labels, warnings and buttons. On translucent light themes the reading area gets a backing layer. [Palette data](src/themes/palettes.json) and [licenses](public/theme-licenses.txt) ship with Vimber for offline use.

## New Neovim processes

Optionally enable the setting to match Neovim themes. When starting a project editor, shared Markdown, draft or configuration editor, Vimber runs [`:colorscheme`](https://neovim.io/doc/user/syntax/#%3Acolorscheme) after the user's configuration. [lazy.nvim](https://lazy.folke.io/spec/lazy_loading) can load configured themes on demand. Gruvbox and Everforest select light or dark via `background`.

This setting starts off and applies only to the included schemes above. Vimber leaves `init.lua`, plugin installation and running editors alone. Missing themes keep the editor's current colors. Reattaching a tmux pane does not reapply a scheme. Editor-side changes remain local to that process. Plugin versions and user highlights can affect the result.

## Personal colors

Vimber reads `~/.vim-canvas/config` and its kitty palette. Active entries in `~/.vim-canvas/appearance.conf` take precedence. Press `⌘,` to search settings and edit `keymaps.conf` to remap the picker. Fonts, opacity, blur and padding stay configured separately. Applying a scheme clears temporary `:set` color overrides. Cancelling preserves them. Inspect the active source with `:set`.

To try your own palette, create `~/.vim-canvas/themes/Ocean.conf` and reopen the picker. Choose **Ocean** or enter `:colo file:Ocean`.

```conf
background #182838
foreground #fafafe
cursor #90dacb
selection_background #35586c
color6 #88bbbb
```

Choose distinct `foreground` and `background` values. Theme files supply colors only. Includes, fonts, opacity and editor commands are ignored. Missing ANSI colors use defaults of the same brightness. Vimber reads up to 64 ordinary `.conf` files of at most 32 KiB each and skips hidden files and symlinks. `VIM_CANVAS_HOME` relocates configuration, themes and layout. A missing saved theme falls back to available settings.
