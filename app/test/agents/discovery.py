"""Live discovery, launch and reconnection through the macOS Tauri test build."""
import argparse
from pathlib import Path
import shlex
import shutil
import tempfile

from run import APP, Desktop, HERE, script


def scenario(home, binary, artifacts):
    local = home / "CLI with spaces"
    path = f"{local}:/usr/bin:/bin:/usr/sbin:/sbin"
    app = Desktop(home, binary, artifacts, {"PATH": path})
    for tool in ("tmux", "node"):
        (local / tool).symlink_to(shutil.which(tool))

    def cli(p, header=""):
        p.parent.mkdir(exist_ok=True, parents=True)
        script(p, header + r"""
printf '%s|%s|%s\n' "$VC_AGENT" "$*" "$PWD" >> "$HOME/launched"
printf 'ready %s [%s] pid=%s\n' "$VC_AGENT" "$*" "$$"
while IFS= read -r line; do
  [ "$line" != quit ] || exit 0
  if [ "$line" = still-here ]; then
    stty raw -echo
    printf 'ack still-here\r\n'
    exec cat > "$HOME/final-input"
  fi
  printf 'ack %s\n' "$line"
done""")

    kimi = home / ".kimi-code/bin/kimi"
    cli(kimi)
    # Opening a session asks some CLIs for their release. Answer with one that is too old for shared context.
    cli(local / "copilot", r'''if [ "$*" = --version ]; then
  echo asked >> "$HOME/versions"
  echo "GitHub Copilot CLI 1.0.60."
  exit
fi''')
    cli(local / "agent")
    cli(local / "dsh", "# distributed shell")
    cli(home / "Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin")
    another = home / "new login path"

    def event(line):
        if line.startswith("install "):
            assert not (home / "launched").exists() and not (home / "versions").exists(), "discovery executed an agent"
            cli(home / ".local/bin/zcode")
            cli(local / "dsh", "# @deepseek-ai/dsh")
        elif line.startswith("profile "):
            (home / ".dsh/profiles/tui").mkdir(parents=True)
        elif line.startswith("uninstall "):
            kimi.unlink()
        elif line.startswith("new-path "):
            cli(another / "mimo", 'test "$(vc-interpreter)" = "new"')
            script(another / "vc-interpreter", "echo new")
            shell = home / "login"
            source = shell.read_text()
            old = "export PATH=" + shlex.quote(path)
            assert old in source
            shell.write_text(source.replace(old, "export PATH=" + shlex.quote(str(another) + ":" + path)))
        elif line.startswith("broken-shell "):
            script(home / "login", "exit 1")

    try:
        app.run(1, (HERE / "discovery.js").read_text(), on_event=event)
        assert (home / "launched").read_text().splitlines() == [
            f"{agent}|{args}|{app.cwd}" for agent, args in
            [("kimi", ""), ("zcode", ""), ("dsh", "tui"), ("devin", ""), ("mimo", ""), ("copilot", "")]
        ]
        assert (home / "versions").read_text().splitlines() == ["asked"]
        assert (home / "final-input").read_bytes() == b"\x1b", "expected exactly one Escape before detach"
        print("PASS immediate return to the canvas delivers a single Escape byte")
        print("PASS 6 exact launches in project cwd, one version check on open, no probes or implicit restarts")
    finally:
        app.cleanup()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=APP / "src-tauri/target/release/vim-canvas")
    parser.add_argument("--artifacts", type=Path)
    opts = parser.parse_args()
    if opts.artifacts:
        opts.artifacts.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="vc-cli-") as tmp:
        scenario(Path(tmp).resolve(), opts.binary.resolve(strict=True),
                 str(opts.artifacts.resolve()) if opts.artifacts else "")
