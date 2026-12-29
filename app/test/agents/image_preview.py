"""python3 -B test/agents/image_preview.py <artifacts> [sample.png]

Exercise the installed Codex TUI with a disposable HOME and a loopback-only
provider. No credentials, image generation or real conversations required.
"""

import json
import os
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

from provider import setup
from run import APP, HERE, Desktop, script


def main():
    out = Path(sys.argv[1]).resolve()
    out.mkdir(exist_ok=True, parents=True)
    binary = APP / os.getenv("VC_TEST_BINARY", "src-tauri/target/debug/vim-canvas")
    assert b"VIM_CANVAS_E2E" in binary.read_bytes(), "requires an e2e build"
    cli = shutil.which("codex")
    assert cli, "install Codex CLI to run the desktop preview test"
    icons = APP / "src-tauri/icons"
    sample = (Path(sys.argv[2]) if len(sys.argv) > 2 else icons / "icon.png").read_bytes()
    assert sample.startswith(b"\x89PNG\r\n\x1a\n")
    width, height = struct.unpack(">II", sample[16:24])
    with tempfile.TemporaryDirectory(prefix="vc-image-") as directory:
        home = Path(directory).resolve()
        cwd = home / "工程 with spaces"
        cwd.mkdir()
        server, env = setup(home, cwd)
        app = Desktop(home, binary, str(out), env)
        app.config.update(width=width, height=height)
        script(app.bin / "codex", "exec " + shlex.quote(cli) + ' "$@"')
        (app.data / "state.json").write_text(json.dumps({
            "workspaces": [{"path": str(cwd), "name": "Picture Lab", "color": "#78dce8"}],
            "ws": str(cwd), "alpha": 4, "appearance": {"fixed": "catppuccin-mocha", "system": False},
        }))
        (cwd / "docs").mkdir()
        shutil.copyfile(icons / "128x128.png", cwd / "docs/diagram.png")
        shutil.copyfile(icons / "128x128.png", cwd / "unlinked.png")

        def stream(kind, events, _body):
            assert kind == "responses"
            rollout, = (home / ".codex/sessions").rglob("*.jsonl")
            with rollout.open() as log:
                sid = json.loads(log.readline())["payload"]["id"]
            folder = home / ".codex/generated_images" / sid
            folder.mkdir(parents=True, exist_ok=True)
            path = folder / "exec-aaf10247-1671-401a-aa92-34bc12aaa1de.png"
            if not path.exists():
                path.write_bytes(sample)
            data = list(events)
            data[1]["item"]["content"][0]["text"] = (
                f"图片已保存到当前会话。\n\n[下载高清原图（{width} × {height}）]({path})"
                " · [项目配图](docs/diagram.png)"
            )
            yield from data

        server.stream_test = stream
        try:
            print(subprocess.check_output([cli, "--version"], env=app.env, cwd=cwd, text=True).strip())
            app.run(1, (HERE / "image_preview.js").read_text(), timeout=60)
        finally:
            app.cleanup()
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
