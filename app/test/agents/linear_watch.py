"""WKWebView, real Codex and isolated tmux. Loopback replies for interactive and read-only
Codex sessions keep the test independent of credentials and Linear."""
import argparse
import json
from pathlib import Path
import re
import shlex
import shutil
import sqlite3
import tempfile

from linear import seed
from provider import setup, TEXT
from run import APP, HERE, Desktop, script


def scenario(home, binary, artifacts, package=None):
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    server, env = setup(home, cwd)
    app = Desktop(home, binary, artifacts, env)
    source = (HERE / "linear_watch.js").read_text()
    codex = shutil.which("codex")
    assert codex, "Install Codex to exercise the loopback model"
    draft = json.dumps({"draft": "## 安装说明\n\n打开设置，选择 **本机安装**。"})
    # The isolated runner ignores the regular CLI config. Point only the
    # disposable test process at our local Responses provider.
    local = f'{{name="fixture",base_url="http://127.0.0.1:{server.server_port}/v1",wire_api="responses",requires_openai_auth=false}}'
    flags = shlex.join(["-c", 'model_provider="fixture"', "-c", "model_providers.fixture=" + local, "-m", "gpt-5.4"])
    script(app.bin / "codex", f'''if [ "$1" = "exec" ]; then
  printf '%s\\n' "$@" > "$HOME/draft.args"
  cat > "$HOME/draft.input"
  shift
  exec {shlex.quote(codex)} exec {flags} "$@" < "$HOME/draft.input" 2> "$HOME/draft.err"
fi
exec {shlex.quote(codex)} "$@" ''')
    (app.data / "config").write_text("background_opacity 0.76\nfont_size 15\n")
    received = []
    issues = []
    followups = []

    def inspect(kind, stream, body):
        data = json.loads(body)
        users = [x for x in data.get("input", []) if x.get("role") == "user"]
        reply = TEXT
        if kind == "responses" and users:
            msg = json.dumps(users[-1], ensure_ascii=False)
            cap = re.search(r"VIMBER ([a-f0-9]{16}) ", msg)
            if "请继续跟进 AT-901，只核对列顺序。" in msg and data.get("tools"):
                followups.append("AT-901")
            if "起草简短的中文" in msg:
                assert not [t for t in data.get("tools", []) if t.get("name") in ["shell", "exec_command", "apply_patch"]]
                reply = draft
            elif cap and data.get("tools"):
                received.append(cap[1])
                code = re.search(r"AT-\d+", msg)
                issues.append(code[0] if code else "")
                reply = ("VIMBER " + cap[1] +
                         " dispatch 建议新开一个会话独立跟进，先核对验收条件，再检查实际结果。")
        for frame in stream:
            yield json.loads(json.dumps(frame).replace(TEXT, json.dumps(reply)[1:-1]))

    server.stream_test = inspect
    try:
        app.run("empty", source)
        seed(app, "baseline")
        if package:
            app.config['source']=package.read_text()
            cards=app.run('source',source)
            assert len(received)==1 and len(cards)==2 and len(app.panes())==2
            assert not (home/'draft.input').exists()
            with sqlite3.connect(app.data / "station.sqlite3") as db:
                data=json.loads(db.execute("SELECT data FROM linear_delegations").fetchone()[0])
                assert data["source"]=="ext.source-company" and data["code"]=="OPS-24"
            print("PASS adapter-bound duty, no unreviewed launch, one confirmed delegation")
            return
        original = app.run("new", source)
        pid = app.panes()
        assert len(received) == len(pid) == len(original) == 1
        existing = app.run("existing", source)
        assert len(received) == 2 and len(set(received)) == 2, received
        assert original[0]["id"] == existing[0]["id"] and original[0]["sid"] == existing[0]["sid"]
        assert app.panes() == pid
        with sqlite3.connect(app.data / "station.sqlite3") as db:
            item = json.loads(db.execute("SELECT data FROM items LIMIT 1").fetchone()[0])
            item.update(id="9" * 64, code="AT-900", external="docs", version="docs-v1",
                        title="文档：安装说明", priority=4, body="补充本机安装入口的说明。", comments=0, lastComment="")
            db.execute("INSERT INTO items VALUES(?,?,?,1,0,?)", (item["id"], item["source"], item["account"], json.dumps(item)))
            db.execute("UPDATE changes SET n=n+1 WHERE id=1")
        latest = app.run("change", source)
        assert len(received) == len(set(received)) == 3 and len(latest) == 2
        assert all(app.panes()[k] == v for k, v in pid.items())
        args = (home / "draft.args").read_text().splitlines()
        assert args[args.index("--sandbox")+1] == "read-only"
        assert all(x in args for x in ["--ephemeral", "--ignore-user-config", "shell_tool", "plugins", "hooks", "apps"])
        assert "安装说明" in (home / "draft.input").read_text()
        with sqlite3.connect(app.data / "station.sqlite3") as db:
            assert db.execute("SELECT COUNT(*) FROM duty_drafts").fetchone()[0] == 1
            assert db.execute("SELECT COUNT(*) FROM linear_delegations").fetchone()[0] == 1
        print("PASS new watcher, same CLI PID and SID, restart dedup, pause/resume, rule-only draft and confirmed delegation")
        with sqlite3.connect(app.data / "station.sqlite3") as db:
            item.update(id="8" * 64, code="AT-901", external="order", version="order-v1",
                        title="核对导出列的顺序", priority=2, body="导出时沿用列表顺序。")
            db.execute("INSERT INTO items VALUES(?,?,?,1,0,?)", (item["id"], item["source"], item["account"], json.dumps(item)))
            db.execute("UPDATE changes SET n=n+1 WHERE id=1")
        before = app.panes()
        last = app.run("forward", source)
        assert len(received) == len(set(received)), received
        # The first dispatch's completion may also arrive during this shift.
        assert sorted(issues[3:]) in (["AT-901"], ["AT-421", "AT-901"]), issues
        assert followups == ["AT-901"] and len(last) == 2, followups
        assert last[0]["sid"] == original[0]["sid"] and before == app.panes()
        assert not any(cwd.iterdir())
        print("PASS end duty, edit message, confirm exactly one follow-up to original CLI, no new session")
    except Exception:
        if (home / "draft.err").exists():
            print("Draft fixture", (home / "draft.err").read_text()[-680:])
        if (app.data / "state.json").exists():
            d = json.loads((app.data / "state.json").read_text()).get("linearDuty", {})
            print("Watcher", d.get("mode"), d.get("paused"), d.get("warning"), d.get("queue"),
                  "loopback calls", len(received))
        raise
    finally:
        app.cleanup()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=APP / "src-tauri/target/debug/vim-canvas")
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--source", type=Path, help="Run with source-company.vimber")
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vc-watch-") as temp:
        scenario(Path(temp).resolve(), args.binary.resolve(), str(args.artifacts.resolve()) if args.artifacts else None,args.source)
