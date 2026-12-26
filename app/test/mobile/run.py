"""Isolated Mac app, tmux, loopback relay, phone protocol and optional real CLIs."""
import argparse
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "agents"))
from run import Desktop, script
from provider import setup

parser = argparse.ArgumentParser()
parser.add_argument("binary", type=Path, help="Tauri binary built with e2e,tauri/custom-protocol")
parser.add_argument("--artifacts", type=Path, required=True)
parser.add_argument("--installed", nargs="+", choices=["codex", "claude", "pi"])
args = parser.parse_args()
artifacts = args.artifacts.resolve()
artifacts.mkdir(parents=True, exist_ok=True)
agents = args.installed or ["claude"]
mode = "installed" if args.installed else "fixture"
with tempfile.TemporaryDirectory(prefix="vc-mobile-") as tmp:
    home = Path(tmp).resolve()
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    provider, env = setup(home, cwd)
    app = Desktop(home, args.binary.resolve(), str(artifacts), env)
    if args.installed:
        options = {
            "codex": [],
            "claude": ["--tools", "AskUserQuestion"],
            "pi": ["--no-approve", "--no-extensions", "--no-skills", "--no-mcp", "--no-tools",
                   "--no-context-files", "--provider", "fixture", "--model", "fixture-model"],
        }
        for agent in agents:
            exe = shutil.which(agent)
            assert exe
            version = subprocess.check_output([exe, "--version"], text=True, timeout=12, env=app.env, cwd=cwd)
            print(agent, version.strip(), flush=True)
            if agent == "claude" and version.startswith("2.0."):
                options[agent] = []
            script(app.bin / agent, "exec " + shlex.join([exe, *options[agent]]) + ' "$@"')
    else:
        script(app.bin / "claude", "exec " + shlex.join(["node", str(HERE / "cli.mjs")]) + ' "$@"')
    phone = subprocess.Popen(["node", HERE / "phone.mjs", artifacts, mode, *agents],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        settings = json.loads(phone.stdout.readline())
        app.config.update(settings, installed=bool(args.installed), agents=agents)

        def on_event(line):
            if line.startswith("QR "):
                phone.stdin.write(line[3:] + "\n")
                phone.stdin.flush()
            elif line.startswith("CODE "):
                assert json.loads(phone.stdout.readline())["code"] == json.loads(line[5:])
            if phone.poll() not in (None, 0):
                raise AssertionError("Mobile protocol test failed")

        cards = app.run(1, (HERE / "desktop.js").read_text(), 160, on_event)
        assert phone.wait(timeout=10) == 0
        assert len(cards) == len(app.panes()) == len(agents)
        assert settings["key"] not in (app.data / "state.json").read_text()
        print("PASS app state contains no relay key", flush=True)
    finally:
        app.cleanup()
        if phone.poll() is None:
            phone.terminate()
            phone.wait(timeout=10)
        provider.shutdown()
        provider.server_close()
