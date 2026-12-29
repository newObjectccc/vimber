"""python3 -B test/agents/image_preview.py <artifacts> [sample.png]"""

import json
import shutil
import struct
import sys
from pathlib import Path

from preview import run_preview
from run import APP


def prepare(home, cwd, config):
    icons = APP / "src-tauri/icons"
    sample = (Path(sys.argv[2]) if len(sys.argv) > 2 else icons / "icon.png").read_bytes()
    assert sample.startswith(b"\x89PNG\r\n\x1a\n")
    width, height = struct.unpack(">II", sample[16:24])
    config.update(width=width, height=height)
    (cwd / "docs").mkdir()
    shutil.copyfile(icons / "128x128.png", cwd / "docs/diagram.png")
    shutil.copyfile(icons / "128x128.png", cwd / "unlinked.png")

    def reply():
        rollout, = (home / ".codex/sessions").rglob("*.jsonl")
        with rollout.open() as log:
            sid = json.loads(log.readline())["payload"]["id"]
        folder = home / ".codex/generated_images" / sid
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / "exec-aaf10247-1671-401a-aa92-34bc12aaa1de.png"
        if not path.exists():
            path.write_bytes(sample)
        return (
            f"图片已保存到当前会话。\n\n[下载高清原图（{width} × {height}）]({path})"
            " · [项目配图](docs/diagram.png)"
        )

    return reply


if __name__ == "__main__":
    run_preview("image_preview.js", prepare)
