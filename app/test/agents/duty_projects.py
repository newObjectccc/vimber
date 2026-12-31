"""Exercise the signed Work Station project picker in WKWebView with a private HOME and synthetic feed."""
import argparse
import json
from pathlib import Path

from linear import seed
from run import APP, HERE, Desktop, temporary_home


def scenario(home, binary, artifacts):
    app = Desktop(home, binary, artifacts)
    source = (HERE / "duty_projects.js").read_text()
    try:
        app.run("empty", source)
        seed(app, "baseline")
        workspace = home / "Workspace"
        file = app.data / "state.json"
        state = json.loads(file.read_text())
        for name in ["Client", "Docs", "Mobile", "Web"]:
            state["workspaces"].append(dict(name=name, path=str(workspace / name), color="#c984bb"))
        state["cards"] = [dict(id="c123456", ws=str(workspace / "Client"), agent="codex", title="Client review",
                               named=True, x=0, y=0, preview=[], startedAt=0, planned=True)]
        file.write_text(json.dumps(state))
        for i in range(1000):
            (workspace / "Many" / f"{i:04}").mkdir(parents=True)
        (workspace / "Alias").symlink_to(workspace / "Client", target_is_directory=True)
        app.run("pick", source)
        target = workspace / "工程 A" / "值班 目录" / "收件箱"
        saved = json.loads(file.read_text())
        assert target.is_dir() and saved["linearDuty"]["workspace"] == saved["ws"] == str(target)
        assert saved["linearDuty"]["mode"] == "notify" and "shownWorkspaces" not in saved
        assert not (home / "Cli").exists() and not (home / "Not committed").exists()
        assert len(saved["workspaces"]) == len({w["path"] for w in saved["workspaces"]}) == 7
        app.run("reopen", source)
        assert not app.panes()
        print("PASS five projects in :only, completion, create, cancel, persistence and zero CLI launches")
    finally:
        app.cleanup()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=APP / "src-tauri/target/debug/vim-canvas")
    parser.add_argument("--artifacts", type=Path)
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with temporary_home("vc-duty-projects-") as root:
        scenario(root, args.binary.resolve(), str(args.artifacts.resolve()) if args.artifacts else None)
