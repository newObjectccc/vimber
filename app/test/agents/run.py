"""Run the actual Tauri app and a private tmux with local interactive fixtures."""

import argparse
import json
import os
import shlex
import shutil
import subprocess
import tempfile
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parents[1]
AGENTS = ["claude", "droid", "pi", "codex", "helper"]


@contextmanager
def temporary_home(prefix):
    """A CLI can still flush logs while its private tmux server quits."""
    root = Path(tempfile.mkdtemp(prefix=prefix)).resolve()
    try:
        yield root
    finally:
        for _ in range(20):
            shutil.rmtree(root, ignore_errors=True)
            if not root.exists():
                break
            time.sleep(0.25)
        else:
            shutil.rmtree(root)


def script(path, body):
    path.write_text("#!/bin/sh\nset -eu\n" + body + "\n")
    path.chmod(0o700)


class Desktop:
    def __init__(self, home, binary, artifacts, extra=None):
        self.home = home
        self.binary = binary
        self.cwd = home / "工程 with spaces"
        self.cwd.mkdir(exist_ok=True)
        self.data = home / "canvas 'test"
        self.data.mkdir()
        self.log = self.data / "e2e.log"
        self.socket = "vc-test-" + uuid.uuid4().hex
        self.bin = home / "CLI with spaces"
        self.bin.mkdir()
        self.config = {"cwd": str(self.cwd), "artifacts": artifacts}
        tmux = shutil.which("tmux")
        node = shutil.which("node")
        if not node or not tmux:
            raise RuntimeError("node and tmux are required")
        self.tmux = [tmux, "-L", self.socket, "-f", "/dev/null"]
        env = {
            "HOME": str(home),
            "USER": os.environ.get("USER", "fixture"),
            "TMPDIR": tempfile.gettempdir(),
            "LANG": "en_US.UTF-8",
            "TERM": "xterm-256color",
            "PATH": ":".join(
                [
                    str(self.bin),
                    str(Path(tmux).parent),
                    str(Path(node).parent),
                    "/usr/bin",
                    "/bin",
                    "/usr/sbin",
                    "/sbin",
                ]
            ),
            "SHELL": "/bin/sh",
        }
        shell = home / "login"
        env.update(extra or {})
        script(
            shell,
            "\n".join("export " + k + "=" + shlex.quote(v) for k, v in env.items())
            + "\nprintf '__VC_ENV__\\0'\nexec /usr/bin/env -0",
        )
        self.env = dict(
            env,
            SHELL=str(shell),
            VIM_CANVAS_HOME=str(self.data),
            VIM_CANVAS_SOCKET=self.socket,
            VIM_CANVAS_E2E=str(home / "driver.js"),
        )
        for agent in AGENTS:
            script(self.bin / agent, "exec " + shlex.join([node, str(HERE / "fixture.mjs"), agent]) + ' "$@"')
        (self.data / "agents.json").write_text(
            json.dumps([{"id": "helper", "key": "h", "command": ["helper"]}])
        )

    def cleanup(self):
        try:
            if self.socket.startswith("vc-test-") and self.home.name.startswith(("vc-context-", "vc-relay-")):
                self._exit_opencode()
        finally:
            subprocess.run(
                [*self.tmux, "kill-server"], env=self.env, capture_output=True, timeout=10, check=False
            )

    def _exit_opencode(self):
        # OpenCode 1.2.9's npm launcher can exit on hangup and leave its
        # native child running. Ask only the fixture's own TUI to exit first.
        def active():
            fmt = "#{pane_id} #{pane_dead} #{VC_AGENT} #{pane_current_command}"
            result = subprocess.run([*self.tmux, "list-panes", "-a", "-F", fmt], env=self.env,
                                    capture_output=True, text=True, timeout=3)
            return {line.split()[0] for line in result.stdout.splitlines() if line.endswith(" 0 opencode node")}

        targets = active()
        for pane in targets:
            subprocess.run([*self.tmux, "send-keys", "-t", pane, "C-d"], env=self.env,
                           capture_output=True, timeout=3)
        if targets:
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline and targets.intersection(active()):
                time.sleep(0.05)

    def panes(self):
        result = subprocess.run(
            [*self.tmux, "list-panes", "-a", "-F", "#{session_name} #{pane_pid} #{pane_dead}"],
            env=self.env,
            capture_output=True,
            check=False,
            text=True,
            timeout=10,
        )
        if (
            result.returncode
            and "no server running" not in result.stderr
            and "No such file" not in result.stderr
        ):
            raise RuntimeError(result.stderr)
        entries = [line.split() for line in result.stdout.splitlines()]
        assert all(dead == "0" for _, _, dead in entries), entries
        return {name[3:]: int(pid) for name, pid, _ in entries}

    def run(self, phase, source=None, timeout=105, on_event=None):
        text = "const config = " + json.dumps(dict(self.config, phase=phase)) + ";\n"
        text += (HERE / "driver.js").read_text() + "\n" + (source or (HERE / "lifecycle.js").read_text())
        (self.home / "driver.js").write_text("(async()=>{\n" + text + "\n})()")
        self.log.write_text("")
        print("Phase", phase, flush=True)
        stderr = self.home / "stderr"
        with stderr.open("wb") as err:
            child = subprocess.Popen([self.binary], env=self.env, cwd=self.cwd, stdout=err, stderr=err)
        deadline = time.monotonic() + timeout
        count = 0
        try:
            while time.monotonic() < deadline and child.poll() is None:
                lines = self.log.read_text().splitlines()
                for line in lines[count:]:
                    print(" ", line, flush=True)
                    if line.startswith("FAIL "):
                        raise AssertionError("desktop scenario failed")
                    if line.startswith("PASS "):
                        return json.loads((self.data / "state.json").read_text())["cards"]
                    if on_event:
                        on_event(line)
                count = len(lines)
                time.sleep(0.12)
            raise RuntimeError("app exited or timed out: " + stderr.read_text(errors="replace")[-800:])
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=5)


def lifecycle(app):
    cards = app.run(1)
    original = {c["id"]: c["sid"] for c in cards}
    first = app.panes()
    assert len(original) == len(first) == 6 and set(first) == set(original)
    assert len({sid for sid in original.values() if sid}) == 5
    assert cards[-1]["agent"] == "helper" and cards[-1]["sid"] is None
    paths = list((app.home / ".pi").rglob("*_" + cards[2]["sid"] + ".jsonl"))
    assert len(paths) == 1
    path = paths[0]
    backup = path.with_suffix(".hold")
    path.rename(backup)
    app.run(2)
    second = app.panes()
    assert set(first) == set(second)
    assert [k for k in first if first[k] != second[k]] == [cards[3]["id"]]
    print("  5 live PIDs unchanged; one exited Codex pane replaced", flush=True)
    app.run(3)
    assert not app.panes()
    saved = app.run(4)
    assert {c["id"]: c["sid"] for c in saved} == original
    restored = app.panes()
    assert set(restored) == {c["id"] for c in cards if c["agent"] not in ["pi", "helper"]}
    backup.rename(path)
    final = app.run(5)
    assert {c["id"]: c["sid"] for c in final} == original
    last = app.panes()
    assert len(last) == 5
    assert [k for k in restored if last[k] != restored[k]] == [cards[0]["id"]]
    traces = [json.loads(t) for t in (app.home / "launches.jsonl").read_text().splitlines()]
    assert len(traces) == len({t["key"] for t in traces}) == 13
    for i, item in enumerate(traces):
        card = item["key"].rsplit("-", 5)[0]
        assert item["resume"] == (i >= 6) and (item["agent"] == "helper" or original[card] == item["sid"])
    print("PASS 5 app launches, 13 unique process bindings, all original IDs retained", flush=True)
    (app.home / "delay-help").touch()
    app.run(6)
    assert not app.panes()
    later = (app.home / "launches.jsonl").read_text().splitlines()[len(traces) :]
    assert not any(cards[4]["id"] in line for line in later)
    print("PASS no process left after shutdown during batch resume", flush=True)
    (app.home / "delay-help").unlink()
    gate = app.home / "hold-first-frame"
    gate.touch()

    def release_frame(line):
        if line.startswith("REATTACHED "):
            gate.unlink()

    early = app.run(7, on_event=release_frame)[-1]
    started, resumed = [json.loads(t) for t in (app.home / "launches.jsonl").read_text().splitlines()[-2:]]
    assert not started["resume"] and resumed["resume"]
    assert started["sid"] == early["sid"] == resumed["sid"]
    assert app.panes() == {early["id"]: resumed["pid"]}
    print("PASS first turn, immediate kill and verified resume of the same ID", flush=True)
    twins = app.run(8)[-2:]
    for card, name in zip(twins, ("twin-a", "twin-b")):
        assert card["title"] == name and card["sid"] == (app.home / name).read_text()
    print("PASS simultaneous Codex rollouts matched both prompts and both original IDs", flush=True)


def installed(home, binary, artifacts):
    # No user config, login shell or credentials. Supply no prompt to Droid:
    # a real Factory sign-in is deliberately outside this offline test.
    from provider import setup

    commands = {
        "claude": ["--tools", "AskUserQuestion"],
        "droid": ["--no-telemetry", "--no-cloud-sync"],
        "codex": [],
        "pi": [
            "--no-approve",
            "--no-extensions",
            "--no-skills",
            "--no-mcp",
            "--no-tools",
            "--no-context-files",
            "--provider",
            "fixture",
            "--model",
            "fixture-model",
        ],
    }
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    server, env = setup(home, cwd)
    app = Desktop(home, binary, artifacts, env)
    source = (HERE / "installed.js").read_text()

    def event(line):
        if line.startswith("HOLD "):
            server.release.clear()
            server.status = "hold"
        elif line.startswith("ASK "):
            server.question = int(line.split()[-1])
        elif line.startswith("HTTP "):
            server.status = int(line.split()[-1])
            server.release.set()

    try:
        for agent, flags in commands.items():
            exe = shutil.which(agent)
            if not exe:
                raise RuntimeError("Missing installed executable: " + agent)
            version = subprocess.check_output([exe, "--version"], cwd=cwd, env=app.env, text=True, timeout=12)
            print(agent, version.strip(), flush=True)
            if agent == "claude":
                numbers = version.strip().split()[0].lstrip("v").split(".")
                if len(numbers) == 3 and all(n.isdigit() for n in numbers):
                    app.config["legacyClaude"] = tuple(map(int, numbers)) < (2, 1, 78)
                    if app.config["legacyClaude"]:
                        # 2.0 accepts --tools only in print mode. The loopback
                        # fixture supplies text responses only to these versions.
                        flags = []
            script(app.bin / agent, "exec " + shlex.join([exe, *flags]) + ' "$@"')
        cards = app.run(1, source, 245, event)
        ids = [c["sid"] for c in cards]
        pids = app.panes()
        assert len(ids) == len(set(ids)) == len(pids) == 4 and all(ids)
        assert [c["sid"] for c in app.run(2, source)] == ids
        assert app.panes() == pids
        print("PASS same 4 live PIDs and original IDs after app relaunch", flush=True)
        restored = app.run(3, source, 150, event)
        assert [c["sid"] for c in restored[:-1]] == ids
        assert set(pids.values()).isdisjoint(app.panes().values())
        assert all(
            (route, code) in server.calls
            for route in ("messages", "responses", "completions")
            for code in (200, 401, "hold")
        )
        print("PASS 4 IDs after server restart, all 4 continued; Droid login only", flush=True)
    finally:
        app.cleanup()
        server.release.set()
        server.shutdown()
        server.server_close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--installed", action="store_true", help="use installed CLI binaries and loopback model APIs"
    )
    parser.add_argument("--binary", type=Path, help="existing Tauri e2e build")
    parser.add_argument("--artifacts", type=Path, help="save fixture screenshots in this directory")
    args = parser.parse_args()
    binary = args.binary
    if not binary:
        subprocess.run(["npm", "run", "build"], cwd=APP, check=True)
        subprocess.run(
            [
                "cargo",
                "build",
                "--release",
                "--locked",
                "--features",
                "tauri/custom-protocol,e2e",
                "--bin",
                "vim-canvas",
            ],
            cwd=APP / "src-tauri",
            check=True,
        )
        binary = Path(os.environ.get("CARGO_TARGET_DIR", APP / "src-tauri/target")) / "release/vim-canvas"
    if args.artifacts:
        args.artifacts.mkdir(exist_ok=True, parents=True)
    with temporary_home("vc-tests-") as home:
        binary = binary.resolve(strict=True)
        artifacts = str(args.artifacts.resolve()) if args.artifacts else ""
        if args.installed:
            return installed(home, binary, artifacts)
        app = Desktop(home, binary, artifacts)
        try:
            lifecycle(app)
        finally:
            app.cleanup()


if __name__ == "__main__":
    main()
