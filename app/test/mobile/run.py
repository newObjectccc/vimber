"""Isolated Mac app, tmux, loopback relay, phone protocol and optional real CLIs."""
import argparse
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "agents"))
from run import Desktop, script
from provider import anthropic, setup


def permission_stream(decision):
    # Two literal writes inside the test project. No arguments come from user messages.
    assert decision in ("allow", "deny")
    print("Requesting test tool", decision, flush=True)
    for event in anthropic(1):
        if event["type"] == "content_block_start":
            event["content_block"].update(name="Bash", id="toolu_fixture_" + decision)
        elif event["type"] == "content_block_delta":
            event["delta"]["partial_json"] = json.dumps({"command": "printf checked > vc-test-" + decision + ".txt"})
        yield event


parser = argparse.ArgumentParser()
parser.add_argument("binary", type=Path, help="Tauri binary built with e2e,tauri/custom-protocol")
parser.add_argument("--artifacts", type=Path, required=True)
modes = parser.add_mutually_exclusive_group()
modes.add_argument("--installed", nargs="+", choices=["codex", "claude", "pi"])
modes.add_argument("--droid-fixture", action="store_true", help="also build the native Droid-shaped test TUI with Bun")
modes.add_argument("--installed-approval", action="store_true",
                   help="use installed Claude with a loopback provider and two sandboxed permission requests")
args = parser.parse_args()
if args.installed_approval:
    args.installed = ["claude"]
artifacts = args.artifacts.resolve()
artifacts.mkdir(parents=True, exist_ok=True)
agents = args.installed or (["droid", "claude"] if args.droid_fixture else ["claude"])
mode = "approval" if args.installed_approval else "installed" if args.installed else "fixture"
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
        if args.installed_approval:
            options["claude"] = ["--permission-mode", "default", "--tools", "Bash"]
            (home / ".claude/settings.json").write_text(json.dumps({"permissions": {"ask": ["Bash"]}}))
        for agent in agents:
            exe = shutil.which(agent)
            assert exe
            version = subprocess.check_output([exe, "--version"], text=True, timeout=12, env=app.env, cwd=cwd)
            print(agent, version.strip(), flush=True)
            if agent == "claude" and version.startswith("2.0."):
                assert not args.installed_approval, "use the current Claude CLI for the approval test"
                options[agent] = []
            script(app.bin / agent, "exec " + shlex.join([exe, *options[agent]]) + ' "$@"')
    else:
        script(app.bin / "claude", "exec " + shlex.join(["node", str(HERE / "cli.mjs")]) + ' "$@"')
        if args.droid_fixture:
            # Droid's delivery guard requires a native foreground process. Keep
            # the real guard unchanged and build the fixture in the private HOME.
            binary = home / "droid"
            subprocess.run(["bun", "build", str(HERE / "cli.mjs"), "--compile", "--outfile", str(binary)],
                           cwd=home, check=True, timeout=75)
            binary.replace(app.bin / "droid")
    phone = subprocess.Popen(["node", HERE / "phone.mjs", artifacts, cwd, mode, *agents],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        settings = json.loads(phone.stdout.readline())
        app.config.update(settings, installed=bool(args.installed), approval=args.installed_approval, agents=agents)

        def arm_provider():
            for decision in ("allow", "deny"):
                signal = phone.stdout.readline()
                if not signal:
                    return
                assert json.loads(signal) == {"review": decision}
                provider.next_response = permission_stream(decision)
                phone.stdin.write("ready\n")
                phone.stdin.flush()

        def on_event(line):
            if line.startswith("QR "):
                phone.stdin.write(line[3:] + "\n")
                phone.stdin.flush()
            elif line.startswith("CODE "):
                assert json.loads(phone.stdout.readline())["code"] == json.loads(line[5:])
                if args.installed_approval:
                    threading.Thread(target=arm_provider, daemon=True).start()
            if phone.poll() not in (None, 0):
                raise AssertionError("Mobile protocol test failed")

        cards = app.run(1, (HERE / "desktop.js").read_text(), 200, on_event)
        assert phone.wait(timeout=12) == 0
        if args.installed_approval:
            assert (cwd / "vc-test-allow.txt").read_text() == "checked"
            assert not (cwd / "vc-test-deny.txt").exists()
            print("PASS actual Claude wrote only the permitted test file", flush=True)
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
