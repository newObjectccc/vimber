"""Offline macOS smoke test. Uses private tmux, synthetic cards and real RSS."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import uuid

HERE = Path(__file__).resolve().parent
APP = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else HERE.parents[1] / "src-tauri/target/debug/vim-canvas"
ROOT = Path(subprocess.check_output(
    ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=HERE, text=True
).strip()).parent
RUNS = ROOT / ".e2e/runs"
RUNS.mkdir(exist_ok=True, parents=True)
if not (RUNS / ".gitignore").exists():
    (RUNS / ".gitignore").write_text("*\n")
OUT = Path(tempfile.mkdtemp(prefix="resources-", dir=RUNS))
SOCKET = "resources-" + uuid.uuid4().hex[:12]
MB = 1024**2

# Use a real child, change only its resident allocation, and leave a second
# card and a companion pane alive for independent attribution checks.
WORKER = """
import mmap, os, subprocess, sys, time
from pathlib import Path
home = Path.home()
role = sys.argv[1]
def allocate(mb):
    buf = mmap.mmap(-1, mb * 1024 * 1024)
    for i in range(0, len(buf), 4096):
        buf[i] = 1
    return buf
block = allocate({'build': 24, 'worker': 12, 'search': 36, 'editor': 8}[role])
(home / role).write_text(str(os.getpid()))
if role == 'build':
    subprocess.Popen([sys.executable, '-I', '-u', __file__, 'worker'])
    print('Building desktop client…')
if role == 'search':
    print('Index is up to date.')
extra = None
while True:
    if role == 'worker':
        if extra is None and (home / 'grow').exists():
            extra = allocate(64)
        if extra is not None and not (home / 'grow').exists():
            extra.close()
            extra = None
    for buf in [block, extra]:
        if buf:
            for i in range(0, len(buf), 4096):
                buf[i] = 1
    time.sleep(.12)
"""


def main(home):
    data = home / "canvas"
    data.mkdir()
    ws = home / "atlas"
    ws.mkdir()
    (home / "bin").mkdir()
    (home / "bin/tmux").symlink_to(shutil.which("tmux"))
    (home / "worker.py").write_text(WORKER)
    (home / "shell").write_text(
        '#!/bin/sh\nif [ "$1" != "-ilc" ]; then exec /bin/sh "$@"; fi\n'
        """printf '__VC_ENV__\\0'\n/usr/bin/env -0\n"""
    )
    (home / "shell").chmod(0o700)
    env = dict(HOME=str(home), VIM_CANVAS_HOME=str(data), VIM_CANVAS_SOCKET=SOCKET,
               VIM_CANVAS_E2E=str(home / "driver.js"), SHELL=str(home / "shell"),
               PATH=str(home / "bin") + ":/usr/bin:/bin", LANG="en_US.UTF-8")
    cards = [
        dict(id=role, title=title, ws=str(ws), agent=agent, x=-366 + i * 392, y=-110,
             named=True, startedAt=1000, preview=[], sid=str(uuid.uuid4()))
        for i, (role, title, agent) in enumerate([
            ("build", "桌面端构建", "claude"), ("search", "索引优化", "droid"),
        ])
    ]
    cards.append(dict(id="memo", kind="note", agent="note", title="发布清单", body="- [ ] 验收", ws=str(ws), x=-366, y=130))
    (data / "state.json").write_text(json.dumps(dict(
        ws=str(ws), workspaces=[dict(path=str(ws), name="atlas", color="#fc9867")],
        cards=cards, cur="build", alpha=3,
    )))
    (data / "config").write_text("background_opacity 1\nbackground_blur 0\n")
    (home / "driver.js").write_text((HERE / "resources.js").read_text().replace("SNAP_DIR", str(OUT)))

    def tmux(*args):
        subprocess.run(["tmux", "-L", SOCKET, "-f", "/dev/null", *args], cwd=ws, env=env, check=True)

    def rss(*roles):
        ids = ",".join((home / role).read_text() for role in roles)
        out = subprocess.check_output(["/bin/ps", "-o", "rss=", "-p", ids], text=True)
        assert len(out.split()) == len(roles)
        return sum(map(int, out.split())) * 1024

    proc = None
    try:
        for card, role in [("build", "build"), ("build-nvim", "editor"), ("search", "search")]:
            tmux("new-session", "-d", "-s", "vc-" + card, sys.executable, "-I", "-u", str(home / "worker.py"), role)
        with (OUT / "app.log").open("w") as output:
            proc = subprocess.Popen([APP], cwd=ws, env=env, stdout=output, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 70
        log = data / "e2e.log"
        checked = 0
        while time.monotonic() < deadline and proc.poll() is None:
            time.sleep(.06)
            if not log.exists():
                continue
            lines = log.read_text().splitlines()
            for line in lines[checked:]:
                print(line, flush=True)
                checked += 1
                if line.startswith("FAIL"):
                    raise AssertionError(line)
                if line == "DONE":
                    assert checked == 5
                    return
                sample = json.loads(line)
                current = rss("build", "worker", "editor")
                control = rss("search") if sample["step"] != "stopped" else None
                df = subprocess.check_output(["/bin/df", "-k", str(home)], text=True).splitlines()[-1].split()
                free = int(df[3]) * 1024
                print("system bytes", dict(build=current, search=control, free=free, total=int(df[1]) * 1024), flush=True)
                assert sample["build"]["processes"] == 3
                assert abs(sample["build"]["bytes"] - current) < 4 * MB
                if control:
                    assert sample["search"]["processes"] == 1
                    assert abs(sample["search"]["bytes"] - control) < 4 * MB
                else:
                    assert sample["search"] is None
                assert sample["disk"]["total"] == int(df[1]) * 1024
                # Other processes can be writing to the same APFS container.
                assert abs(sample["disk"]["available"] - free) < 256 * MB
                if sample["step"] == "baseline":
                    (home / "grow").touch()
                elif sample["step"] == "grown":
                    (home / "grow").unlink()
                elif sample["step"] == "released":
                    tmux("kill-session", "-t", "=vc-search")
        raise RuntimeError(f"app failed or timed out ({proc.poll()})")
    finally:
        if proc and proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=6)
        subprocess.run(["tmux", "-L", SOCKET, "kill-server"], env=env, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    print("Evidence", OUT, flush=True)
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="vimber-res-") as tmp:
        main(Path(tmp).resolve())
