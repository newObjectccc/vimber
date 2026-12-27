"""Native macOS smoke test. A private HOME, tmux socket and offline agent stubs."""
import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import time
import uuid

HERE = Path(__file__).resolve().parent
BINARY = HERE.parent / "src-tauri/target/release/vim-canvas"


def executable(path, body):
    path.write_text("#!/bin/sh\n" + body)
    path.chmod(0o700)


def run(home, output, binary=BINARY):
    project = home / "orders-api"
    other = home / "release"
    data = home / ".vim-canvas"
    socket = "vc-consensus-" + uuid.uuid4().hex
    login = home / "login"
    agents = home / "bin"
    init = home / ".config/nvim/init.lua"
    for folder in (agents, project, other, init.parent):
        folder.mkdir(parents=True)
    for name in ("pi", "claude", "droid", "codex"):
        executable(agents / name, r'''printf 'OFFLINE  ·  %s  ·  PID=%s\n' "$(basename "$0")" "$$"
printf '%s\n' "$@" > "$VC_STATUS_DIR/$VC_SESSION.args"
exec /bin/cat
''')
    init.write_text('vim.o.laststatus = 2\nvim.o.statusline = "VC-MARKDOWN %f %m %y"\n')
    bins = [str(agents)]
    for tool in ("tmux", "nvim"):
        if not shutil.which(tool):
            raise RuntimeError(f"{tool} is required")
        bins.append(str(Path(shutil.which(tool)).parent))
    path = ":".join(bins + ["/usr/bin", "/bin"])
    executable(login, f"export PATH={shlex.quote(path)}\n" + r'''export SHELL=/bin/sh
export XDG_CONFIG_HOME="$HOME/.config"
export XDG_STATE_HOME="$HOME/.local/state"
export XDG_DATA_HOME="$HOME/.local/share"
printf '__VC_ENV__\0'
/usr/bin/env -0
''')
    script = home / "test.js"
    log = data / "e2e.log"
    env = {k: os.environ[k] for k in ("LOGNAME", "USER", "TMPDIR") if k in os.environ}
    env.update(HOME=str(home), PATH=path, SHELL=str(login), LANG="en_US.UTF-8",
               VIM_CANVAS_HOME=str(data), VIM_CANVAS_SOCKET=socket, VIM_CANVAS_E2E=str(script))

    def launch(stage):
        config = dict(project=str(project), other=str(other), stage=stage, output=output)
        script.write_text("window.consensusFixture=" + json.dumps(config) + ";\n" +
                          (HERE / "consensus.e2e.js").read_text())
        if log.exists():
            log.write_text("")
        process = subprocess.Popen([binary], cwd=home, env=env)
        end = time.monotonic() + 50
        try:
            text = ""
            while time.monotonic() < end:
                if process.poll() is not None:
                    raise RuntimeError(f"app exited unexpectedly: {process.returncode}")
                text = log.read_text() if log.exists() else ""
                if "FAIL " in text:
                    time.sleep(0.6)  # let the failure screenshot finish
                    raise AssertionError(text)
                if "DONE " + stage in text:
                    print(text, end="", flush=True)
                    return
                time.sleep(0.15)
            raise TimeoutError(f"Native test did not finish. Use the e2e,tauri/custom-protocol build.\n{text}")
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

    def state():
        return json.loads((data / "state.json").read_text())

    def emit(card, doc=None, stale=False):
        run = json.loads((data / "status" / (card["id"] + ".run")).read_text())
        key = run["key"] if not stale else card["id"] + "-" + str(uuid.uuid4())
        context = dict(env, VC_STATUS_DIR=str(data / "status"), VC_SESSION=key, VC_CARD_ID=card["id"])
        args = [data / "hooks/vc-consensus.sh"] + ([doc] if doc else [])
        return subprocess.check_output(args, input="", env=context, cwd=project, text=True, timeout=5)

    try:
        launch("create")
        first, second = state()["cards"]
        note_id = first["consensus"][0]
        file, = (data / "consensus").glob("*/" + note_id + ".md")
        assert "同一个幂等键" in file.read_text() and "草稿" not in file.read_text()
        assert "同一个幂等键" not in json.dumps(state(), ensure_ascii=False)
        assert "同一个幂等键" in emit(first) and "同一个幂等键" in emit(second)
        assert file.read_text() == emit(first, note_id)
        assert emit(first, stale=True) == emit(first, note_id, stale=True) == ""
        print("PASS superseded launches cannot read current links or document contents")
        assert not list(project.iterdir()) and not list(other.iterdir())
        print("PASS only one copy in app data, no project writes, saved text in both prompt hooks")
        launch("reopen")
        notice = emit(first)
        assert "均已失效" in notice and note_id not in notice and "订单" not in notice
        assert emit(first) == emit(first, note_id) == ""
        assert "校验订单版本" in emit(second)
        assert emit(second, note_id) == file.read_text()
        print("PASS one content-free revocation, old link rejected for prompt and full read, edited text available to second session")
        # Atomic saves use distinct temporary files. Keep existing log files
        # writable and block creation of new state revisions in our fixture.
        persisted = state()
        data.chmod(0o500)
        try:
            launch("writeError")
            assert state() == persisted
        finally:
            data.chmod(0o700)
        file.rename(file.with_suffix(".moved"))
        assert "均已失效" in emit(second)
        assert emit(second) == "" and emit(second, note_id) == ""
        launch("missing")
        assert not file.exists() and all(not c["consensus"] for c in state()["cards"])
        print("PASS no output for missing Markdown, no phantom files or links")
        (agents / "tmux").symlink_to(shutil.which("tmux"))
        login.write_text(login.read_text().replace(path, str(agents) + ":/usr/bin:/bin"))
        launch("noEditor")
        new_id = state()["cur"]
        assert new_id != note_id and len(list((data / "consensus").glob("*/" + new_id + ".md"))) == 1
    finally:
        subprocess.run(["tmux", "-L", socket, "kill-server"], env=env,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=BINARY, help="path to a local e2e build")
    parser.add_argument("--output", type=Path, help="directory for native screenshots")
    args = parser.parse_args()
    if not args.binary.is_file() or b"VIM_CANVAS_E2E" not in args.binary.read_bytes():
        parser.error("Build vim-canvas with --features e2e,tauri/custom-protocol first")
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vc-markdown-", dir="/tmp") as root:
        run(Path(root).resolve(), str(args.output.resolve()) if args.output else None, args.binary.resolve())
