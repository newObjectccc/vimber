#!/bin/bash
# Run after npm run tauri build -- --debug --features e2e --no-bundle.
# A self-contained checkout, fake terminal and private tmux server. No network,
# inbox, system clipboard, real coding agent or regular app data is used.
set -eu
cd "$(dirname "$0")/../.."
bin="${VC_TEST_BINARY:-$PWD/src-tauri/target/debug/vim-canvas}"
test -x "$bin" || { echo "Build the e2e binary first"; exit 1; }
out="${1:-${TMPDIR:-/tmp}}"
mkdir -p "$out"
export VIM_CANVAS_HOME="$(mktemp -d "$out/station.XXXXXXXX")"
export VIM_CANVAS_SOCKET="vc-test-$(basename "$VIM_CANVAS_HOME" | tr -d .)"
export VIM_CANVAS_E2E="$PWD/test/native/work-station.js"
echo "$VIM_CANVAS_HOME"
mkdir "$VIM_CANVAS_HOME/checkout" "$VIM_CANVAS_HOME/storefront" "$VIM_CANVAS_HOME/plugins"
# The default Linear view has its own paired-session native test. Keep the
# complete v1 brief regression on a real, independent derived plugin.
cat > "$VIM_CANVAS_HOME/plugins/daily.json" <<'EOF'
{"extends":"work-station@0.1","id":"daily","version":"1.0","command":"daily","view":{"title":"Daily","kind":"dailyBrief"},"keys":{"open":"<Space>y"}}
EOF
cat > "$VIM_CANVAS_HOME/agents.json" <<'EOF'
[{"id":"fixture","key":"f","command":["/bin/sh","-c","printf 'local fixture ready\\n'; cat"]}]
EOF
# No state.json. First run must work before a project or account is configured.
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
