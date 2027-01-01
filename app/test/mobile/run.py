"""Isolated Mac app, tmux, loopback relay, phone protocol and optional real CLIs."""
import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "agents"))
from run import Desktop, script
from provider import anthropic, grok_environment, setup


PARTS = ["A visible first part. ", "More ordinary words.\n", "下一段内容。\n",
         "第三段内容，还有一点文字。\n\n", "四段文字，包含[链接](https://example.org/)。\n", "LOCAL_REPLY_OK"]


def stream_test(kind, events, body):
    # Only the private CLI test server sees the test prompts. Never log request bodies.
    if b"Mobile task" not in body:
        yield from events
        return
    if kind == "responses":
        if b"data:image/" in body:
            print("PASS Codex sent a native image to the local test provider", flush=True)
        first, done, final = events
        yield first
        yield {"type": "response.output_item.added", "output_index": 0,
               "item": dict(done["item"], status="in_progress", content=[])}
        yield {"type": "response.content_part.added", "item_id": "msg_mock", "output_index": 0,
               "content_index": 0, "part": {"type": "output_text", "text": "", "annotations": []}}
        for text in PARTS:
            yield {"type": "response.output_text.delta", "item_id": "msg_mock", "output_index": 0,
                   "content_index": 0, "delta": text}
            time.sleep(0.85)
        done["item"]["content"][0]["text"] = "".join(PARTS)
        yield done
        yield final
    elif kind == "completions":
        first, last = events
        for i, text in enumerate(PARTS):
            first["choices"][0]["delta"] = {"content": text}
            if not i:
                first["choices"][0]["delta"]["role"] = "assistant"
            yield first
            time.sleep(0.85)
        yield last
    else:
        for frame in events:
            if frame["type"] != "content_block_delta":
                yield frame
                continue
            for text in PARTS:
                yield dict(frame, delta={"type": "text_delta", "text": text})
                time.sleep(0.85)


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
parser.add_argument("--questions", choices=["single", "async", "form", "claude", "claude-group", "grok", "grok-group"], help="test installed CLI question replies separately")
parser.add_argument("--turns", action="store_true", help="test queue, interrupt and priority send during loopback replies")
parser.add_argument("--features", action="store_true", help="exercise new grants, file transfer, streaming and card management")
parser.add_argument("--apk", type=Path, help="test an existing APK with --features --installed codex")
modes = parser.add_mutually_exclusive_group()
modes.add_argument("--installed", nargs="+", choices=["codex", "claude", "pi", "grok"])
modes.add_argument("--droid-fixture", action="store_true", help="also build the native Droid-shaped test TUI with Bun")
modes.add_argument("--installed-approval", action="store_true",
                   help="use installed Claude with a loopback provider and two sandboxed permission requests")
args = parser.parse_args()
if args.questions:
    if args.installed or args.installed_approval or args.droid_fixture or args.features or args.turns:
        parser.error("use --questions independently")
    import questions
    args.installed = ["codex" if args.questions in ("single", "async", "form") else args.questions.split("-")[0]]
if args.turns and (args.features or args.installed_approval):
    parser.error("test --turns independently of approval and file-management fixtures")
if args.installed and "grok" in args.installed and not args.questions and not (args.turns and args.installed == ["grok"]):
    parser.error("Grok requires an isolated proxy. Use --turns --installed grok separately.")
if args.apk and not (args.features and args.installed == ["codex"]):
    parser.error("--apk requires --features --installed codex")
if args.apk and (not args.apk.is_file() or args.apk.suffix.lower() != ".apk" or
                 not 4 <= args.apk.stat().st_size <= 256 * 1024 * 1024):
    parser.error("--apk expects a local APK up to 256 MiB")
extra_time = 5 * (args.apk.stat().st_size // (1024 * 1024)) if args.apk else 0
if args.features and args.installed_approval:
    parser.error("run approval tests separately")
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
    if args.installed == ["grok"]:
        grok_environment(home, env, provider)
        directory = home / ".grok/bin"
        directory.mkdir(parents=True)
        (directory / "grok").symlink_to(Path(shutil.which("grok")).resolve())
    if args.questions:
        provider.stream_test = questions.handler(args.questions, cwd)
    if args.installed and args.turns:
        # Hold only the first streaming call per unique turn. Later requests
        # include the previous prompts in their context and must not block.
        seen = set()
        def delayed(kind, events, body):
            for marker in re.findall(rb"TURN_TEST_[a-z]+_[a-z]+", body):
                if marker not in seen:
                    seen.add(marker)
                    time.sleep(10)
            yield from events
        provider.stream_test = delayed
    if args.features:
        report = cwd / ".report" / "example"
        report.mkdir(parents=True)
        (report / "index.html").write_text('<link rel="stylesheet" href="report.css"><h1>手机预览</h1>'
                                            '<img src="icon.png"><script>no_script()</script>')
        (report / "report.css").write_text("h1{color:seagreen}")
        shutil.copyfile(HERE.parents[1] / "src-tauri/icons/128x128.png", report / "icon.png")
    if args.installed and args.features:
        provider.stream_test = stream_test
        PARTS[-1] += "\n\n[验收报告](.report/example/index.html)\n\n![截图](.report/example/icon.png)"
        if "codex" in agents:
            # A real local package can replace this deterministic transfer fixture.
            output = cwd / "build" / "Pocket 试用.apk"
            output.parent.mkdir()
            if args.apk:
                shutil.copyfile(args.apk, output)
            else:
                output.write_bytes(b"PK\x03\x04" + bytes(range(256)) * 1000)
            PARTS[-1] += "\n\n[下载安装包](build/Pocket%20试用.apk)"
    if args.features and not args.installed:
        env["VC_FIXTURE_OTHER_REPORT"] = str(report.parent / "private" / "index.html")
    app = Desktop(home, args.binary.resolve(), str(artifacts), env)
    if args.features and not args.installed:
        root = home / "共享目录"
        project = root / "移动 试用" / "旅行相册"
        project.mkdir(parents=True)
        shutil.copytree(report, project / ".report" / "example")
        (report.parent / "private").mkdir()
        (report.parent / "private" / "index.html").write_text("Only the paired project can see this")
        (root / ".private").mkdir()
        (root / "alias").symlink_to(cwd)
        (root / "readme").write_text("fixture")
        app.config["projectRoot"] = str(root)
    if args.installed:
        options = {
            "codex": [],
            "claude": ["--tools", "AskUserQuestion"],
            "pi": ["--no-approve", "--no-extensions", "--no-skills", "--no-mcp", "--no-tools",
                   "--no-context-files", "--provider", "fixture", "--model", "fixture-model"],
        }
        if args.questions in ("single", "async", "form"):
            options["codex"] = ["--disable", "enable_request_compression",
                                "--enable", "default_mode_request_user_input", "--enable", "send_message_to_user_async"]
            if args.questions in ("async", "single"):
                options["codex"] += ["-m", "gpt-6.3-astra"]
            if args.questions == "async":
                options["codex"] += ["--disable", "defer_async_user_messaging"]
        if args.installed_approval:
            options["claude"] = ["--permission-mode", "default", "--tools", "Bash"]
            (home / ".claude/settings.json").write_text(json.dumps({"permissions": {"ask": ["Bash"]}}))
        for agent in agents:
            if agent == "grok":
                continue
            exe = shutil.which(agent)
            assert exe
            version = subprocess.check_output([exe, "--version"], text=True, timeout=12, env=app.env, cwd=cwd)
            print(agent, version.strip(), flush=True)
            if agent == "claude" and version.startswith("2.0."):
                assert not args.installed_approval, "use the current Claude CLI for the approval test"
                options[agent] = []
            start = "exec " + shlex.join([exe, *options[agent]]) + ' "$@"'
            if args.questions == "async" and agent == "codex":
                # Exercise Codex's filled prompt without horizontal rules.
                # Only the isolated test server gets a known background.
                assert app.socket.startswith("vc-test-")
                style = shlex.join([*app.tmux, "set-window-option", "window-active-style", "fg=#dddddd,bg=#222222"])
                start = style + " || exit 1\n" + start
            script(app.bin / agent, start)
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
                             env=dict(os.environ, VC_TEST_QUESTIONS=args.questions or "", VC_TEST_TURNS="1" if args.turns else "", VC_TEST_FEATURES="1" if args.features else ""),
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        settings = json.loads(phone.stdout.readline())
        app.config.update(settings, installed=bool(args.installed), approval=args.installed_approval, extraTime=extra_time,
                          agents=agents, features=args.features, turns=args.turns, questions=args.questions)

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

        cards = app.run(1, (HERE / "desktop.js").read_text(), 265 + extra_time, on_event)
        assert phone.wait(timeout=12) == 0
        if args.questions:
            questions.verify(args.questions, home)
        if args.installed_approval:
            assert (cwd / "vc-test-allow.txt").read_text() == "checked"
            assert not (cwd / "vc-test-deny.txt").exists()
            print("PASS actual Claude wrote only the permitted test file", flush=True)
        assert len(cards) == len(app.panes()) == len(agents)
        if args.features or args.turns:
            assert not list((app.data / "uploads").glob(".partial-*"))
        if args.features:
            if not args.installed:
                layout = json.loads((app.data / "state.json").read_text())
                assert [w["path"] for w in layout["workspaces"]] == [str(cwd), str(project)]
                assert layout["ws"] == str(cwd)
                print("PASS persisted Pocket project exactly once and retained Mac focus", flush=True)
                for agent in agents:
                    folder = ".claude/projects" if agent == "claude" else ".factory/sessions"
                    logs = list((home / folder).rglob("*.jsonl"))
                    assert len(logs) == 2
                    assert any(json.loads(p.read_text().splitlines()[0])["cwd"] == str(project) for p in logs)
                    assert any("ALL_BYTES_OK" in p.read_text() and "FILE_OK" in p.read_text() for p in logs)
                print("PASS phone-created history still exists after deleting the card", flush=True)
        assert settings["key"] not in (app.data / "state.json").read_text()
        print("PASS app state contains no relay key", flush=True)
    finally:
        app.cleanup()
        if phone.poll() is None:
            phone.terminate()
            phone.wait(timeout=10)
        provider.shutdown()
        provider.server_close()
