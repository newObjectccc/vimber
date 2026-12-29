"""Common harness for image and HTML document tests.

Exercise the installed Codex TUI with a disposable HOME and a loopback-only
provider. No credentials, image generation or real conversations required.
"""

import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from provider import setup
from run import APP, HERE, Desktop, script


def run_preview(scenario, prepare):
    out = Path(sys.argv[1]).resolve()
    out.mkdir(exist_ok=True, parents=True)
    binary = APP / os.getenv("VC_TEST_BINARY", "src-tauri/target/debug/vim-canvas")
    assert b"VIM_CANVAS_E2E" in binary.read_bytes(), "requires an e2e build"
    cli = shutil.which("codex")
    assert cli, "install Codex CLI to run the desktop preview test"
    with tempfile.TemporaryDirectory(prefix="vc-preview-") as directory:
        home = Path(directory).resolve()
        cwd = home / "工程 with spaces"
        cwd.mkdir()
        server, env = setup(home, cwd)
        app = Desktop(home, binary, str(out), env)
        # The test provider has no hooks. Suppress the optional review screen
        # in this temporary CLI to avoid racing it with the first keystroke.
        script(app.bin / "codex", "exec " + shlex.quote(cli) + ' -c features.hooks=false "$@"')
        (app.data / "state.json").write_text(json.dumps({
            "workspaces": [{"path": str(cwd), "name": "Preview Lab", "color": "#78dce8"}],
            "ws": str(cwd), "alpha": 4, "appearance": {"fixed": "catppuccin-mocha", "system": False},
        }))
        reply = prepare(home, cwd, app.config)

        def stream(kind, events, _body):
            assert kind == "responses"
            data = list(events)
            data[1]["item"]["content"][0]["text"] = reply()
            yield from data

        server.stream_test = stream
        try:
            print(subprocess.check_output([cli, "--version"], env=app.env, cwd=cwd, text=True).strip())
            driver = (HERE / "preview.js").read_text() + "\n" + (HERE / scenario).read_text()
            app.run(1, driver, timeout=85)
        finally:
            app.cleanup()
            server.shutdown()
            server.server_close()
