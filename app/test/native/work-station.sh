#!/bin/bash
# Run after npm run tauri build -- --debug --features e2e --no-bundle.
# A self-contained checkout, fake terminal and private tmux server. No network,
# inbox, system clipboard, real coding agent or regular app data is used.
set -eu
cd "$(dirname "$0")/../.."
bin="$PWD/src-tauri/target/debug/vim-canvas"
test -x "$bin" || { echo "Build the e2e binary first"; exit 1; }
out="${1:-${TMPDIR:-/tmp}}"
mkdir -p "$out"
export VIM_CANVAS_HOME="$(mktemp -d "$out/station.XXXXXXXX")"
export VIM_CANVAS_SOCKET="vc-test-$(basename "$VIM_CANVAS_HOME" | tr -d .)"
export VIM_CANVAS_E2E="$PWD/test/native/work-station.js"
echo "$VIM_CANVAS_HOME"
mkdir "$VIM_CANVAS_HOME/checkout" "$VIM_CANVAS_HOME/storefront"
cat > "$VIM_CANVAS_HOME/agents.json" <<'EOF'
[{"id":"fixture","key":"f","command":["/bin/sh","-c","printf 'local fixture ready\\n'; cat"]}]
EOF
node --input-type=module <<'EOF'
import {realpathSync, writeFileSync} from 'node:fs';
const home=realpathSync(process.env.VIM_CANVAS_HOME);
const workspaces=['checkout','storefront'].map((name,i)=>({path:home+'/'+name,name,color:['#78dce8','#ab9df2'][i]}));
writeFileSync(home+'/state.json',JSON.stringify({workspaces,ws:workspaces[0].path,alpha:3}));
EOF
pid=
finish() {
  if test -n "$pid"; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; pid=; fi
}
cleanup() {
  finish
  tmux -L "$VIM_CANVAS_SOCKET" kill-server 2>/dev/null || true
}
trap cleanup EXIT
for pass in first restart; do
  "$bin" >> "$VIM_CANVAS_HOME/process.log" 2>&1 &
  pid=$!
  log="$VIM_CANVAS_HOME/e2e.log"
  for n in {1..500}; do
    if grep -qE "^FAIL|^PASS $pass" "$log" 2>/dev/null; then break; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep .2
  done
  if ! grep -q "^PASS $pass" "$log" 2>/dev/null; then
    tail -24 "$log" || true
    tail -12 "$VIM_CANVAS_HOME/process.log"
    exit 1
  fi
  finish
done
cat "$log"
