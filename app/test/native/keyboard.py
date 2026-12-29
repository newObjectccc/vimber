#!/usr/bin/env python3
"""Offline isolated real Tauri, tmux, nvim. No user credentials or agent binaries."""

import json
import os
import tempfile
import sys
import time
import subprocess
import shutil
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = Path(os.environ.get("VC_TEST_BINARY", HERE.parents[1] / "src-tauri/target/release/vim-canvas")).resolve()
if sys.platform != "darwin" or not APP.exists():
    raise SystemExit(
        "Build the macOS Tauri binary with tauri/custom-protocol,e2e first."
    )
# Store only synthetic data. The test never reads or changes real app state.
git_common = Path(
    subprocess.check_output(
        ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
        cwd=HERE,
        text=True,
    ).strip()
)
runs = git_common.parent / ".e2e/runs"
runs.mkdir(parents=True, exist_ok=True)
ignore = runs / ".gitignore"
if not ignore.exists():
    ignore.write_text("*\n")
OUT = Path(tempfile.mkdtemp(prefix="keyboard-native-", dir=runs))
print(f"Evidence {OUT}", flush=True)
key = "vk-" + uuid.uuid4().hex[:12]
temp = Path(tempfile.mkdtemp(prefix="vk-", dir="/tmp")).resolve()
home = temp / "home"
data = home / "canvas"
binpath = home / "bin"
ws = home / "atlas"


def put(path, body):
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(body)


def setup():
    ws.mkdir(exist_ok=True, parents=True)
    binpath.mkdir(exist_ok=True)
    subprocess.run(
        ["cc", "-O1", str(HERE / "agent.c"), "-o", str(temp / "fixture-cli")],
        check=True,
    )
    for program in ["claude", "codex", "droid", "pi"]:
        shutil.copy2(temp / "fixture-cli", binpath / program)
    for program in ["nvim", "tmux", "yazi"]:
        (binpath / program).symlink_to(shutil.which(program))
    put(ws / "src/entry.js", "// test file\n")
    put(
        home / "shell",
        """#!/bin/sh
export PATH="$HOME/bin:/usr/bin:/bin"
export LANG=en_US.UTF-8
if [ "$1" != "-ilc" ]; then exec /bin/sh "$@"; fi
printf '__VC_ENV__\\0'
/usr/bin/env -0
""",
    )
    (home / "shell").chmod(0o700)
    put(home / ".config/nvim/init.lua", "vim.g.vc_fixture = '已加载个人配置'\n")
    put(data / "config", "background_opacity 1\nbackground_blur 0\n")
    cards = []
    for i, (agent, title, event, draft) in enumerate(
        [
            ("droid", "接口兼容性", "Stop", "请复核兼容性变更。"),
            ("claude", "登录表单", "PermissionRequest", "梳理表单状态。"),
            ("pi", "异常恢复", "Stop", "核对重试上限。"),
            ("codex", "迁移演练", "Stop", "请列出回滚步骤。"),
            ("droid", "索引性能", "UserPromptSubmit", "汇报慢查询。"),
            ("note", "发布清单", "note", ""),
        ]
    ):
        cardid = "c" + str(i + 1)
        sid = f"00000000-0000-4000-8000-{i + 1:012d}"
        card = dict(
            id=cardid,
            ws=str(ws),
            agent=agent,
            title=title,
            named=True,
            x=-550 + 380 * (i % 3),
            y=-206 + 244 * (i // 3),
            sid=sid,
            startedAt=1000,
            preview=[],
            draft=draft,
        )
        if agent == "note":
            card.update(
                kind="note",
                body="## 本周发布\n- [x] 数据迁移\n- [ ] 权限回归\n- [ ] 网络异常重试",
                sid=None,
                startedAt=0,
            )
        else:
            put(
                data / "status" / cardid, event + "\n" + json.dumps({"session_id": sid})
            )
            msg = {
                "role": "assistant",
                "content": [{"type": "text", "text": agent + " 最新回答"}],
            }
            if agent == "codex":
                path = (
                    home
                    / ".codex/sessions/2000/01/01"
                    / ("rollout-test-" + sid + ".jsonl")
                )
                put(
                    path,
                    json.dumps({"type": "session_meta", "payload": {"source": "cli", "id": sid, "cwd": str(ws)}})
                    + "\n" + json.dumps(
                        {"type": "response_item", "payload": dict(msg, type="message")}
                    )
                    + "\n"
                    + json.dumps(
                        {"type": "event_msg", "payload": {"type": "task_complete"}}
                    )
                    + "\n",
                )
            else:
                filename = (
                    home
                    / {
                        "pi": ".pi/agent/sessions/atlas",
                        "claude": ".claude/projects/atlas",
                        "droid": ".factory/sessions/atlas",
                    }[agent]
                    / (("file_" if agent == "pi" else "") + sid + ".jsonl")
                )
                kind = "assistant" if agent == "claude" else "message"
                header = {
                    "droid": dict(type="session_start", id=sid, cwd=str(ws)),
                    "pi": dict(type="session", id=sid, cwd=str(ws)),
                    "claude": dict(type="system", sessionId=sid, cwd=str(ws)),
                }[agent]
                put(filename, json.dumps(header) + "\n" + json.dumps({"type": kind, "message": msg}) + "\n")
        cards.append(card)
    put(
        data / "state.json",
        json.dumps(
            dict(
                language="zh-CN",
                ws=str(ws),
                workspaces=[dict(path=str(ws), name="atlas", color="#fc9867")],
                cards=cards,
                cur="c1",
                alpha=3,
            )
        ),
    )


def run(part):
    js = (
        (HERE / "keyboard.js")
        .read_text()
        .replace("FIXTURE_HOME", str(home))
        .replace("FIXTURE_STAGE", str(part))
    )
    put(temp / "test.js", js)
    procenv = dict(
        HOME=str(home),
        VIM_CANVAS_HOME=str(data),
        VIM_CANVAS_SOCKET=key,
        VIM_CANVAS_E2E=str(temp / "test.js"),
        SHELL=str(home / "shell"),
        PATH=str(binpath) + ":/usr/bin:/bin",
        LANG="en_US.UTF-8",
    )
    # No login shell configuration or user tokens are inherited.
    assert not any(
        (binpath / n).is_symlink() for n in ["droid", "pi", "claude", "codex"]
    )
    with open(OUT / ("stdout-" + str(part)), "w") as output:
        p = subprocess.Popen(
            [APP], env=procenv, cwd=temp, stdout=output, stderr=subprocess.STDOUT
        )
    log = data / "e2e.log"
    prior = len(log.read_text()) if log.exists() else 0
    try:
        deadline = time.monotonic() + 240
        while p.poll() is None and time.monotonic() < deadline:
            if log.exists():
                txt = log.read_text()
                if txt[prior:]:
                    print(txt[prior:], flush=True, end="")
                prior = len(txt)
                if "FAIL " in txt:
                    raise RuntimeError("E2E failed")
                if ("DONE " + str(part)) in txt:
                    return
            time.sleep(0.1)
        raise RuntimeError(f"no completion or process exited {p.poll()}")
    finally:
        p.terminate()
        try:
            p.wait(4)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()


def assert_tools(alive):
    output = subprocess.check_output(
        [
            "tmux",
            "-L",
            key,
            "list-panes",
            "-a",
            "-F",
            "#{session_name}|#{pane_current_command}|#{pane_dead}",
        ],
        text=True,
    )
    with (OUT / "panes.log").open("a") as f:
        f.write(output)
    for name, tool in [
        ("vc-c1", "droid"),
        ("vc-c1-nvim", "nvim"),
        ("vc-c1-yazi", "yazi"),
    ]:
        if alive:
            assert f"{name}|{tool}|0" in output, output
        else:
            assert f"{name}|" not in output, output
    msg = "PASS " + (
        "dd 与窗口关闭后 Agent、Neovim、Yazi 均存活"
        if alive
        else "明确停止后 Agent、Neovim、Yazi 均已退出"
    )
    with (data / "e2e.log").open("a") as f:
        f.write(msg + "\n")
    print(msg, flush=True)


def verify():
    sent = [f.name for f in home.glob("*.sent")]
    assert sorted(sent) == ["c1.sent", "c3.sent", "c4.sent", "freshclaude.sent"], sent
    assert not (home / "typed.pasted").exists()
    assert (home / "freshclaude.sent").read_text() == "空闲会话的下一条"
    assert (home / "c1.sent").read_text() == "第一行\n第二行。"
    assert not (home / "c2.pasted").exists() and not (home / "c5.pasted").exists()
    assert (home / "c3.sent").read_text() == "核对重试上限。"
    assert (home / "c4.sent").read_text() == "请列出回滚步骤。"
    assert len((home / "c1.pid").read_text().splitlines()) == 1
    assert (
        home / ".factory/sessions/atlas/00000000-0000-4000-8000-000000000001.jsonl"
    ).exists()
    launch = [f.read_text() for f in home.glob("*.launched")]
    expected = ["- [ ] 新会话\n确认末尾分号;"] + [
        f"独立启动 {agent}\n中文正文;" for agent in ("claude", "pi", "codex")
    ]
    assert sorted(launch) == sorted(expected), launch
    assert not list((data / "drafts").glob("*.md"))
    assert (data / "state.json").stat().st_mode & 0o777 == 0o600
    result = "PASS 原进程只启动一次，四类原会话精确投递，审批、忙碌和已有输入零粘贴，四类启动参数保持换行和分号，草稿文件清理，状态权限 0600"
    with (data / "e2e.log").open("a") as f:
        f.write(result + "\n")
    print(result)


try:
    setup()
    run(1)
    assert_tools(True)
    run(2)
    assert_tools(False)
    verify()
finally:
    if data.exists():
        for f in data.glob("*.png"):
            shutil.copy(f, OUT)
        for name in ["e2e.log", "state.json"]:
            if (data / name).exists():
                shutil.copy(data / name, OUT)
    for pattern in ["*.pasted", "*.sent", "*.launched", "*.pid"]:
        for f in home.glob(pattern):
            shutil.copy(f, OUT)
    subprocess.run(["tmux", "-L", key, "kill-server"], stderr=subprocess.DEVNULL)
    shutil.rmtree(temp)
