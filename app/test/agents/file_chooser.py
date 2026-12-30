"""The three native file choosers, before and after the running app is replaced.

macOS refuses to open a chooser once the running program's file is gone, which
is what an update leaves behind. The app has to say so and keep running.
"""
import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from run import APP, HERE, Desktop, script


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("artifacts", type=Path)
    out = parser.parse_args().artifacts.resolve()
    out.mkdir(exist_ok=True, parents=True)
    binary = APP / os.getenv("VC_TEST_BINARY", "src-tauri/target/debug/vim-canvas")
    assert b"VIM_CANVAS_E2E" in binary.read_bytes(), "requires an e2e build"
    with tempfile.TemporaryDirectory(prefix="vc-chooser-") as temporary:
        home = Path(temporary).resolve()
        program, library = home / "vim-canvas", home / "file_chooser.dylib"
        shutil.copy2(binary, program)
        subprocess.run(
            ["cc", "-dynamiclib", "-fobjc-arc", "-framework", "AppKit", HERE / "file_chooser.m", "-o", library],
            check=True,
        )
        app = Desktop(home, program, str(out))
        script(app.bin / "helper", "exec cat")
        (app.data / "state.json").write_text(json.dumps({
            "workspaces": [{"path": str(app.cwd), "name": "Atlas", "color": "#a6e3a1"}],
            "ws": str(app.cwd), "language": "zh-CN",
        }))
        files = home / "Downloads"
        files.mkdir()
        for name in ("first.html", "second.html"):
            (files / name).write_text("<h1>" + name + "</h1>")
        (files / "panel.vimber").write_text("{}")
        app.config["files"] = str(files)
        app.env["DYLD_INSERT_LIBRARIES"] = str(library)

        def update(line):
            if line.startswith("REPLACE "):
                old = home / "old"
                program.rename(old)
                shutil.copy2(binary, program)
                old.unlink()
                (files / "replaced").mkdir()

        source = (HERE / "file_chooser.js").read_text()
        try:
            # An empty answer is Cancel.
            answers = ["", "first.html", "second.html", "", ".", "", "panel.vimber"]
            app.env["VC_CHOOSER_ANSWERS"] = "\n".join(name and str(files / name) for name in answers)
            app.run(1, source)
            app.env["VC_CHOOSER_ANSWERS"] = ""
            app.run(2, source, on_event=update)
        finally:
            app.cleanup()


if __name__ == "__main__":
    main()
