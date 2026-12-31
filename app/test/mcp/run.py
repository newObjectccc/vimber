"""Offline native WebView, stdio, CLI fixture and restart tests. No private profiles."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import select
import shutil
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "agents"))
from run import APP, Desktop


class Client:
    def __init__(self, binary, home, key):
        self.env = dict(HOME=str(home), VIM_CANVAS_HOME=str(home / "canvas 'test"), VIM_CANVAS_MCP_TOKEN=key)
        self.p = subprocess.Popen(
            [str(binary), "--mcp"], env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
        )
        self.serial = 0
        self.called = set()
        init = self.rpc(
            "initialize",
            {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {"name": "test", "version": "1.0"},
            },
        )
        assert init["protocolVersion"] == "2025-11-25"
        self.line({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=8)
        assert self.p.returncode == 0

    def line(self, obj):
        self.p.stdin.write(json.dumps(obj, ensure_ascii=False) + "\n")
        self.p.stdin.flush()

    def rpc(self, method, params=None, error=False):
        self.serial += 1
        self.line(dict(id=self.serial, jsonrpc="2.0", method=method, params=params or {}))
        if not select.select([self.p.stdout], [], [], 26)[0]:
            raise TimeoutError(method)
        answer = json.loads(self.p.stdout.readline())
        assert answer["jsonrpc"] == "2.0" and answer["id"] == self.serial
        if error:
            assert "result" not in answer
            return answer["error"]
        assert "result" in answer, (method, answer)
        return answer["result"]

    def tool(self, name, args=None, error=None):
        result = self.rpc("tools/call", {"name": name, "arguments": args or {}})
        body = result["structuredContent"]
        assert json.loads(result["content"][0]["text"]) == body
        assert result["isError"] == (not body["ok"]) and body["next"]
        if error:
            assert body["error"]["code"] == error, (name, body)
            return
        assert body["ok"], (name, body)
        self.called.add(name)
        return body["data"]


def layout(app):
    return json.loads((app.data / "state.json").read_text())


def received(app, card_id, suffix, expected):
    # Creating the tmux pane precedes exec(2) and the CLI's first read.
    signal = app.home / (card_id + "." + suffix)
    until = time.monotonic() + 8
    while time.monotonic() < until:
        if signal.is_file() and signal.read_text() == expected:
            return
        time.sleep(0.05)
    raise AssertionError((card_id, suffix, signal.read_text() if signal.is_file() else "missing", app.panes()))


def populate(app):
    stage = app.home / "signal"
    stage.mkdir()
    other = app.home / "orbit"
    other.mkdir()
    app.config["signals"] = str(stage)
    cli = app.home / "fixture"
    subprocess.run(["cc", "-O1", str(HERE.parent / "native" / "agent.c"), "-o", str(cli)], check=True)
    for name in ["codex", "claude", "pi", "droid"]:
        shutil.copy2(cli, app.bin / name)

    def ws(path, name, color):
        return dict(path=str(path), name=name, color=color)

    sid = "00000000-0000-4000-8000-000000000003"
    root = str(app.cwd)

    def card(cid, agent, title, x, y, **kwargs):
        return dict(
            id=cid, agent=agent, title=title, x=x, y=y, ws=root, named=True, draft="", preview=[], **kwargs
        )

    b = card("other", "claude", "其他项目的私人会话", 0, 0, planned=True)
    b["ws"] = str(other)
    cards = [
        card("c1", "droid", "接口回归", -365, -100, planned=True, startedAt=0, sid=None),
        card("c3", "pi", "登录页验收", 15, -100, startedAt=1000, sid=sid),
        card("personal", "", "私人便签", 15, 144, kind="note", body="不要公开"),
        b,
    ]
    initial = dict(
        workspaces=[ws(app.cwd, "atlas", "#fc9867"), ws(other, "orbit", "#a9dc76")],
        ws=root,
        cur="c1",
        cards=cards,
        alpha=3,
    )
    (app.data / "state.json").write_text(json.dumps(initial))
    (app.data / "config").write_text("background_opacity 1\nbackground_blur 0\n")
    file = app.home / ".pi/agent/sessions/atlas" / ("file_" + sid + ".jsonl")
    file.parent.mkdir(parents=True)
    entries = [dict(type="session", id=sid, cwd=root)]
    for n, text in enumerate(["第一个约定", "答复一", "后续约定", "答复二"]):
        content = [dict(type="text", text=text)]
        entries.append(
            dict(
                type="message",
                id=str(n + 1),
                parentId=str(n) if n else None,
                message=dict(role="assistant" if n % 2 else "user", content=content, stopReason="stop"),
            )
        )
    file.write_text("\n".join(map(json.dumps, entries)) + "\n")


@contextmanager
def desktop(app, phase, keys):
    signals = app.home / "signal"
    for old in signals.glob("step-*"):
        old.unlink()
    text = "const config=" + json.dumps(dict(app.config, phase=phase)) + ";\n"
    text += (HERE.parent / "agents" / "driver.js").read_text() + "\n" + (HERE / "desktop.js").read_text()
    (app.home / "driver.js").write_text("(async()=>{\n" + text + "\n})()")
    app.log.write_text("")
    app.log.chmod(0o600)
    stderr = app.home / "stderr"
    with stderr.open("wb") as err:
        p = subprocess.Popen([app.binary], env=app.env, cwd=app.cwd, stdout=err, stderr=err)
    counter = 0

    def wait(tag):
        until = time.monotonic() + 60
        while p.poll() is None and time.monotonic() < until:
            for line in app.log.read_text().splitlines():
                if line.startswith("ISSUED "):
                    value = json.loads(line[7:])
                    keys[value["role"]] = value["key"]
                elif line.startswith("FAIL "):
                    raise AssertionError(line[:650])
                elif line.startswith(tag):
                    return
            time.sleep(0.08)
        raise RuntimeError("Desktop timeout " + tag + " " + stderr.read_text(errors="replace")[-700:])

    def step(action):
        nonlocal counter
        counter += 1
        (signals / f"step-{counter}-{action}").touch()
        wait("PASS " if action == "finish" else "ACK " + str(counter))

    try:
        wait("READY ")
        yield step
        step("finish")
    finally:
        if p.poll() is None:
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()
        app.log.write_text("")


def keyboard(app, hosts):
    # Never use the real user's files, clipboard, clients or model provider.
    populate(app)
    initial = layout(app)
    for index, card in enumerate(initial["cards"][:2]):
        card["title"] = "Test " + str(index)
    (app.data / "state.json").write_text(json.dumps(initial))
    user = app.home
    codex = user / ".codex/config.toml"
    codex.parent.mkdir()
    codex.write_text('# preserve my preferences\n[notice]\nhide_rate_limit_model_nudge = true\n')
    claude = user / ".claude.json"
    claude.write_text(json.dumps(dict(hasCompletedOnboarding=True, theme="dark", numStartups=10)))
    conflict = user / ".qwen/settings.json"
    conflict.parent.mkdir()
    original = '{"mcpServers":{"vim_canvas":{"command":"mine"}}}'
    conflict.write_text(original)
    shutil.copy2(app.bin / "helper", app.bin / "qwen")
    clients = []
    keys = {}
    try:
        with desktop(app, "keyboard", keys) as step:
            step("key-create")
            assert conflict.read_text() == original and "# preserve my preferences" in codex.read_text()
            assert "vim_canvas" in codex.read_text()
            # Work on macOS's stock Python too, without a TOML dependency.
            import re
            secrets = {
                "codex": re.search(r'VIM_CANVAS_MCP_TOKEN\s*=\s*"(vc_\w+)"', codex.read_text())[1],
                "claude": json.loads(claude.read_text())["mcpServers"]["vim_canvas"]["env"]["VIM_CANVAS_MCP_TOKEN"],
            }
            assert len({*secrets.values(), keys["planner"]}) == 3
            for path in (codex, claude, app.data / "mcp-clients.json"):
                assert path.stat().st_mode & 0o777 == 0o600
            for key in secrets.values():
                clients.append(Client(app.binary, user, key))
                assert clients[-1].tool("get_capabilities")["canPropose"]
                assert key not in (app.data / "mcp-clients.json").read_text() + json.dumps(layout(app))
            print("PASS keyboard-only grant, local setup, tool details, manual fallback, cancel and independent keys", flush=True)
            codex_client, claude_client = clients
            wid = codex_client.tool("list_workspaces")["workspaces"][0]["workspaceId"]
            assert json.loads(claude.read_text())["theme"] == "dark"
            for host in hosts:
                from hosts import verify_host
                if verify_host(app, secrets[host], host, wid, managed=True) == "pending":
                    step("key-reject")
            for action, status in [("key-reject", "rejected"), ("key-approve", "applied")]:
                rev = codex_client.tool("get_canvas", dict(workspaceId=wid))["revision"]
                proposal = codex_client.tool("rename_session", dict(
                    workspaceId=wid, requestId=action, revision=rev, sessionId="c1", title="Keyboard review",
                ))
                for op in ("get_proposal", "cancel_proposal"):
                    claude_client.tool(op, dict(proposalId=proposal["proposalId"]), error="PROPOSAL_UNAVAILABLE")
                step(action)
                receipt = codex_client.tool("get_proposal", dict(proposalId=proposal["proposalId"]))
                assert receipt["status"] == status
                assert (layout(app)["cards"][0]["title"] == "Keyboard review") == (status == "applied")
            print("PASS private stdio proposals, separate confirmation, rejection, application, keyboard receipt and log", flush=True)
            step("key-disconnect")
            assert "vim_canvas" not in codex.read_text() and "# preserve my preferences" in codex.read_text()
            claude_client.tool("get_capabilities", error="APP_OFFLINE")
            step("key-resume")
            codex_client.tool("get_capabilities", error="ACCESS_DENIED")
            assert claude_client.tool("get_capabilities")["canPropose"]
        with desktop(app, "keyboard-restart", keys) as step:
            assert claude_client.tool("get_capabilities")["canPropose"]
            # Claude Code can migrate its own settings on startup. Revocation
            # must preserve those newer preferences too.
            expected = json.loads(claude.read_text())
            del expected["mcpServers"]["vim_canvas"]
            step("key-revoke")
            assert json.loads(claude.read_text()) == expected and conflict.read_text() == original
            assert not json.loads((app.data / "mcp-clients.json").read_text())["profiles"]
            claude_client.tool("get_capabilities", error="APP_OFFLINE")
            print("PASS single disconnect, pause, resume, restart, full revocation and conflict preservation", flush=True)
    finally:
        for client in clients:
            client.close()


def exercise(app, sdk):
    keys = {}
    clients = []

    def make(key):
        c = Client(app.binary, app.home, key)
        clients.append(c)
        return c

    try:
        with desktop(app, 1, keys) as step:
            assert len(keys) == 3
            planner, own, reader = (make(keys[r]) for r in ["planner", "session", "reader"])
            make("unregistered").tool("get_capabilities", error="ACCESS_DENIED")
            assert len(own.rpc("tools/list")["tools"]) == 4
            assert len(reader.rpc("tools/list")["tools"]) == 9
            names = {x["name"] for x in planner.rpc("tools/list")["tools"]}
            assert len(names) == 28
            call = planner.tool
            assert call("get_capabilities")["canPropose"]
            wid = call("list_workspaces")["workspaces"][0]["workspaceId"]
            ids = dict(workspaceId=wid)

            def canvas():
                return call("get_canvas", ids)

            assert len(canvas()["cards"]) == 2
            assert call("get_progress", ids)["total"] == 2
            assert call("list_sessions", ids)["total"] == 2
            assert call("get_session", dict(**ids, sessionId="c1"))["agent"] == "droid"
            initial = layout(app)
            assert keys["planner"] not in json.dumps(initial) + (app.data / "mcp-clients.json").read_text()
            assert (app.data / "mcp-clients.json").stat().st_mode & 0o777 == 0o600
            reader.tool("get_turn", {}, error="ACCESS_DENIED")
            own.tool("get_session", dict(**ids, sessionId="c3"), error="SESSION_UNAVAILABLE")
            call("get_canvas", dict(**ids, bogus=True), error="INVALID_ARGUMENT")
            call("get_canvas", dict(workspaceId="outside"), error="ACCESS_DENIED")
            call("get_canvas", dict(**ids, revision="stale"), error="CANVAS_CHANGED")
            prompt = planner.rpc("prompts/list")["prompts"][-1]
            assert planner.rpc("prompts/get", dict(name=prompt["name"]))["messages"]
            assert not planner.rpc("resources/templates/list")["resourceTemplates"]

            meta = {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": {},
            }

            def modern(method, **params):
                reply = planner.rpc(method, dict(_meta=meta, **params))
                assert reply["resultType"] == "complete"
                assert reply["_meta"]["io.modelcontextprotocol/serverInfo"]["name"] == "vim-canvas"
                assert reply["cacheScope"] == "private" and reply["ttlMs"] == 0
                return reply

            assert "2026-07-28" in modern("server/discover")["supportedVersions"]
            assert len(modern("tools/list")["tools"]) == 28
            assert len(modern("prompts/list")["prompts"]) == 3
            assert not modern("resources/templates/list")["resourceTemplates"]
            resource = modern("resources/list")["resources"][0]
            assert (
                json.loads(modern("resources/read", uri=resource["uri"])["contents"][0]["text"])["total"] == 2
            )
            assert planner.rpc("approve", error=True)["code"] == -32601
            if sdk:
                env = dict(planner.env, NODE_PATH=os.environ.get("NODE_PATH", ""))
                subprocess.run(
                    [shutil.which("node"), str(HERE / "sdk.cjs"), app.binary], env=env, check=True, timeout=50
                )
            print("PASS stdio discovery, explicit scopes, modern discover and read-only metadata", flush=True)
            serial = 0

            def propose(name, fields):
                nonlocal serial
                serial += 1
                args = dict(**ids, revision=canvas()["revision"], requestId="req-" + str(serial), **fields)
                result = call(name, args)
                assert result["status"] == "pending"
                assert call(name, args)["proposalId"] == result["proposalId"]
                return result["proposalId"], args

            def read(pid):
                return call("get_proposal", dict(proposalId=pid))

            def accept(name, fields, action="approve"):
                pid, args = propose(name, fields)
                step(action)
                receipt = read(pid)
                assert receipt["status"] == "applied", receipt
                assert call(name, args) == receipt
                print("  approved", name, receipt.get("delivery", ""), flush=True)
                return receipt

            new = dict(agent="pi", title="不应出现")
            pid, _ = propose("create_session", new)
            assert call("list_proposals")["total"] == 1
            assert call("get_progress", ids)["pendingApprovals"] == 1
            assert reader.tool("get_progress", ids)["pendingApprovals"] == 0
            assert call("cancel_proposal", dict(proposalId=pid))["status"] == "cancelled"
            pid, _ = propose("create_session", new)
            step("reject")
            assert read(pid)["status"] == "rejected" and layout(app)["cards"] == initial["cards"]
            assert not app.panes()
            assert not (app.data / "consensus").exists()
            print(
                "PASS withdrawal and desktop rejection cause no files, processes or canvas writes", flush=True
            )
            operations = [
                dict(
                    op="create_consensus", alias="spec", markdown="# 发布约定\n\n中文与表情 🍀\n原文保持不变。"
                ),
                dict(
                    op="create_session",
                    agent="codex",
                    title="接口文档",
                    alias="dev",
                    draft="核对接口边界条件。",
                ),
                dict(op="link_consensus", sessionId="c1", consensusId="$spec"),
                dict(op="link_consensus", sessionId="$dev", consensusId="$spec"),
                dict(op="group_cards", cardIds=["$dev", "$spec"], name="发布验收"),
                dict(op="arrange_canvas", cardIds=["$dev", "$spec"], columns=2),
            ]
            batch = accept("propose_changes", dict(operations=operations), "preview")
            note = batch["aliases"]["spec"]
            note_args = dict(**ids, consensusId=note)
            (spec,) = list((app.data / "consensus").glob("*/*.md"))
            assert spec.stat().st_mode & 0o777 == 0o600 and spec.read_text() == operations[0]["markdown"]
            assert "原文保持不变" not in json.dumps(layout(app), ensure_ascii=False)
            assert not list(app.cwd.iterdir())
            assert not app.panes()
            assert own.tool("list_consensus", ids)["documents"][0]["consensusId"] == note
            uri = own.rpc("resources/list")["resources"][0]["uri"]
            assert own.rpc("resources/read", dict(uri=uri))["contents"][0]["text"] == spec.read_text()
            step("undo")
            own.tool("get_consensus", note_args, error="CONSENSUS_UNAVAILABLE")
            step("redo")
            assert own.tool("get_consensus", note_args)["markdown"] == spec.read_text()
            assert call("list_consensus", ids)["total"] == 1
            version = call("get_consensus", note_args)["documentRevision"]
            pid, _ = propose(
                "update_consensus", dict(consensusId=note, documentRevision=version, markdown="# Out of date")
            )
            spec.write_text("# 用户新标题\n保留人工编辑")
            deadline = time.monotonic() + 8
            while read(pid)["status"] == "pending" and time.monotonic() < deadline:
                time.sleep(0.2)
            assert read(pid)["reason"] == "CANVAS_CHANGED"
            assert "保留人工编辑" in spec.read_text()
            version = call("get_consensus", note_args)["documentRevision"]
            pid, _ = propose(
                "update_consensus", dict(consensusId=note, documentRevision=version, markdown="# Stale")
            )
            spec.write_text("# 用户新标题\n不要覆盖")
            step("approve")
            assert read(pid)["reason"] == "DOCUMENT_CHANGED"
            assert "不要覆盖" in spec.read_text()
            version = call("get_consensus", note_args)["documentRevision"]
            edited = "# 发布约定\n\n必须保留回滚方案。\n"
            accept(
                "update_consensus",
                dict(consensusId=note, documentRevision=version, markdown=edited),
                "document",
            )
            assert spec.read_text() == edited
            assert own.tool("get_consensus", note_args)["markdown"] == edited
            accept("unlink_consensus", dict(sessionId="c1", consensusId=note))
            assert not own.rpc("resources/list")["resources"]
            # Switch versions on one connection. A modern call must not affect the next legacy read.
            for options, expected in [({}, -32002), ({"_meta": meta}, -32602), ({}, -32002)]:
                error = own.rpc("resources/read", dict(uri=uri, **options), error=True)
                assert error["code"] == expected and error["data"]["error"]["code"] == "CONSENSUS_UNAVAILABLE"
                assert "必须保留回滚方案" not in json.dumps(error, ensure_ascii=False)
            print("PASS unlinked resource returns legacy -32002, modern -32602, legacy -32002 without contents", flush=True)
            own.tool("get_consensus", note_args, error="CONSENSUS_UNAVAILABLE")
            accept("link_consensus", dict(sessionId="c1", consensusId=note))
            assert own.tool("get_consensus", note_args)["markdown"] == edited
            print(
                "PASS Markdown file permissions, undo/redo, stale-file rejection, unlink and re-link across resources/tools",
                flush=True,
            )
            dev = accept("create_session", dict(agent="pi", title="边界条件"))["sessionIds"][0]
            doc = accept("create_consensus", dict(markdown="# 测试规则\n不使用真实数据。"))["consensusIds"][0]
            own.tool("get_consensus", dict(**ids, consensusId=doc), error="CONSENSUS_UNAVAILABLE")
            accept("rename_session", dict(sessionId=dev, title="边界复核"))
            accept("group_cards", dict(cardIds=[dev, doc], name="边界检查"))
            accept("ungroup_cards", dict(cardIds=[dev, doc]))
            accept(
                "place_cards", dict(positions=[dict(cardId=dev, x=1400, y=0), dict(cardId=doc, x=1400, y=300)])
            )
            accept("arrange_canvas", dict(cardIds=[dev, doc], columns=2))
            turns = call("list_turns", dict(**ids, sessionId="c3"))["turns"]
            seal = turns[-1]["turnRevision"]
            text = call("get_turn", dict(**ids, sessionId="c3", turnRevision=seal))["text"]
            assert "答复一" in text and "答复二" not in text
            accept("fork_session", dict(sessionId="c3", agent="claude", title="独立分叉", turnRevision=seal))
            accept(
                "request_review",
                dict(
                    agent="codex",
                    sourceSessionId="c3",
                    title="独立复核",
                    criteria="确认数据能回滚",
                    evidence="接口验收记录",
                    mode="draft",
                ),
            )
            assert not app.panes()
            twin = accept("create_session", dict(agent="droid", title="接口回归"))["sessionIds"][0]
            named = call("list_sessions", dict(**ids, query="#2 接口回归"))["sessions"]
            assert len(named) == 1 and named[0]["sessionId"] == twin
            sent = accept("send_message", dict(sessionId="c1", message="Verify only once"), "send")
            assert sent["delivery"] == "launched"
            received(app, "c1", "launched", "Verify only once")
            # Wait for the monitor to bind the CLI's real session before asking
            # for a new revision and delivering to the existing terminal.
            deadline = time.monotonic() + 10
            while call("get_session", dict(**ids, sessionId="c1"))["status"] != "done":
                if time.monotonic() > deadline:
                    raise AssertionError("CLI Stop event not observed")
                time.sleep(0.12)
            target = dict(**ids, sessionId="c1")
            reply = own.tool("get_session", target)
            assert reply["unread"] and reply["completedAt"] > 0 and "readThrough" not in reply
            assert not reply["needsAttention"] and reply["attentionReason"] is None
            unread = reader.tool("list_sessions", dict(**ids, unread=True, needsAttention=False))
            assert [row["sessionId"] for row in unread["sessions"]] == ["c1"]
            assert unread["sessions"][0]["completedAt"] == reply["completedAt"]
            assert call("get_progress", ids)["unread"] == 1
            assert json.loads(modern("resources/read", uri=resource["uri"])["contents"][0]["text"])["unread"] == 1
            before = canvas()
            assert next(c for c in before["cards"] if c["id"] == "c1")["unread"]
            step("read-reply")
            read_reply = own.tool("get_session", target)
            assert not read_reply["unread"] and read_reply["completedAt"] == reply["completedAt"]
            assert call("get_progress", ids)["unread"] == 0
            assert reader.tool("list_sessions", dict(**ids, unread=True))["total"] == 0
            assert canvas()["revision"] == before["revision"]
            print("PASS Stop → unread across three grants, tools and resource → desktop Enter clears only unread", flush=True)
            second = accept("send_message", dict(sessionId="c1", message="继续复核原会话"))
            assert second["delivery"] == "submitted"
            received(app, "c1", "sent", "继续复核原会话")
            assert not (app.home / (twin + ".launched")).exists()
            assert (app.home / "c1.launched").read_text() == "Verify only once"
            assert len(app.panes()) == 1
            started = accept(
                "dispatch_task",
                dict(
                    title="运行检查", agent="droid", task="Check the release", mode="start", consensusIds=[note]
                ),
            )
            received(app, started["sessionIds"][0], "launched", "Check the release")
            assert len(app.panes()) == 2
            assert planner.called == names, names - planner.called
            assert (app.home / "c1.sent").read_text() == "继续复核原会话"
            print(
                "PASS all 28 tools with desktop confirmation; exactly two explicit launches and one follow-up",
                flush=True,
            )
            step("history")
            step("show-all")
            pid, _ = propose("create_session", new)
            step("hide-a")
            assert read(pid)["reason"] == "WORKSPACE_HIDDEN"
            call("get_canvas", ids, error="WORKSPACE_HIDDEN")
            own.tool("get_consensus", note_args, error="WORKSPACE_HIDDEN")
            assert not planner.rpc("resources/list")["resources"]
            step("hide-all")
            assert not layout(app)["shownWorkspaces"] and len(app.panes()) == 2
        with desktop(app, 2, keys) as step:
            call("get_canvas", ids, error="WORKSPACE_HIDDEN")
            step("restore")
            assert read(pid)["reason"] == "WORKSPACE_HIDDEN"
            assert own.tool("get_consensus", note_args)["markdown"] == edited
            assert read(batch["proposalId"])["status"] == "applied"
            step("revoke")
            reader.tool("get_capabilities", error="ACCESS_DENIED")
            step("pause")
            call("get_capabilities", error="APP_OFFLINE")
            step("resume")
            assert call("get_capabilities")["role"] == "planner"
            print(
                "PASS hidden projects keep processes and links, restart restores only authorized content, revoke/pause/resume",
                flush=True,
            )
        call("get_capabilities", error="APP_OFFLINE")
    finally:
        for c in clients:
            c.close()


def station(app, package=None):
    from linear import seed
    keys = {}
    clients = []
    (app.home / "signal").mkdir()
    app.config["signals"] = str(app.home / "signal")
    app.run("empty", "async function run() {}")
    seed(app, "baseline")
    if package:
        # Same account and team as Linear. Only source ID and revision distinguish these grants.
        app.config["source"]=package.read_text()
        feed=app.data / 'feeds' / 'source-company.json'
        feed.parent.mkdir(exist_ok=True,mode=0o700)
        feed.write_text(json.dumps(dict(account='local-test',tickets=[
            dict(ref='CO-1',subject='供应商审核',team='AT',replies=[
                dict(id='post',at='2026-12-28T08:00:00Z',by='齐',text='需要补充样品照片')])])))
        feed.chmod(0o600)
    try:
        with desktop(app, "station", keys) as step:
            for role in ["reader", "planner"]:
                clients.append(Client(app.binary, app.home, keys[role]))
            reader, planner = clients
            def tools(client):
                return {t["name"] for t in client.rpc("tools/list")["tools"] if t["name"].startswith("workstation_")}
            read = {"workstation_list_changes", "workstation_get_issue", "workstation_get_run"}
            assert tools(reader) == read and tools(planner) == read | {"workstation_propose"}
            wid = reader.tool("list_workspaces")["workspaces"][0]["workspaceId"]
            root = dict(workspaceId=wid)
            first = reader.tool("workstation_list_changes", dict(**root, limit=2))
            assert first["hasMore"] and len(first["changes"]) == 2
            second = reader.tool("workstation_list_changes", dict(**root, cursor=first["nextCursor"]))
            assert not second["hasMore"] and len(second["changes"]) == 2
            if package:
                planner.tool("workstation_list_changes",dict(**root,cursor=second['nextCursor']),error="WORKSTATION_CHANGED")
                external=planner.tool("workstation_list_changes",root)['changes']
                assert [r['code'] for r in external]==['CO-1']
            else:
                assert not planner.tool("workstation_list_changes", dict(**root, cursor=second["nextCursor"]))["changes"]
            ref = dict(**root, issueId="a"*64)
            issue = reader.tool("workstation_get_issue", dict(**ref, commentOffset=0))
            assert issue["code"] == "AT-421" and issue["comments"] == []
            if package:
                planner.tool("workstation_get_issue",ref,error="ACCESS_DENIED")
                ref=dict(**root,issueId=external[0]['issueId'])
                reader.tool("workstation_get_issue",ref,error="ACCESS_DENIED")
                issue=planner.tool("workstation_get_issue",dict(**ref,commentOffset=0))
                assert issue['comments'][0]['body']=='需要补充样品照片'
            assert "run" not in planner.tool("workstation_get_run", ref)
            rec = dict(**ref, version=issue["version"], reason="请先检查验收条件，确认后再分配。", intent="dispatch", requestId="first")
            reader.tool("workstation_propose", rec, error="ACCESS_DENIED")
            saved = planner.tool("workstation_propose", rec)
            assert saved["status"] == "suggested" and planner.tool("workstation_propose", rec) == saved
            planner.tool("workstation_propose", dict(rec, reason="different"), error="REQUEST_ID_CONFLICT")
            step("station-inbox")
            assert not app.panes()
            if package:
                step("disable-source")
                assert not tools(planner) and tools(reader)==read
                step("enable-source")
                assert not tools(planner) and tools(reader)==read
                planner.tool("workstation_get_issue",ref,error="ACCESS_DENIED")
                print("PASS two real stdio clients, same account and team, source-isolated cursor, comments and permission expiry")
            step("revoke")
            reader.tool("workstation_get_issue", ref, error="ACCESS_DENIED")
            step("disable-station")
            assert not tools(planner)
            planner.tool("workstation_get_issue", ref, error="ACCESS_DENIED")
            print("PASS Work Station over actual stdio, explicit scopes, cursor, details, runs, advisory replay, revoke and disable")
    finally:
        for client in clients:
            client.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=APP / "src-tauri/target/release/vim-canvas")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--sdk", action="store_true")
    parser.add_argument("--hosts", nargs="+", choices=["codex", "claude"], default=[], help="Real CLI discovery with --keyboard and a loopback-only provider")
    parser.add_argument("--keyboard", action="store_true", help="Exercise CLI registration using only keys")
    parser.add_argument("--station", action="store_true")
    parser.add_argument("--source", type=Path, help="Use source-company.vimber for an isolated second scope")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vc-mcp-native-", dir="/tmp") as tmp:
        app = Desktop(Path(tmp).resolve(), args.binary.resolve(), str(args.output.resolve()))
        try:
            if args.keyboard:
                keyboard(app, args.hosts)
            elif args.station:
                station(app,args.source)
            else:
                populate(app)
                exercise(app, args.sdk)
        finally:
            app.cleanup()
