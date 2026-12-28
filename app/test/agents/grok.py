"""Opt-in, installed Grok Build + WKWebView + private tmux. No real model calls."""
import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from provider import completions, setup
from run import APP, HERE, Desktop


def tool_response(tool, args):
    chunks = list(completions())
    chunks[0]["choices"][0]["delta"] = {"role": "assistant", "tool_calls": [{
        "index": 0, "id": "test_" + tool, "type": "function",
        "function": {"name": tool, "arguments": json.dumps(args)},
    }]}
    chunks[1]["choices"][0]["finish_reason"] = "tool_calls"
    return chunks


def installed(home, binary, artifacts, program):
    program = program or shutil.which("grok") or Path.home() / ".grok/bin/grok"
    if not os.access(program, os.X_OK):
        raise RuntimeError("Install Grok Build first")
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    server, env = setup(home, cwd)
    base = "http://127.0.0.1:" + str(server.server_port)
    # Only the loopback proxy serves completions. A stale tmux environment
    # cannot reach the model directly, even with the right session UUID.
    del env["HTTP_PROXY"]
    env["http_proxy"] = base
    # Do not accidentally use another Grok installation next to node or tmux.
    tools = home / "bin"
    tools.mkdir()
    for name in ("tmux", "node"):
        (tools / name).symlink_to(shutil.which(name))
    env.update({
        "PATH": str(tools) + ":/usr/bin:/bin:/usr/sbin:/sbin",
        "GROK_HOME": str(home / "Grok data"),
        "XAI_API_KEY": "vc-local-test-only",
        "GROK_XAI_API_BASE_URL": base,
        "GROK_CLI_CHAT_PROXY_BASE_URL": base,
        "DISABLE_TELEMETRY": "1",
        "DISABLE_ERROR_REPORTING": "1",
        "GROK_TELEMETRY_TRACE_UPLOAD": "false",
    })
    data = Path(env["GROK_HOME"])
    data.mkdir()
    config = data / "config.toml"
    config.write_text(f'''[cli]
auto_update = false
[ui]
permission_mode = "default"
[models]
default = "fixture-model"
[model.fixture-model]
model = "fixture-model"
name = "Local fixture"
base_url = "http://grok.invalid/v1"
env_key = "XAI_API_KEY"
api_backend = "chat_completions"
context_window = 128000
[endpoints]
xai_api_base_url = "{base}"
[hints]
api_key_models_note_seen = true
[marketplace]
default_skills_installs_purged = true
''')
    settings = config.read_bytes()
    app = Desktop(home, binary, artifacts, env)
    # Simulate Finder with the conventional installation missing from PATH.
    directory = home / ".grok/bin"
    directory.mkdir(parents=True)
    (directory / "grok").symlink_to(Path(program).resolve())
    source = (HERE / "grok.js").read_text()

    def event(line):
        if line.startswith("tool "):
            tool = json.loads(line[5:])
            if tool == "ask_user_question":
                args = {"questions": [{"question": "请选择操作方式", "options": [
                    {"label": "键盘", "description": "优先使用键盘"},
                    {"label": "触控", "description": "优先使用触控"},
                ]}]}
            else:
                assert tool == "write"
                args = {"file_path": str(cwd / "example.txt"), "content": "a rejected edit"}
            server.next_tool = tool_response(tool, args)
        if line.startswith("HTTP "):
            server.status = json.loads(line[5:])
            # Close the transport without a response until the desktop has
            # seen a real retry_state from the installed CLI.
            if server.status == "disconnect":
                server.status = "hold"
                server.release.set()
                return
            if server.status == "hold":
                server.release.clear()
            else:
                server.release.set()

    try:
        print(subprocess.check_output([program, "--version"], env=app.env, text=True).strip(), flush=True)
        old = dict(app.env, SHELL="/bin/sh")
        del old["http_proxy"]
        subprocess.run([*app.tmux, "new-session", "-d", "-s", "previous", "--", "/bin/sleep", "240"],
                       env=old, check=True, timeout=10)
        cards = app.run(1, source, 155, event)
        subprocess.run([*app.tmux, "kill-session", "-t", "=previous"], env=old, check=True, timeout=10)
        ids = [c["sid"] for c in cards]
        pids = app.panes()
        assert len(set(ids)) == len(pids) == 2 and all(ids)
        assert [c["sid"] for c in app.run(2, source, 100, event)] == ids
        assert app.panes() == pids
        restored = app.run(3, source, 150, event)
        assert [c["sid"] for c in restored] == ids
        assert set(pids.values()).isdisjoint(app.panes().values())
        assert {200, 401, "hold"} <= {code for route, code in server.calls if route == "completions"}
        assert config.read_bytes() == settings and not (data / "hooks").exists()
        # A missing original must not silently start a third conversation.
        app.cleanup()
        logs = list((data / "sessions").glob("*/" + ids[0] + "/updates.jsonl"))
        assert len(logs) == 1
        private = logs[0].with_name("chat_history.jsonl")
        private.rename(home / "private-history")
        before = len(server.calls)
        assert [c["sid"] for c in app.run(4, source, 80, event)] == ids
        assert not app.panes() and len(server.calls) == before
        (home / "private-history").rename(private)
        logs[0].rename(home / "lost.jsonl")
        assert [c["sid"] for c in app.run(4, source, 80, event)] == ids
        assert not app.panes() and len(server.calls) == before
        print("PASS Grok isolated sessions, application relaunch, exact resume, lost history refused", flush=True)
        extra = app.run(5, source, 120, event)
        assert len(extra) == 5 and len(app.panes()) == 1
        assert not (cwd / "example.txt").exists()
        assert config.read_bytes() == settings and not (data / "hooks").exists()
        print("PASS Grok planned draft, explicit confirmation, fork handoff and blank resume", flush=True)
        app.cleanup()
        # Start fresh without any credential to verify that sign-in is actionable.
        guest = home / "guest"
        guest.mkdir()
        guest_data = guest / ".grok"
        guest_data.mkdir()
        (guest_data / "config.toml").write_text("[cli]\nauto_update = false\n")
        guest_env = dict(env, GROK_HOME=str(guest_data), PATH=str(directory) + ":" + env["PATH"])
        del guest_env["XAI_API_KEY"]
        signed_out = Desktop(guest, binary, artifacts, guest_env)
        try:
            signed_out.run(6, source, 70, event)
            print("PASS Grok sign-in screen and keyboard guide", flush=True)
        finally:
            signed_out.cleanup()
    finally:
        app.cleanup()
        server.release.set()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=APP / "src-tauri/target/release/vim-canvas")
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--grok", type=Path, help="Optional path to a specific Grok Build installation")
    args = parser.parse_args()
    binary = args.binary.resolve(strict=True)
    if b"VIM_CANVAS_E2E" not in binary.read_bytes():
        parser.error("Use a local e2e build")
    if args.artifacts:
        args.artifacts.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="vc-grok-", dir="/tmp") as root:
        installed(Path(root).resolve(), binary, str(args.artifacts.resolve()) if args.artifacts else "", args.grok)
