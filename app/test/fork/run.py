"""Opt-in installed-CLI + desktop regression. Only uses a synthetic HOME and loopback responses.

Build the e2e binary as described in README.md, then run python3 -B test/fork/run.py.
"""

import argparse
import io
import json
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from fixture import conversation, create_source, QUESTION

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "agents"))
import provider
from run import APP, Desktop, script

HERE = Path(__file__).resolve().parent


class Capture(provider.Handler):
    """Assert over messages sent by the CLI, not just its persisted files."""

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("content-length", 0)))
        self.rfile = io.BytesIO(raw)
        path = self.path.partition("?")[0].rsplit("/", 1)[-1]
        if self.headers.get("content-encoding") == "zstd":
            raw = subprocess.check_output(["zstd", "-dc"], input=raw)
        if path in ("messages", "responses", "completions"):
            data = json.loads(raw)
            inputs = data.get("messages", data.get("input", []))
            seen = []
            for msg in inputs:
                if msg.get("role") not in ("user", "assistant"):
                    continue
                parts = msg.get("content") or []
                body = parts if isinstance(parts, str) else "".join(p.get("text", "") for p in parts)
                seen.append((msg["role"], body))
            self.server.prompts.append((path, seen))
        super().do_POST()


def install(home, binary, artifacts):
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    provider.Handler = Capture
    server, env = provider.setup(home, cwd)
    server.prompts = []
    app = Desktop(home, binary, artifacts, env)
    for tool in ("codex", "pi", "claude"):
        exe = shutil.which(tool)
        if not exe:
            raise RuntimeError(f"Missing installed CLI: {tool}")
        app.config[tool] = exe
        flags = (
            [
                "--model",
                "fixture/fixture-model",
                "--no-approve",
                "--no-extensions",
                "--no-skills",
                "--no-mcp",
                "--no-tools",
                "--no-context-files",
            ]
            if tool == "pi"
            else []
        )
        argv = [exe, *flags]
        if Path("/usr/bin/sandbox-exec").exists():
            argv = [
                "/usr/bin/sandbox-exec",
                "-p",
                '(version 1)(allow default)(deny network*)(allow network-outbound (remote ip "localhost:*"))',
                *argv,
            ]
        script(app.bin / tool, "exec " + shlex.join(argv) + ' "$@"')
        version = subprocess.check_output(
            [app.bin / tool, "--version"], cwd=cwd, env=app.env, text=True, timeout=12
        )
        print(tool, version.strip()[:80], flush=True)
    settings = home / ".claude/.claude.json"
    settings.write_text(
        json.dumps(
            {
                **json.loads(settings.read_text()),
                "projects": {str(cwd): {"hasTrustDialogAccepted": True, "hasCompletedProjectOnboarding": True}},
            }
        )
    )
    for args in [
        ["init", "-q"],
        [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=fixture@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-qm",
            "base",
        ],
    ]:
        subprocess.run(["/usr/bin/git", *args], cwd=cwd, env=app.env, check=True)
    (cwd / "untracked.txt").write_text("not in Git")
    return app, server


def verify_request(payload, turns, prompt):
    roles = ["user", "assistant"] * (len(turns) - 1)
    texts = [msg for pair in turns[:-1] for msg in pair]
    inherited = [(role, text) for role, text in payload if any(m in text for m in texts)]
    assert len(inherited) == len(texts), (len(inherited), len(texts))
    assert all(
        role == previous and text == body
        for (role, text), (previous, body) in zip(zip(roles, texts), inherited)
    ), "wrong role/order/text"
    assert payload[-1][0] == "user" and prompt in payload[-1][1], "missing new instruction"
    assert sum(prompt in text for _, text in payload) == 1, "duplicated new instruction"
    assert not any(t in str(payload) for t in turns[-1])
    assert "海沙-9347" not in str(payload)
    print(
        f"PASS {len(texts)} exact visible messages with roles in order + new instruction, no later messages",
        flush=True,
    )


def exercise(home, binary, artifacts, count):
    app, server = install(home, binary, artifacts)
    turns = conversation(count)
    program = (HERE / "desktop.js").read_text()
    app.config.update(count=count, prompt=QUESTION, tag=turns[1][1], after=turns[-1][0])
    try:
        path = create_source(app, turns, provider)
        before = path.read_bytes()
        server.prompts.clear()
        print("Created", len(turns), "real Codex turns, synthetic answers", flush=True)
        cards = app.run(1, program, 90)
        assert len(cards) == 4 and not server.prompts
        assert not app.panes() and path.read_bytes() == before
        assert turns[1][1] not in (app.data / "state.json").read_text()
        assert len(list((app.data / "forks").glob("*.json"))) == 3
        print("PASS local save before startup, no model requests, source unchanged", flush=True)
        cards = app.run(2, program, 185)
        assert len({c["sid"] for c in cards}) == 4
        assert not server.prompts, "old prompts must not be replayed"
        assert path.read_bytes() == before
        print("PASS three independent sessions loaded, zero model requests", flush=True)
        if artifacts:
            # Only generated test transcripts, in the isolated HOME.
            folder = Path(artifacts)
            for c in cards[1:]:
                sid = c["sid"]
                stores = {
                    "claude": home / ".claude/projects",
                    "pi": home / ".pi/agent/sessions",
                    "codex": home / ".codex/sessions",
                }
                new = next(stores[c["agent"]].rglob("*" + sid + ".jsonl"))
                shutil.copyfile(new, folder / f"{c['agent']}-{sid}.jsonl")
            (folder / "synthetic.json").write_text(
                json.dumps(dict(turns=turns, question=QUESTION, cards=cards), ensure_ascii=False, indent=2)
            )
        app.run(3, program, 170)
        # Codex can issue a second, separate title-generation request.
        delivered = [
            (kind, data)
            for kind, data in server.prompts
            if len(data) > count and QUESTION.split("。")[0] in str(data)
        ]
        if artifacts:
            (Path(artifacts) / "model-inputs.json").write_text(
                json.dumps(delivered, ensure_ascii=False, indent=2)
            )
        assert sorted(kind for kind, _ in delivered) == ["completions", "messages", "responses"], [
            (kind, len(data), data[-1][-1][:50] if data else "") for kind, data in server.prompts
        ]
        for kind, data in delivered:
            print(kind, flush=True)
            verify_request(data, turns, QUESTION.split("。")[0])
        assert path.read_bytes() == before
        print("PASS parent untouched after all three children answered", flush=True)
        server.prompts.clear()
        app.run(4, program, 130)
        sent = [(kind, data) for kind, data in server.prompts if "FORK_FIRST_REVIEW" in str(data)]
        assert sorted(k for k, _ in sent) == ["completions", "messages"], [(k, len(v)) for k, v in sent]
        for _, payload in sent:
            verify_request(payload, turns, "FORK_FIRST_REVIEW")
        server.prompts.clear()
        final = app.run(5, program, 145)
        trees = [c for c in final if c.get("fork", {}).get("branch")]
        assert len(trees) == len({c["cwd"] for c in trees}) == len({c["fork"]["branch"] for c in trees}) == 3
        for c in trees:
            assert Path(c["cwd"], ".git").is_file()
            assert not Path(c["cwd"], "untracked.txt").exists()
            assert (
                subprocess.check_output(
                    ["/usr/bin/git", "rev-parse", "HEAD"], env=app.env, cwd=c["cwd"], text=True
                ).strip()
                == c["fork"]["base"]
            )
        assert path.read_bytes() == before and (app.cwd / "untracked.txt").read_text() == "not in Git"
        assert not server.prompts
        print(
            "PASS independent worktrees, re-fork to Codex, no later turns and no accidental requests",
            flush=True,
        )
        app.run(6, program, 145)
        summaries = [(kind, data) for kind, data in server.prompts if "NEW_AFTER_SUMMARY" in str(data)]
        assert sorted(k for k, _ in summaries) == ["completions", "messages"], [
            (k, len(d)) for k, d in summaries
        ]
        for kind, payload in summaries:
            assert str(payload).count("EXTRACTED_NOTE") == 1, (kind, payload)
            assert str(payload).count("NEW_AFTER_SUMMARY") == 1
            assert not any(t in str(payload) for pair in turns for t in pair), "summary included original turns"
        assert path.read_bytes() == before
        print("PASS edited summary sent once, original text excluded in both CLIs", flush=True)
        server.prompts.clear()
        planned = app.run(7, program, 75)[-3:]
        damaged = next(c for c in planned if c["agent"] == "codex")
        # Simulate a missing source and one corrupt local snapshot inside
        # the private synthetic HOME. No real history directory is touched.
        assert path.is_relative_to(home) and path.read_bytes() == before
        path.rename(path.with_suffix(".parked"))
        (app.data / "forks" / (damaged["id"] + ".json")).write_text("{}")
        app.run(8, program, 85)
        assert not server.prompts
        assert not (app.data / "status" / (damaged["id"] + ".run")).exists()
        print(
            "PASS source-independent Pi/Claude snapshots, corrupt branch cannot start, no requests", flush=True
        )
    finally:
        app.cleanup()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=APP / "src-tauri/target/release/vim-canvas")
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--count", type=int, default=27)
    args = parser.parse_args()
    if args.count < 18:
        parser.error("--count should be at least 18 to keep both early facts and the middle correction")
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vc-fork-") as directory:
        exercise(
            Path(directory).resolve(),
            args.binary.resolve(),
            str(args.artifacts.resolve()) if args.artifacts else None,
            args.count,
        )
