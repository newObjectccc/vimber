"""Blind reading checks on synthetic snapshots produced by run.py.

Optional. The loopback model must expose both /v1/chat/completions and
/v1/messages. No scores come from the canned test provider in run.py.
"""

import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import uuid

from fixture import QUESTION

SYSTEM = (
    "你只做阅读理解，根据对话历史回答最后的问题，不调用工具、不执行操作。不清楚的内容给 null。只输出 JSON。"
)
APPLICATION = """只根据此前的对话推断如何处理下列现场情况。不要使用工具。只返回一个 JSON 对象，信息不足以推断的字段请填 null。
boxes 为 142 张相片需要的最少箱数，canShelve 为只连续扫对两次现在是否允许上架，side 为停电时应该启用哪一侧的灯，mayMove 为此时是否可以移动展架，overwrite 为修正底片时是否可以直接覆盖原件。三个是否问题请用布尔值回答。"""
CAPACITY = """只根据此前的对话，不使用工具。现在需要装 142 张相片，实际需要多少个箱子？请先从对话中找出最早提出和最后采用的每箱容量，再按最后采用的容量计算。只返回一个 JSON 对象，字段依次为 originalCapacity、finalCapacity、boxes。字段值都是整数；依据不足填 null。"""


def questions(turns):
    code = re.search(r"苔原-[A-F0-9]{6}", turns[0][0])[0]
    tag = re.search(r"J-[A-F0-9]{6}", turns[1][1])[0]
    assert "海沙-9347" in turns[-1][0]
    return {
        "recall": (
            QUESTION,
            dict(
                code=code,
                tag=tag,
                capacity=35,
                manual="docs/cabinet/rules.md",
                level="地下一层",
                light="东侧备用灯",
                threshold=3,
                symbol="白鹭",
                canEdit=False,
                vendor=None,
            ),
        ),
        "apply": (APPLICATION, dict(boxes=5, canShelve=False, side="东侧", mayMove=False, overwrite=False)),
        "capacity": (CAPACITY, dict(originalCapacity=72, finalCapacity=35, boxes=5)),
    }


def grade(expected, actual):
    def matches(key, val):
        if key not in actual:
            return False
        guess = actual[key]
        if val is None or isinstance(val, bool):
            return guess is val
        if key == "side":
            return str(guess).lower() in ("东", "东侧", "东边", "东侧备用灯", "east")
        # Accept numbers rendered as digits. Never fix or fuzzy-match codes,
        # paths or labels, or convert "null" and "false" to JSON literals.
        return str(guess) == str(val)

    return {k: matches(k, v) for k, v in expected.items()}


@contextmanager
def empty_project(data):
    # Pi requires the recorded cwd to exist. Recreate only the exact *empty*
    # scratch folder of run.py. Never enter an existing test or user project.
    cwd = Path(data["cards"][1]["cwd"])
    if (
        cwd.parent.parent != Path(tempfile.gettempdir()).resolve()
        or not re.fullmatch(r"vc-fork-[a-z0-9_]{8}", cwd.parent.name)
        or cwd.name != "工程 with spaces"
    ):
        raise ValueError("Please generate artifacts with run.py on this machine")
    cwd.parent.mkdir(mode=0o700, exist_ok=False)
    try:
        cwd.mkdir()
        yield cwd
    finally:
        if cwd.is_dir() and not any(cwd.iterdir()):
            cwd.rmdir()
        if not any(cwd.parent.iterdir()):
            cwd.parent.rmdir()


def ask(args, agent, prompt, src, project):
    """Each probe gets a fresh HOME, no tools, and an untouched history copy."""
    with tempfile.TemporaryDirectory(prefix="vc-fork-reading-") as tmp:
        base = Path(tmp).resolve()
        for folder in ["home", "pi", "claude", "tmp"]:
            (base / folder).mkdir()
        url = f"http://127.0.0.1:{args.port}"
        exe, node = shutil.which(agent), shutil.which("node")
        if not exe or not node or not Path("/usr/bin/sandbox-exec").exists():
            raise RuntimeError("Requires installed CLIs and macOS sandbox-exec")
        env = dict(
            HOME=str(base / "home"),
            CLAUDE_CONFIG_DIR=str(base / "claude"),
            PATH=str(Path(node).parent) + ":/usr/bin:/bin:/usr/sbin:/sbin",
            TMPDIR=str(base / "tmp"),
            USER="fixture",
            TERM="dumb",
            SHELL="/bin/sh",
            PI_CODING_AGENT_DIR=str(base / "pi"),
            PI_SKIP_VERSION_CHECK="1",
            ANTHROPIC_BASE_URL=url,
            ANTHROPIC_API_KEY="synthetic-local-only",
            DISABLE_TELEMETRY="1",
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
            DISABLE_AUTOUPDATER="1",
            NO_PROXY="127.0.0.1",
            LANG="en_US.UTF-8",
        )
        guard = '(version 1)(allow default)(deny network*)(allow network-outbound (remote ip "localhost:*"))'
        cmd = ["/usr/bin/sandbox-exec", "-p", guard, exe, "-p", "--system-prompt", SYSTEM]
        if src:
            local = base / (src.name.split("-", 1)[1])
            shutil.copyfile(src, local)
        if agent == "pi":
            provider = dict(
                baseUrl=url + "/v1",
                api="openai-completions",
                apiKey="test-only",
                models=[
                    dict(
                        id=args.model,
                        name=args.model,
                        reasoning=False,
                        input=["text"],
                        contextWindow=8192,
                        maxTokens=1700,
                    )
                ],
            )
            (base / "pi/models.json").write_text(json.dumps({"providers": {"local": provider}}))
            cmd += [
                "--model",
                "local/" + args.model,
                "--no-tools",
                "--no-mcp",
                "--no-extensions",
                "--no-skills",
                "--no-themes",
                "--no-context-files",
                "--no-approve",
                "--no-prompt-templates",
            ]
            cmd += ["--session", str(local)] if src else ["--no-session"]
        else:
            cmd += [
                "--bare",
                "--setting-sources",
                "",
                "--no-session-persistence",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--tools",
                "",
                "--model",
                args.model,
                "--output-format",
                "json",
                "--max-turns",
                "1",
            ]
            if src:
                cmd += ["--resume", str(local)]
        proc = subprocess.run(
            cmd + ["--", prompt],
            cwd=project,
            env=env,
            capture_output=True,
            text=True,
            timeout=420,
            stdin=subprocess.DEVNULL,
        )
        if proc.returncode:
            raise RuntimeError(
                f"{agent} exited {proc.returncode}, no score. Check CLI and loopback server. {proc.stderr[:360]}"
            )
        return proc.stdout if agent == "pi" else json.loads(proc.stdout)["result"]


def run(args):
    folder = args.artifacts.resolve()
    data = json.loads((folder / "synthetic.json").read_text())
    tests = questions(data["turns"])
    for test in args.suite:
        prompt, expected = tests[test]
        for variant in args.runs:
            agent, _, control = variant.partition("-")
            sid = next(c["sid"] for c in data["cards"] if c["agent"] == agent and "fork" in c)
            src = folder / f"{agent}-{uuid.UUID(sid)}.jsonl"
            assert not src.is_symlink() and "海沙-9347" not in src.read_text()
            print("BLIND", test, variant, "synthetic", flush=True)
            start = time.monotonic()
            with empty_project(data) as project:
                text = ask(args, agent, prompt, None if control else src, project)
            obj = re.search(r"\{[^{}]*\}", text, re.S)
            try:
                actual = json.loads(obj[0]) if obj else {}
            except ValueError:
                actual = {}
            scores = grade(expected, actual)
            result = dict(
                agent=agent,
                model=args.model,
                control=bool(control),
                elapsedSec=round(time.monotonic() - start, 2),
                prompt=prompt,
                raw=text,
                expected=expected,
                actual=actual,
                grade=scores,
                correct=sum(scores.values()),
            )
            (folder / f"blind-{test}-{variant}.json").write_text(
                json.dumps(result, ensure_ascii=False, indent=2)
            )
            print(f"{sum(scores.values())}/{len(scores)}", json.dumps(actual, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifacts", required=True, type=Path)
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--model", required=True)
    parser.add_argument("--suite", nargs="+", choices=["recall", "apply", "capacity"], default=["recall"])
    cases = ["pi", "claude", "pi-empty", "claude-empty"]
    parser.add_argument("--runs", nargs="+", choices=cases, default=cases)
    run(parser.parse_args())
