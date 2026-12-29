"""Desktop preview via real tmux, including an agent with no log or document UI.

Pass --installed to also exercise local Claude Code and Pi with a loopback provider.
"""
import argparse
import json
import os
import shlex
import shutil
import tempfile
from pathlib import Path

from run import APP, HERE, Desktop, script

AGENTS = ["helper", "claude", "pi", "codex", "grok", "droid"]


def pages(cwd, agent):
    first = cwd / ".report" / agent / "index.html"
    first.parent.mkdir(parents=True)
    (cwd / (agent + ".htm")).write_text("<title>Notes</title><h1>Notes</h1>")
    first.write_text("""<!doctype html><meta charset="utf-8"><title>Release report</title>
<style>
body{background:#f4f6fa;color:#21324b;padding:clamp(12px,4vw,48px);font:15px/1.65 system-ui}
main{max-width:840px;margin:auto}h1{font-size:28px;letter-spacing:-1px;margin:8px 0}
small{font-size:12px;color:#207365;font-weight:bold;letter-spacing:1px}
section{border:1px solid #dae3ec;background:white;padding:14px 18px;border-radius:12px;margin:14px 0}
em{color:#207365;float:right;font-style:normal}button{padding:9px 14px;border:0;background:#304aa1;color:white;border-radius:8px}
</style>
<main><small>ATLAS &nbsp; / &nbsp; RELEASE NOTES</small>
<h1>发布检查</h1><p>""" + agent + """ · 本地验收示例</p>
<section><em>通过</em>桌面应用</section><section><em>通过</em>移动端布局</section>
<button hidden onclick="this.textContent='已查看'">查看详情</button>
<script>
document.querySelector('button').hidden=false;
parent.postMessage({test:'interactive',ipc:!!window.__TAURI_INTERNALS__},'*');
</script></main>""")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("artifacts", type=Path)
    parser.add_argument("--installed", action="store_true")
    args = parser.parse_args()
    out = args.artifacts.resolve()
    out.mkdir(exist_ok=True, parents=True)
    binary = APP / os.getenv("VC_TEST_BINARY", "src-tauri/target/debug/vim-canvas")
    assert b"VIM_CANVAS_E2E" in binary.read_bytes(), "requires an e2e build"
    with tempfile.TemporaryDirectory(prefix="vc-agent-html-") as temporary:
        home = Path(temporary).resolve()
        server, env = None, {}
        if args.installed:
            import provider
            cwd = home / "工程 with spaces"
            cwd.mkdir()
            server, env = provider.setup(home, cwd)
            provider.TEXT = "REVIEW_OK · [发布检查](.report/atlas/index.html)"
        app = Desktop(home, binary, str(out), env)
        try:
            (app.data / "state.json").write_text(json.dumps({
                "workspaces": [{"path": str(app.cwd), "name": "Atlas", "color": "#a6e3a1"}],
                "ws": str(app.cwd), "language": "zh-CN", "alpha": 4,
                "appearance": {"fixed": "catppuccin-mocha", "system": False},
            }))
            if args.installed:
                pages(app.cwd, "atlas")
                commands = {
                    "claude": ["--tools", "AskUserQuestion"],
                    "pi": ["--no-approve", "--no-extensions", "--no-skills", "--no-mcp",
                           "--no-tools", "--no-context-files", "--provider", "fixture", "--model", "fixture-model"],
                }
                for agent, flags in commands.items():
                    exe = shutil.which(agent)
                    assert exe
                    script(app.bin / agent, "exec " + shlex.join([exe, *flags]) + ' "$@"')
                app.config["installed"] = True
            else:
                for agent in AGENTS:
                    pages(app.cwd, agent)
                    # Deliberately no log, link protocol or agent preview support.
                    script(app.bin / agent, r"""
case "${1-}" in
  --version) echo '2.1.311 (Claude Code)'; exit 0 ;;
  --help) echo '--no-daemon'; exit 0 ;;
esac
printf '\033[1;35m%s\033[0m    Atlas\n\n' "$VC_AGENT"
printf '  发布检查完成，结果保存在\n\n'
printf '  报告： .report/%s/index.html\n  备注： [Notes](%s.htm)\n' "$VC_AGENT" "$VC_AGENT"
printf '  https://example.invalid/unlinked.html\n\n  > '
while IFS= read -r line; do
  printf 'received %s\n' "$line"
  if [ "$line" = titles ]; then
    printf '  \033[34;4m同名报告\033[0m   \033[34;4m新的页面\033[0m\n'
    printf '  [同名报告](helper.htm) [同名报告](./.report/helper/index.html) [新的页面](more.html)\n'
  fi
done
""")
                (app.cwd / "unlinked.html").write_text("must never appear")
                (app.cwd / "more.html").write_text("<h1>Next page</h1>")
                app.config["agents"] = AGENTS
            source = (HERE / "preview.js").read_text() + "\n" + (HERE / "agent_html.js").read_text()
            app.run(1, source, timeout=130)
            if server:
                assert all((route, 200) in server.calls for route in ("messages", "completions"))
        finally:
            app.cleanup()
            if server:
                server.shutdown()
                server.server_close()


if __name__ == "__main__":
    main()
