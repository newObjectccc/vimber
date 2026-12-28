"""Exercise two real signed plugin versions, native storage and manager UI."""
import argparse
import json
from pathlib import Path
import shutil
import tempfile

from run import Desktop, HERE


def scenario(home, binary, previous, upgrade, artifacts=None):
    releases = [json.loads(json.loads(p.read_text())["payload"]) for p in (previous, upgrade)]
    assert all(p["id"] == "work-station" for p in releases)
    versions = [p["version"] for p in releases]
    assert list(map(int, versions[1].split("."))) > list(map(int, versions[0].split(".")))
    root = home / "app"
    plugins = root / "Plugins"
    plugins.mkdir(parents=True)
    shutil.copy2(previous, plugins / "work-station.vimber")
    shutil.copy2(binary, root / binary.name)
    app = Desktop(home, root / binary.name, artifacts)
    app.config.update(before=versions[0], after=versions[1],
                      beforeMcp=releases[0].get("mcp"), afterMcp=releases[1].get("mcp"))
    source = (HERE / "driver_updates.js").read_text()
    local = app.data / "plugin-updates"
    local.mkdir()
    path = local / ("work-station-" + versions[1] + ".vimber")
    try:
        damaged = json.loads(upgrade.read_text())
        damaged["payload"] += " "
        path.write_text(json.dumps(damaged, ensure_ascii=False))
        app.run("damaged", source)
        shutil.copy2(upgrade, path)
        app.run("upgrade", source)
        path.unlink()
        app.run("resume", source)
        shutil.copy2(upgrade, path)
        app.run("locked", source)
        print("PASS signed package discovery, reject modification, queued install after restart without source, rollback and persistent pin", *versions)
    finally:
        app.cleanup()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("binary", "previous", "upgrade"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--artifacts", type=Path)
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vc-upgrade-") as temp:
        scenario(Path(temp).resolve(), args.binary.resolve(), args.previous, args.upgrade,
                 str(args.artifacts.resolve()) if args.artifacts else None)
