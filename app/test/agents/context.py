"""Shared context in installed CLIs, through the macOS Tauri test build.

Link, edit and unlink a document on the canvas, ask every CLI in between, and
compare what each of them sent to a model on 127.0.0.1. No account, no tokens.
"""
import argparse
import json
import re
import select
import shlex
import shutil
import socket
import subprocess
import time
from pathlib import Path

import relay_inbox
from grok import tool_response
from provider import Handler, TEXT, setup
from run import APP, HERE, Desktop, script, temporary_home

FILES = ("opencode", "mimo")  # reread the linked files themselves
SETUP = ("kimi", "gemini", "zcode")  # need the hook from the README
CLIS = ("claude", "pi", "codex", "qwen", "copilot", *FILES, *SETUP)
TERMINALS = ("qwen", "copilot", *FILES, *SETUP, "aider", "crush")
OWN = "OWN-INSTRUCTION-OF-THE-USER"
ONE, TWO, HEAD, TAIL = "MARK-ONE", "MARK-TWO", "LONG-HEAD", "LONG-TAIL"


class Model(Handler):
    def do_CONNECT(self):
        # Some CLIs tunnel even loopback requests. Nothing else gets out.
        host, _, port = self.path.rpartition(":")
        if host not in ("127.0.0.1", "localhost"):
            return self.send_error(403)
        with socket.create_connection((host, int(port))) as up:
            self.send_response(200)
            self.end_headers()
            peers = {self.connection: up, up: self.connection}
            while True:
                for source in select.select(list(peers), [], [], 60)[0] or [None]:
                    data = source and source.recv(65536)
                    if not data:
                        self.close_connection = True
                        return
                    peers[source].sendall(data)


def messages(data):
    return data.get("messages") or data.get("contents") or data.get("input") or []


def delivered(data):
    """What goes with the newest question: the system prompt and all that follows the last reply."""
    items = messages(data)
    replies = [i for i, m in enumerate(items) if m.get("role") in ("assistant", "model")]
    lead = next((i for i, m in enumerate(items) if m.get("role") not in ("system", "developer")), 0)
    system = [data.get("system"), data.get("systemInstruction"), items[:lead]]
    return json.dumps([system, items[replies[-1] + 1 if replies else 0:]], ensure_ascii=False)


def readme_hook(agent):
    """The text a user copies. Both guides must show the same one."""
    name = {"kimi": "Kimi Code", "gemini": "Gemini CLI", "zcode": "ZCode"}[agent]
    found = set()
    for guide, title in (("README.md", "#### Add the hook once"), ("README.zh-CN.md", "#### 添加一次 hook")):
        part = (APP / guide).read_text().split(title)[1].split("\n####")[0]
        found.add(re.search(name + r"[^\n`]*`~/[^\n]*\n\n```\w+\n(.*?)```", part, re.S)[1])
    text, = found
    return text


def own_hook(home, flat=False):
    path = home / ("own-flat.sh" if flat else "own.sh")
    event = "$(sed -n 's/.*\"hook_event_name\" *: *\"\\([A-Za-z]*\\)\".*/\\1/p' | head -1)"
    body = f"cat > /dev/null; printf '{{\"additionalContext\":\"{OWN}\"}}'" if flat else (
        f'event="{event}"\nprintf \'{{"hookSpecificOutput":{{"hookEventName":"%s","additionalContext":"{OWN}"}}}}\' "$event"')
    script(path, body)
    return shlex.quote(str(path))


def configure(agent, home, env, server):
    """A user who already has a hook or an instruction file. Returns the config that must survive."""
    base = f"http://127.0.0.1:{server.server_port}"
    hook = {"hooks": [{"type": "command", "command": own_hook(home)}]}
    if agent in relay_inbox.REAL:
        relay_inbox.configure(home, env, server, [agent])
    if agent in FILES:
        path = home / ".config" / relay_inbox.REAL[agent] / (relay_inbox.REAL[agent] + ".json")
        (home / "own.md").write_text(OWN)
        path.write_text(json.dumps(dict(json.loads(path.read_text()), instructions=[str(home / "own.md")])))
    elif agent == "crush":
        path = home / ".config/crush/crush.json"
    elif agent == "aider":
        # Avoid a network fetch for model prices inside our offline test.
        cache = home / ".aider/caches/model_prices_and_context_window.json"
        cache.parent.mkdir(parents=True)
        cache.write_text('{"fixture":{}}')
        env.update(AIDER_CHECK_UPDATE="false", AIDER_ANALYTICS_DISABLE="1",
                   AIDER_SHOW_RELEASE_NOTES="false", LITELLM_LOCAL_MODEL_COST_MAP="True")
        path = home / ".aider.conf.yml"
        path.write_text("show-model-warnings: false\nsuggest-shell-commands: false\n")
    elif agent == "copilot":
        path = home / ".copilot/hooks/own.json"
        path.parent.mkdir()
        path.write_text(json.dumps({"version": 1, "hooks": {"userPromptSubmitted": [
            {"type": "command", "bash": own_hook(home, flat=True), "timeoutSec": 10}]}}))
        env.update(COPILOT_OFFLINE="true", COPILOT_AUTO_UPDATE="false", COPILOT_PROVIDER_WIRE_API="completions")
    elif agent == "kimi":
        path = home / ".kimi-code/config.toml"
        path.write_text(path.read_text() + f'\n[[hooks]]\nevent = "UserPromptSubmit"\ncommand = {json.dumps(own_hook(home))}\n')
        env.update(KIMI_DISABLE_TELEMETRY="1", KIMI_CODE_NO_AUTO_UPDATE="1")
    elif agent == "claude":
        path = home / ".claude/settings.json"
        path.write_text(json.dumps({"hooks": {"UserPromptSubmit": [hook]}}))
        state = home / ".claude/.claude.json"
        state.write_text(json.dumps(dict(json.loads(state.read_text()), projects={
            str(home / "工程 with spaces"): {"hasTrustDialogAccepted": True, "hasCompletedProjectOnboarding": True}})))
    elif agent in ("pi", "codex"):
        path = home / (".codex/AGENTS.md" if agent == "codex" else ".pi/agent/AGENTS.md")
        path.write_text(OWN)
    elif agent == "zcode":
        path = home / ".zcode/cli/config.json"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"hooks": {"enabled": True, "events": {"UserPromptSubmit": [hook]}}}))
        models = home / ".zcode/v2/provider_config.json"
        models.parent.mkdir()
        rule = {"group": "standard-personal", "access": {"type": "api-key", "apiKey": "test-only"},
                "api": {"type": "openai-chat-completions", "baseUrl": base + "/v1"}, "personalModelIds": ["fixture-model"]}
        models.write_text(json.dumps({"schemaVersion": 1, "config": {
            "providerConfigRules": {"providerRules": [{"providerId": "fixture", "providerName": "Fixture", "config": rule}]},
            "modelConfigRules": {"providerModelRules": [], "manualProviderModelRules": []},
            "defaultModelSelection": {"providerId": "fixture", "modelId": "fixture-model"}}}))
    else:
        path = home / f".{agent}/settings.json"
        path.parent.mkdir()
        auth = {"selectedType": "gemini-api-key"}
        env.update(GEMINI_API_KEY="test-only", GOOGLE_GEMINI_BASE_URL=base, GEMINI_MODEL="gemini-2.5-flash")
        config = {"general": {"enableAutoUpdate": False, "enableAutoUpdateNotification": False, "disableAutoUpdate": True},
                  "privacy": {"usageStatisticsEnabled": False}, "telemetry": {"enabled": False}}
        if agent == "qwen":
            auth = {"selectedType": "openai", "apiKey": "test-only", "baseUrl": base + "/v1"}
            config["model"] = {"name": "fixture-model"}
        event = "BeforeAgent" if agent == "gemini" else "UserPromptSubmit"
        path.write_text(json.dumps(dict(config, security={"auth": auth}, hooks={event: [hook]})))
    return path


def merge(agent, path):
    """Follow the README: append to TOML, merge into JSON."""
    text = readme_hook(agent)
    if agent == "kimi":
        path.write_text(path.read_text() + "\n" + text)
        command = re.search(r"command = '(.*)'", text)[1]
    else:
        def join(mine, theirs):
            if isinstance(mine, dict):
                return {k: join(mine[k], theirs[k]) if k in mine and k in theirs else mine.get(k, theirs.get(k))
                        for k in {**mine, **theirs}}
            return mine + theirs if isinstance(mine, list) else theirs
        path.write_text(json.dumps(join(json.loads(path.read_text()), json.loads(text)), ensure_ascii=False))
        command = re.search(r'"command": (".*")', text)[1]
        command = json.loads(command)
    # The same config also serves every session outside of Vimber.
    for env in ({}, {"VC_AGENT": "claude", "VC_STATUS_DIR": "/nowhere/status"}):
        done = subprocess.run(["/bin/sh", "-c", command], env=env, input=b"{}", capture_output=True, timeout=5)
        assert (done.returncode, done.stdout, done.stderr) == (0, b"", b""), (agent, env, done)


def kept(before, after):
    """CLIs add keys to their own config. Everything the user wrote must still be there."""
    if isinstance(before, dict):
        return all(k in after and kept(v, after[k]) for k, v in before.items())
    return before == after


def parsed(path):
    text = path.read_text()
    return json.loads(text) if path.suffix == ".json" else {"text": text}


def scenario(home, binary, artifacts, programs, turns=False):
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    server, env = setup(home, cwd)
    server.RequestHandlerClass = Model
    proxy = f"http://127.0.0.1:{server.server_port}"
    env.update(HTTP_PROXY=proxy, HTTPS_PROXY=proxy)
    configs = {agent: configure(agent, home, env, server) for agent in programs}
    app = Desktop(home, binary, artifacts, env)

    def install(agent):
        path = app.bin / agent
        path.unlink(missing_ok=True)
        flags = []
        if agent == "pi":
            flags = ["--no-approve", "--no-extensions", "--no-skills", "--no-mcp",
                     "--provider", "fixture", "--model", "fixture-model"]
        elif agent == "crush":
            flags = ["--data-dir", str(home / "data/crush")]
        elif agent == "aider":
            flags = ["--no-git", "--model", "openai/gpt-4o-mini", "--openai-api-base", proxy + "/v1",
                     "--openai-api-key", "test-only"]
        if len(programs[agent]) + len(flags) == 1:
            path.symlink_to(programs[agent][0])  # the way npm installs them
        else:
            script(path, "exec " + shlex.join([*programs[agent], *flags]) + ' "$@"')

    for agent in programs:
        install(agent)
        version = subprocess.run([app.bin / agent, "--version"], cwd=cwd, env=app.env, capture_output=True, text=True, timeout=30)
        print(agent, (version.stdout.strip() or version.stderr.strip()).splitlines()[:1], flush=True)
    if not turns and "copilot" in programs:
        (app.bin / "copilot").unlink()
        script(app.bin / "copilot", '[ "$*" != --version ] || { echo "GitHub Copilot CLI 1.0.110."; exit; }\nexec '
               + shlex.join(programs["copilot"]) + ' "$@"')
    app.config.update(agents=list(programs), files=FILES, setup=SETUP, one=ONE, two=TWO, head=HEAD, tail=TAIL, turns=turns)
    asked, saved = {}, {agent: parsed(path) for agent, path in configs.items()}
    started = time.monotonic()

    def answer(kind, stream, body):
        data = json.loads(body)
        numbers = [int(n) for n in re.findall(r"VCQ-(\d+)", json.dumps(messages(data)))]
        number = max(numbers, default=0)
        tools = [t.get("function", t).get("name") for t in data.get("tools") or [] if isinstance(t, dict)]
        last = json.dumps(messages(data)[-1:], ensure_ascii=False)
        read = re.search(r"VCQ-\d+ read (md-[\w-]+)", last)
        if read and "bash" in tools:
            # A long document is only a pointer. Do what it asks for, in the CLI's own shell tool.
            asked[number, "pointer"] = data
            command = f'"$VC_STATUS_DIR/../hooks/vc-consensus.sh" {read[1]}'
            assert command in json.loads(json.dumps(delivered(data))).replace('\\"', '"'), "no pointer to " + read[1]
            yield from tool_response("bash", {"command": command, "description": "Read the linked document"})
            return
        # Titles carry no tools. Suggestions for a next question already include the reply.
        question = (tools or (turns and number)) and f"VCA-{number}" not in json.dumps(messages(data))
        if question:
            asked[number] = data
            if turns:
                assert server.release.wait(timeout=30), "desktop did not release the reply"
        response = f"VCA-{number}" if question else "Untitled"
        if turns and question and number > 200:
            # Exercise a reply whose first line has scrolled off the screen,
            # with quoted menu text still visible above the input area.
            rows = [f"- Check {i:02} for a long terminal answer." for i in range(80)]
            response = "\n".join([*rows, "", "The label is Update now. The question was Do you want to proceed?", "", response])
        for frame in stream:
            yield json.loads(json.dumps(frame).replace(TEXT, json.dumps(response)[1:-1]))

    def event(line):
        name, _, data = line.partition(" ")
        if name == "setup":
            for agent in programs:
                if agent in SETUP:
                    merge(agent, configs[agent])
                    saved[agent] = parsed(configs[agent])
                elif agent == "copilot":
                    install(agent)
        elif name == "prepareCrush" and turns:
            relay_inbox.prepare_tui(app, {"agent": "crush", "card": json.loads(data)})
        elif name == "model" and turns:
            action = json.loads(data)
            server.status = 401 if action == "reject" else 200
            if action == "hold":
                server.release.clear()
            elif action == "release":
                server.release.set()
        elif name == "turn":
            turn = json.loads(data)
            agent, step = turn["agent"], turn["step"]
            text = delivered(asked[turn["n"]])
            has = {mark: mark in text for mark in (OWN, ONE, TWO, HEAD, TAIL)}
            if agent == "codex":  # sends AGENTS.md once, with the first question
                has[OWN] = OWN in json.dumps(messages(asked[turn["n"]]))
            files = agent in FILES
            wants = {
                "before": [], "linked": [ONE], "edited": [TWO], "long": [TWO] if files else [TWO, HEAD],
                "read": [TWO, TAIL], "unlinked": [],
            }[step]
            assert {m for m, on in has.items() if on} == {OWN, *wants} | ({HEAD} if step == "read" else set()), (turn, has)
            notice = "均已失效" in text
            assert notice == (step == "unlinked" and not files), (turn, "expiry notice")
            assert ("Vimber 会话共识" in text) == (files and step not in ("before", "unlinked")), (turn, "guide")
            print(f"  {agent:9}{step:9}sent {[OWN, *wants]}{' and the expiry notice' if notice else ''}", flush=True)

    server.stream_test = answer
    try:
        source = (HERE / "context.js").read_text()
        if turns:
            event("setup")
        app.run(1, source, 90 + 75 * len(programs), event)
        if turns:
            app.run(2, source, 90 + 45 * len(programs), event)
        for agent, path in configs.items():
            assert kept(saved[agent], parsed(path)), (agent, "config changed")
            assert agent in SETUP or not re.search("vimber|vc-consensus|canvas 'test", path.read_text()), (agent, "config touched")
        assert not list((app.data / "context").glob("*")), "folders of unlinked cards"
        assert not [p for p in cwd.iterdir() if "vimber" in p.name.lower()], list(cwd.iterdir())
        print(f"PASS {len(programs)} CLIs in {time.monotonic() - started:.0f} s:", *programs, flush=True)
    except Exception:
        for path in (app.data / "status").glob("*.run"):
            pane = subprocess.run([*app.tmux, "capture-pane", "-p", "-t", f"=vc-{path.stem}:"], env=app.env, text=True, capture_output=True)
            print("-----", json.loads(path.read_text())["agent"], *[l for l in pane.stdout.splitlines() if l.strip()][-25:], sep="\n", flush=True)
        raise
    finally:
        server.release.set()
        app.cleanup()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=APP / "src-tauri/target/release/vim-canvas")
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--only", nargs="+", choices=(*CLIS, "aider", "crush"))
    parser.add_argument("--turns", action="store_true",
                        help="test errors, background replies, unread navigation, restart, interruption and retry")
    parser.add_argument("--cli", action="append", default=[], metavar="NAME=COMMAND",
                        help="use this command instead of the one on PATH")
    options = parser.parse_args()
    options.only = options.only or (TERMINALS if options.turns else CLIS)
    if options.turns and not set(options.only).issubset(TERMINALS):
        parser.error("--turns supports " + ", ".join(TERMINALS))
    if not options.turns and not set(options.only).issubset(CLIS):
        parser.error("Aider and Crush support --turns only")
    if options.artifacts:
        options.artifacts.mkdir(parents=True, exist_ok=True)
    commands = {name: shlex.split(command) for name, command in (item.split("=", 1) for item in options.cli)}
    for name in options.only:
        if name not in commands and shutil.which(name):
            commands[name] = [shutil.which(name)]
        elif name not in commands:
            print("SKIP", name, "is not installed", flush=True)
    if not commands.keys() & set(options.only):
        parser.error("none of these CLIs is installed")
    with temporary_home("vc-context-") as root:
        scenario(root, options.binary.resolve(strict=True), str(options.artifacts.resolve()) if options.artifacts else "",
                 {name: commands[name] for name in options.only if name in commands}, options.turns)
