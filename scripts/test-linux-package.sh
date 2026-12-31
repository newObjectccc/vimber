#!/bin/bash
# Exercise the installed binary without test-only IPC, existing project data,
# a real agent, the user's display or their tmux server. Use a clean test VM.
set -euo pipefail
[[ $EUID != 0 ]] || { echo 'Run as a non-root test user.' >&2; exit 1; }
if [[ ${1:-} != --isolated ]]; then
  [[ $# == 2 && -x $1 && ! -e $2 ]] || { echo 'Usage: test-linux-package.sh /usr/bin/vimber <new-screenshot-folder>' >&2; exit 1; }
  mkdir -m 700 "$2"
  exec env -i PATH=/usr/local/bin:/usr/bin:/bin USER="$(id -un)" HOME="$(mktemp -d)" LANG=C.UTF-8 \
    SHELL=/bin/bash LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11 \
    xvfb-run -a -s '-screen 0 1600x1000x24' dbus-run-session -- /bin/bash "$0" --isolated "$(realpath "$1")" "$(realpath "$2")"
fi
app=$2
screens=$3
[[ $HOME == /tmp/tmp.* && $(stat -c %u "$HOME") == "$UID" && ! -L $HOME ]]
cd "$HOME"
# GTK's SVG icon loader needs user namespaces which may be unavailable
# inside a test container. Use the distro's PNG icons in this private profile.
if [[ -f /usr/share/icons/AdwaitaLegacy/index.theme ]] &&
   ! unshare --user --map-root-user true 2>/dev/null; then
  mkdir -p .config/gtk-3.0
  printf '%s\n' '[Settings]' 'gtk-icon-theme-name=AdwaitaLegacy' >.config/gtk-3.0/settings.ini
fi
export VIM_CANVAS_HOME="$HOME/vimber" VIM_CANVAS_SOCKET="qa-vimber-$$"
mkdir -p "$HOME/.local/bin" "$HOME/My Project"
printf '%s\n' 'export PATH="$HOME/.local/bin:/usr/bin:/bin"' >.bash_profile
printf '%s\n' '#!/bin/sh' 'echo "Vimber package test"' 'exec /bin/cat' >.local/bin/pi
chmod +x .local/bin/pi
cleanup() {
  if [[ -n ${child:-} ]]; then kill "$child" 2>/dev/null || :; fi
  tmux -L "$VIM_CANVAS_SOCKET" kill-server 2>/dev/null || :
  # Leave the isolated profile and screenshots available for inspection.
  echo "Isolated test home: $HOME"
}
trap cleanup EXIT
if command -v openbox >/dev/null; then openbox >wm.log 2>&1 & fi
wait_window() {
  # During a restart the window manager can discard an old X11 window
  # between xdotool's tree query and its name lookup (BadWindow).
  local id
  for ((n=0; n<$2*4; n++)); do
    kill -0 "$child" 2>/dev/null || break
    id=$(xdotool search --onlyvisible --limit 1 --name "$1" 2>/dev/null || :)
    if [[ -n $id ]] && timeout 2 xdotool windowfocus --sync "$id" 2>/dev/null; then
      echo "$id"
      return
    fi
    sleep .25
  done
  echo "Could not focus $1" >&2
  return 1
}
launch() {
  "$app" >"$screens/$1.log" 2>&1 & child=$!
  win=$(wait_window '^Vimber$' 30)
  # The native window exists before WebKit paints, especially under emulation.
  # A saved state.json alone says nothing about the second process being ready.
  # The default theme turns the bottom-left NORMAL badge cyan once the
  # keyboard is ready. The grey Loading frame must not receive our first key.
  local ready=
  for i in {1..45}; do
    shot loading
    if [[ -f $VIM_CANVAS_HOME/state.json && $(identify -format '%[fx:p{3,h-47}.r<.65&&p{3,h-47}.g>.65&&p{3,h-47}.b>.65]' "$screens/loading.png") == 1 ]]; then
      ready=1
      break
    fi
    sleep .5
  done
  [[ $ready ]] || { echo 'Timed out waiting for NORMAL mode'; exit 1; }
  sleep 1
  xdotool windowfocus --sync "$win"
}
shot() { import -window "$win" "$screens/$1.png"; }
wait_output() {
  # A connected tmux client can precede WebKit's first rendered text. In
  # this fixed-size test view a blank terminal and its cursor use <=2 colors.
  for i in {1..60}; do
    shot "$1"
    if (( $(identify -crop 505x150+270+70 -format '%k' "$screens/$1.png") > 10 )); then return; fi
    if [[ $i == 12 ]]; then
      tmux -L "$VIM_CANVAS_SOCKET" list-clients
      tmux -L "$VIM_CANVAS_SOCKET" capture-pane -p -S - | sed '/^$/d'
    fi
    sleep .5
  done
  echo "No text painted in $1" >&2
  exit 1
}
pane() { tmux -L "$VIM_CANVAS_SOCKET" list-panes -a -F '#{pane_pid} #{pane_current_path}' 2>/dev/null || :; }
press() { xdotool key --clearmodifiers --delay 80 "$@"; sleep .7; }
launch first
shot welcome
press Tab Tab
press Return
picker=$(wait_window '^Choose project folder$' 15)
import -window "$picker" "$screens/chooser.png"
press Escape
xdotool windowfocus --sync "$win"
press shift+semicolon
shot command
xdotool type --delay 50 'add ~/My Project'
sleep .5
shot path
press Return
sleep 1
shot project
press o
shot picker
press Return
for i in {1..80}; do [[ -n $(pane) ]] && break; sleep .25; done
first=$(pane)
wait_output first
[[ $first == *" $HOME/My Project" && $first != *$'\n'* ]] || { echo "Unexpected pane: $first"; exit 1; }
tmux -L "$VIM_CANVAS_SOCKET" capture-pane -p -S - | grep 'Vimber package test'
xdotool type --delay 75 'Running a Linux session'
press Return
shot output
tmux -L "$VIM_CANVAS_SOCKET" capture-pane -p -S - | grep 'Running a Linux session'
sleep 1
kill "$child"
wait "$child" || :
child=
launch resume
shot restored
press i
for i in {1..40}; do
  attached=$(tmux -L "$VIM_CANVAS_SOCKET" list-panes -a -F '#{session_attached}' || :)
  [[ $attached == 1 ]] && break
  sleep .25
done
wait_output resume
echo "After reopening: $(pane), attached=$attached"
[[ $(pane) == "$first" && $attached == 1 ]]
press ctrl+alt+semicolon
press ctrl+alt+k
shot search
[[ $(identify -format '%[fx:p{3,h-47}.g<.7&&p{3,h-47}.b<.74]' "$screens/search.png") == 1 ]]
echo "PASS package launch, folder chooser, terminal output, search and reattach to $first"
