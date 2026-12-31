"""Verify the packaged executable and local MCP hosts with a loopback-only model.

No user settings or providers. Synthetic projects, disposable key and host config
live under a temporary HOME. Neither request nor response bodies are logged.
"""

import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "agents"))
from run import APP, Desktop
from provider import responses, anthropic

PREFIX = "mcp__vim_canvas__"
TOOLS = (
    "get_capabilities",
    "list_workspaces",
    "get_session",
    "get_canvas",
    "create_consensus",
    "cancel_proposal",
    "get_proposal",
)
PROMPT = (
    "Use only vim_canvas. Check permissions, list projects and check the old session removed-test in atlas. "
    "If it no longer exists, refresh the canvas. Propose a test Markdown card and immediately withdraw it. "
    "Read the final proposal status even if withdrawal is blocked. Do not apply changes or start sessions."
)


def completion(host, item, step):
    if host == "claude":
        events = list(anthropic(step + 1))
        events[0]["message"]["id"] += str(step)
        events[1]["content_block"]["name"] = item["name"]
        events[2]["delta"]["partial_json"] = item["arguments"]
    else:
        events = list(responses())
        events[0]["response"]["id"] += str(step)
        events[-1]["response"]["id"] += str(step)
        events[1]["item"] = item
        events[-1]["response"]["output"] = [item]
    return events


class Loopback(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_error(404)

    def do_POST(self):
        route = self.path.partition("?")[0].rsplit("/", 1)[-1]
        if route not in ("messages", "responses"):
            self.send_error(404)
            return
        raw = self.rfile.read(int(self.headers["content-length"]))
        if self.headers.get("Content-Encoding"):
            raise AssertionError("unexpected content encoding")
        request = json.loads(raw)
        host = self.server.host
        found = self.server.found
        if self.server.token.encode() in raw:
            found.add("unexpected-credential")
        if b"private-fixture" in raw:
            found.add("unexpected-note")
        tools = request.get("tools", [])
        names = {tool.get("name", "") for tool in tools}
        namespace = next(
            (
                tool["name"]
                for tool in tools
                if tool.get("type") == "namespace" and "vim_canvas" in tool.get("name", "")
            ),
            None,
        )
        if all(PREFIX + tool in names for tool in TOOLS) or namespace:
            found.add("discovery")
            self.server.available = sorted(n for n in names if "vim_canvas" in n)
        if host == "claude" and PREFIX + TOOLS[0] not in names:
            # Some hosts send separate requests for a title or background
            # metadata. Return a plain text answer outside the MCP turn.
            events = list(anthropic())
        else:
            transcript = request.get("messages", request.get("input", []))
            data = json.dumps(transcript, ensure_ascii=False)
            # Tool results may be structured objects or escaped JSON embedded
            # in a text block. Read only the two values needed for the next call.
            data = data.replace('\\"', '"')
            step = self.server.step
            # A non-interactive host may require approval and decline a
            # destructive tool. Keep its policy intact and query the actual
            # receipt. A client-side cancellation does not withdraw a proposal.
            if step >= 6:
                result = transcript[-1]
                if host == "claude":
                    # Claude Code can append a system message after the result.
                    # Only the reply to this call proves the final disposition.
                    result = next(
                        (
                            block
                            for message in reversed(transcript)
                            for block in message.get("content", [])
                            if isinstance(block, dict)
                            and block.get("type") == "tool_result"
                            and block.get("tool_use_id") == self.server.last_tool_id
                        ),
                        None,
                    )
                data = json.dumps(result, ensure_ascii=False).replace('\\"', '"')
            if step == 6 and host == "codex" and "approval" in data and "cancelled" in data:
                self.server.outcome = "pending"
            checks = [
                (),
                ("canPropose", "planner", "list_workspaces"),
                (self.server.wid, "atlas", "workspaceId"),
                ("SESSION_UNAVAILABLE", "Never guess IDs"),
                ("displayTitle", "Test 0", "Test 1", "revision"),
                ("pending", "proposalId", "Not executed", "host-" + host),
                ("cancelled", "approval" if self.server.outcome == "pending" else "No change was applied"),
                (self.server.outcome, "host-" + host, "proposalId"),
            ]
            if step and all(value in data for value in checks[step]):
                found.add(TOOLS[step - 1])
            if step >= len(TOOLS) or (step and TOOLS[step - 1] not in found):
                events = list(anthropic() if host == "claude" else responses())
            else:
                self.server.step += 1
                payload = {} if step < 2 else dict(workspaceId=self.server.wid)
                if step == 2:
                    payload.update(sessionId="removed-test")
                elif step == 4:
                    rev = re.search(r'"revision"\s*:\s*"(canvas-[a-f0-9]{48})"', data)
                    assert rev, "Missing canvas revision in host feedback"
                    payload.update(revision=rev[1], requestId="host-" + host, markdown="# Withdraw this test")
                elif step == 5:
                    proposal = re.search(r'"proposalId"\s*:\s*"([a-f0-9-]{36})"', data)
                    assert proposal, "Missing proposal ID in host feedback"
                    self.server.proposal = proposal[1]
                    payload = dict(proposalId=self.server.proposal)
                elif step == 6:
                    payload = dict(proposalId=self.server.proposal)
                item = dict(
                    id=f"fc_canvas{step}",
                    type="function_call",
                    name=PREFIX + TOOLS[step],
                    call_id=f"call_canvas{step}",
                    arguments=json.dumps(payload),
                    status="completed",
                )
                if namespace:
                    item.update(namespace=namespace, name=TOOLS[step])
                events = completion(host, item, step)
                if host == "claude":
                    self.server.last_tool_id = events[1]["content_block"]["id"]
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for event in events:
            self.wfile.write(("event: " + event["type"] + "\ndata: " + json.dumps(event) + "\n\n").encode())
            self.wfile.flush()


def configure(app, key, format):
    # Exercise the actual UI serializer. The temporary key is not a process argument.
    script = """import {clientConfig} from './src/mcp/config.js';import {readFileSync} from 'node:fs';
    process.stdout.write(clientConfig(...JSON.parse(readFileSync(0,'utf8'))));"""
    req = [dict(home=str(app.data), command=str(app.binary)), key, format]
    return subprocess.check_output(
        [shutil.which("node"), "--input-type=module", "-e", script],
        cwd=APP,
        input=json.dumps(req),
        text=True,
        timeout=10,
    )


def verify_host(app, key, host, wid, managed=False):
    # Managed runs must discover the server in the personal file as written
    # by Vimber. No explicit --mcp-config or manual serializer in that path.
    home = app.home if managed else app.home / host
    cwd = home / ("empty-" + host)
    cwd.mkdir(parents=True)
    exe = shutil.which(host)
    if not exe:
        raise RuntimeError(host + " not installed")
    server = ThreadingHTTPServer(("127.0.0.1", 0), Loopback)
    server.host = host
    server.found = set()
    server.token = key
    server.available = []
    server.step = 0
    server.wid = wid
    server.outcome = "cancelled"
    base = "http://127.0.0.1:" + str(server.server_port)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    env = dict(
        HOME=str(home),
        PATH=os.environ["PATH"],
        USER=os.environ.get("USER", "fixture"),
        SHELL="/bin/sh",
        LANG="en_US.UTF-8",
        NO_PROXY="127.0.0.1,localhost",
        no_proxy="127.0.0.1,localhost",
        HTTP_PROXY="http://127.0.0.1:1",
        HTTPS_PROXY="http://127.0.0.1:1",
    )
    try:
        if host == "codex":
            config = home / ".codex/config.toml"
            config.parent.mkdir(exist_ok=True)
            env["CODEX_HOME"] = str(config.parent)
            config.write_text(
                f'''model_provider = "fixture"
model = "gpt-5.4"
sandbox_mode = "read-only"
check_for_update_on_startup = false
[analytics]
enabled = false
[model_providers.fixture]
name = "fixture"
base_url = "{base}/v1"
wire_api = "responses"
requires_openai_auth = false
stream_max_retries = 0
request_max_retries = 0
[projects."{cwd}"]
trust_level = "trusted"
'''
                + (config.read_text() if managed else configure(app, key, "codex"))
            )
            params = ["exec", "--skip-git-repo-check", "--ephemeral", "--json", PROMPT]
        else:
            config = home / ".claude.json"
            if not managed:
                config = home / "canvas test.json"
                config.write_text(configure(app, key, "json"))
                private = home / ".claude"
                private.mkdir()
                (private / ".claude.json").write_text(
                    json.dumps(dict(hasCompletedOnboarding=True, theme="dark", numStartups=10))
                )
                env["CLAUDE_CONFIG_DIR"] = str(private)
            env.update(
                ANTHROPIC_BASE_URL=base,
                ANTHROPIC_AUTH_TOKEN="fixture-not-a-credential",
                CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
                DISABLE_AUTOUPDATER="1",
                DISABLE_TELEMETRY="1",
                ENABLE_TOOL_SEARCH="false",
            )
            params = [
                "--print",
                "--no-session-persistence",
                *([] if managed else ["--strict-mcp-config", "--mcp-config", str(config)]),
                "--tools",
                "",
                "--allowedTools",
                ",".join(PREFIX + tool for tool in TOOLS),
                "--model",
                "sonnet",
                PROMPT,
            ]
        config.chmod(0o600)
        version = subprocess.check_output([exe, "--version"], cwd=cwd, env=env, text=True, timeout=12).strip()
        p = subprocess.run([exe, *params], cwd=cwd, env=env, timeout=60, capture_output=True, text=True)
        # Log only tool names and handshake indicators, never the host transcript.
        if p.returncode or server.found != {"discovery", *TOOLS}:
            raise AssertionError((version, p.returncode, sorted(server.found), server.available[:8]))
        print(
            "PASS",
            version,
            "using automatic registration" if managed else "using generated config",
            " -> ".join(TOOLS),
            "(host requires approval; receipt still pending)" if server.outcome == "pending" else "(withdrawn)",
            "with no personal notes or key in model requests",
            flush=True,
        )
        return server.outcome
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def exercise(app, hosts, sdk):
    key = "vc_" + uuid.uuid4().hex + uuid.uuid4().hex
    wid = str(uuid.uuid4())
    profile = dict(
        id=str(uuid.uuid4()),
        role="planner",
        projects=[wid],
        name="fixture",
        session=None,
        history=True,
        digest=hashlib.sha256(key.encode()).hexdigest(),
    )
    path = app.data / "mcp-clients.json"
    path.write_text(json.dumps(dict(profiles=[profile], paused=False)))
    path.chmod(0o600)
    cards = [
        dict(
            id="mock" + str(i),
            ws=str(app.cwd),
            agent="pi",
            title="Test " + str(i),
            x=i * 380,
            y=0,
            preview=[],
            named=True,
            draft="",
            startedAt=0,
            planned=True,
        )
        for i in range(2)
    ]
    cards.append(
        dict(
            id="personal",
            kind="note",
            ws=str(app.cwd),
            x=0,
            y=250,
            title="private-fixture",
            body="private-fixture",
        )
    )
    w = dict(mcpId=wid, path=str(app.cwd), name="atlas", color="#fc9867")
    (app.data / "state.json").write_text(
        json.dumps(dict(ws=w["path"], workspaces=[w], cards=cards, cur=cards[0]["id"]))
    )
    app.env.pop("VIM_CANVAS_E2E", None)
    p = subprocess.Popen(
        [str(app.binary)], cwd=app.cwd, env=app.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    )
    try:
        env = dict(HOME=str(app.home), VIM_CANVAS_HOME=str(app.data), VIM_CANVAS_MCP_TOKEN=key)
        meta = {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
        }
        req = dict(
            jsonrpc="2.0",
            method="tools/call",
            id=1,
            params=dict(name="get_capabilities", arguments={}, _meta=meta),
        )
        deadline = time.monotonic() + 35
        while p.poll() is None:
            response = json.loads(
                subprocess.check_output(
                    [str(app.binary), "--mcp"], env=env, text=True, input=json.dumps(req) + "\n", timeout=20
                )
            )
            body = response["result"]["structuredContent"]
            if body["ok"]:
                assert response["result"]["resultType"] == "complete"
                assert len(body["data"]["tools"]) == 28
                break
            assert body["error"]["code"] == "APP_OFFLINE" and time.monotonic() < deadline
            time.sleep(0.2)
        else:
            raise AssertionError("Desktop exited during startup")
        print("PASS desktop without an injected driver and 2026-07-28 stdio round trip", flush=True)
        if sdk:
            env["NODE_PATH"] = os.environ.get("NODE_PATH", "")
            subprocess.run(
                [shutil.which("node"), str(HERE / "sdk.cjs"), app.binary], env=env, check=True, timeout=35
            )
        expected = {"host-" + host: verify_host(app, key, host, wid) for host in hosts}
        assert not app.panes()
        journal = app.data / "mcp-receipts.json"
        if hosts:
            records = json.loads(journal.read_text())
            assert len(records) == len(hosts) and {r["requestId"]: r["status"] for r in records} == expected
            assert "Withdraw this test" not in journal.read_text()
            assert not (app.data / "consensus").exists()
            assert len(json.loads((app.data / "state.json").read_text())["cards"]) == len(cards)
            print(
                "PASS recovery guidance and final host receipts match disk; no Markdown, cards or processes added"
            )
        else:
            assert not journal.exists()
        assert key not in (app.data / "state.json").read_text()
    finally:
        if p.poll() is None:
            p.terminate()
            try:
                p.wait(timeout=6)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--hosts", nargs="+", choices=["codex", "claude"], default=[])
    parser.add_argument("--sdk", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="vc-hosts-", dir="/tmp") as root:
        app = Desktop(Path(root).resolve(), args.binary.resolve(strict=True), "")
        try:
            exercise(app, args.hosts, args.sdk)
        finally:
            app.cleanup()
