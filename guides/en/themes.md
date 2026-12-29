# Twelve looks, one workspace

Try a palette on the same six sessions. Compare the waiting badge, terminal text and selected card. The demo uses an opaque window. Your background and terminal settings can change the result.

<a id="switch"></a>

## Switch in Vimber

Press `Space C` on the canvas or `⌘⇧,` from a terminal. Filter with `/`, then use `j` and `k` to preview. Press `Enter` to keep a theme or `Esc` to undo the entire preview. Type `:colorscheme` to reopen the list.

![The Vimber picker previews the application and terminal colors together.](../../docs/media/picker.webp)

<a id="system"></a>

## Follow your Mac

In the picker, enable **Follow system**. Use `h` and `l` outside the search field to select light and dark slots. Set both, then press `Enter`. Your Mac’s current appearance determines which one is active. The initial pair is Catppuccin Latte and Tokyo Night Moon.

<a id="nvim"></a>

## Match Neovim

Enable the option for newly opened Neovim sessions if you already have the corresponding theme installed in Neovim. The choice takes effect after your editor configuration loads. Existing editors stay as they are. ANSI colors follow Vimber but a CLI may draw its own true colors.

<a id="reset"></a>

## Return to your files

Use `:colo classic` to return to Vimber Classic. To restore your personal [kitty-style values](settings.md#colors), use the following command.

```vim
:colo config
```

The palettes come from Tokyo Night, Catppuccin, Gruvbox and Everforest. The [local license notices](../../docs/assets/theme-licenses.txt) and [upstream versions](https://github.com/newObjectccc/vimber/blob/main/app/THEMES.md) document their origins.
