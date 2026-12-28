"""WKWebView, real Codex and isolated tmux. Loopback replies and a tool-free
draft fixture keep the test independent of credentials and Linear."""
import argparse
import json
from pathlib import Path
import re
import shlex
import shutil
import sqlite3
import tempfile
import uuid

from linear import seed
from provider import setup, TEXT
from run import APP, HERE, Desktop, script


def scenario(home, binary, artifacts):
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    server, env = setup(home, cwd)
    app = Desktop(home, binary, artifacts, env)
    source = (HERE / "linear_watch.js").read_text()
    codex = shutil.which("codex")
    assert codex, "Install Codex to exercise the loopback model"
    draft = json.dumps({"draft": "## 安装说明\n\n打开设置，选择 **本机安装**。"})
    events = "\n".join(json.dumps(e) for e in [
        {"type": "thread.started", "thread_id": str(uuid.uuid4())},
        {"type": "turn.started"},
        {"type": "item.completed", "item": {"type": "agent_message", "text": draft}},
        {"type": "turn.completed"},
    ])
    script(app.bin / "codex", f"""if [ "$1" = "exec" ]; then
  printf '%s\\n' "$@" > "$HOME/draft.args"
  cat > "$HOME/draft.input"
  printf '%s\\n' {shlex.quote(events)}
  exit 0
fi
exec {shlex.quote(codex)} "$@" """)
    (app.data / "config").write_text("background_opacity 0.76\nfont_size 15\n")
    received = []

    def inspect(kind, stream, body):
        data = json.loads(body)
        users = [x for x in data.get("input", []) if x.get("role") == "user"]
        reply = TEXT
        if kind == "responses" and users and data.get("tools"):
            msg = json.dumps(users[-1], ensure_ascii=False)
            cap = re.search(r"VIMBER ([a-f0-9]{16}) ", msg)
            if cap:
                received.append(cap[1])
                reply = ("VIMBER " + cap[1] +
                         " dispatch 建议新开一个会话独立跟进，先核对验收条件，再检查实际结果。")
        for frame in stream:
            yield json.loads(json.dumps(frame).replace(TEXT, reply))

    server.stream_test = inspect
    try:
        app.run("empty", source)
        seed(app, "baseline")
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
        assert not any(cwd.iterdir())
        print("PASS new watcher, same CLI PID and SID, restart dedup, pause/resume, rule-only draft and confirmed delegation")
    except Exception:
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
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vc-watch-") as temp:
        scenario(Path(temp).resolve(), args.binary.resolve(), str(args.artifacts.resolve()) if args.artifacts else None)
