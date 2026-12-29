"""Small loopback provider for installed-CLI smoke tests. Discard request bodies."""

import json
import shutil
from pathlib import Path
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TEXT = "LOCAL_REPLY_OK"


def anthropic(question=0):
    yield {
        "type": "message_start",
        "message": {
            "id": "msg_mock",
            "type": "message",
            "role": "assistant",
            "content": [],
            "model": "claude-sonnet-4-6",
            "stop_reason": None,
            "stop_sequence": None,
            "usage": {"input_tokens": 10, "output_tokens": 0},
        },
    }
    if question:
        choices = [{"label": label, "description": label + " test option"} for label in ("One", "Two")]
        args = {
            "questions": [
                {
                    "question": f"Choose local option {question}?",
                    "header": "Local",
                    "multiSelect": False,
                    "options": choices,
                }
            ]
        }
        block = {"type": "tool_use", "id": f"toolu_local_{question}", "name": "AskUserQuestion", "input": {}}
        delta = {"type": "input_json_delta", "partial_json": json.dumps(args)}
    else:
        block = {"type": "text", "text": ""}
        delta = {"type": "text_delta", "text": TEXT}
    yield {"type": "content_block_start", "index": 0, "content_block": block}
    yield {"type": "content_block_delta", "index": 0, "delta": delta}
    yield {"type": "content_block_stop", "index": 0}
    yield {
        "type": "message_delta",
        "delta": {"stop_reason": "tool_use" if question else "end_turn", "stop_sequence": None},
        "usage": {"output_tokens": 4},
    }
    yield {"type": "message_stop"}


def responses():
    item = {
        "id": "msg_mock",
        "type": "message",
        "role": "assistant",
        "status": "completed",
        "content": [{"type": "output_text", "text": TEXT, "annotations": []}],
    }
    yield {"type": "response.created", "response": {"id": "resp_mock", "status": "in_progress", "output": []}}
    yield {"type": "response.output_item.done", "item": item, "output_index": 0}
    yield {
        "type": "response.completed",
        "response": {
            "id": "resp_mock",
            "status": "completed",
            "output": [item],
            "usage": {"input_tokens": 10, "output_tokens": 4, "total_tokens": 14},
        },
    }


def completions():
    for delta, stop in [({"role": "assistant", "content": TEXT}, None), ({}, "stop")]:
        yield {
            "id": "chatcmpl-mock",
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": "fixture-model",
            "choices": [{"index": 0, "delta": delta, "finish_reason": stop}],
        }


def gemini():
    yield {
        "candidates": [{"index": 0, "content": {"role": "model", "parts": [{"text": TEXT}]}, "finishReason": "STOP"}],
        "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 4, "totalTokenCount": 14},
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_error(404)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        route = self.path.partition("?")[0]
        kind = re.split("[/:]", route)[-1]
        events = {
            "messages": anthropic,
            "responses": responses,
            "completions": completions,
            "streamGenerateContent": gemini,
        }.get(kind)
        if events is None:
            self.send_error(404)
            return
        status = self.server.status
        self.server.calls.append((kind, status))
        print("loopback", kind, status, flush=True)
        if status == "hold":
            self.server.release.wait(timeout=45)
            return
        self.send_response(status)
        if status != 200:
            self.send_header("x-should-retry", "false")
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                b'{"type":"error","error":{"message":"invalid api key (test)","type":"authentication_error","code":"invalid_api_key"}}'
            )
            return
        if kind == "completions" and not json.loads(body).get("stream"):
            # Titles and suggestions of some CLIs. They cannot read a stream.
            choice = {"index": 0, "message": {"role": "assistant", "content": TEXT}, "finish_reason": "stop"}
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"id": "chatcmpl-mock", "object": "chat.completion", "created": 1,
                                         "model": "fixture-model", "choices": [choice]}).encode())
            return
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        if getattr(self.server, "stream_test", None):
            stream = self.server.stream_test(kind, events(), body)
        elif kind == "messages" and getattr(self.server, "next_response", None) is not None:
            stream, self.server.next_response = self.server.next_response, None
        elif kind == "messages" and self.server.question:
            question, self.server.question = self.server.question, 0
            stream = anthropic(question)
        elif kind == "completions" and getattr(self.server, "next_tool", None) and json.loads(body).get("tools"):
            # Only a tool-enabled model request can consume the pending fixture.
            # Suggestions and title generation can arrive at the same endpoint.
            stream, self.server.next_tool = self.server.next_tool, None
        else:
            stream = events()
        try:
            self.write_events(kind, stream)
        except (BrokenPipeError, ConnectionResetError):
            # The CLI may cancel a background title or suggestion mid-stream.
            # The driver still verifies every expected reply in the real app.
            print("loopback", kind, "stream cancelled by client", flush=True)

    def write_events(self, kind, stream):
        for event in stream:
            frame = (
                ("event: " + event["type"] + "\n" if "type" in event else "")
                + "data: "
                + json.dumps(event)
                + "\n\n"
            )
            self.wfile.write(frame.encode())
            self.wfile.flush()
        if kind == "completions":
            self.wfile.write(b"data: [DONE]\n\n")


def setup(home, cwd):
    # Only called for the newly created empty workspace in the temporary HOME.
    assert cwd.parent == home and not any(cwd.iterdir())
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.status = 200
    server.question = 0
    server.release = threading.Event()
    server.calls = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:" + str(server.server_port)
    (home / ".pi/agent").mkdir(parents=True)
    (home / ".pi/agent/models.json").write_text(
        json.dumps(
            {
                "providers": {
                    "fixture": {
                        "baseUrl": base + "/v1",
                        "api": "openai-completions",
                        "apiKey": "fixture-not-a-credential",
                        "models": [
                            {
                                "id": "fixture-model",
                                "name": "Fixture",
                                "contextWindow": 64000,
                                "maxTokens": 8192,
                            }
                        ],
                    }
                }
            }
        )
    )
    (home / ".pi/agent/settings.json").write_text(
        json.dumps(
            {
                "defaultProvider": "fixture",
                "defaultModel": "fixture-model",
                "quietStartup": True,
                "hideThinkingBlock": True,
                "checkForUpdates": False,
            }
        )
    )
    (home / ".codex").mkdir()
    (home / ".codex/config.toml").write_text(f'''model_provider = "fixture"
model = "gpt-5.4"
check_for_update_on_startup = false
sandbox_mode = "read-only"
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
''')
    (home / ".claude").mkdir()
    (home / ".claude/.claude.json").write_text(
        json.dumps({"hasCompletedOnboarding": True, "theme": "dark", "numStartups": 10})
    )
    return server, {
        "CODEX_HOME": str(home / ".codex"),
        "PI_CODING_AGENT_DIR": str(home / ".pi/agent"),
        "CLAUDE_CONFIG_DIR": str(home / ".claude"),
        "ANTHROPIC_BASE_URL": base,
        "ANTHROPIC_AUTH_TOKEN": "fixture-not-a-credential",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "DISABLE_AUTOUPDATER": "1",
        "CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1",
        "PI_SKIP_VERSION_CHECK": "1",
        "NO_PROXY": "localhost,127.0.0.1",
        "no_proxy": "localhost,127.0.0.1",
        "HTTP_PROXY": "http://127.0.0.1:1",
        "HTTPS_PROXY": "http://127.0.0.1:1",
    }


def grok_environment(home, env, server):
    base = "http://127.0.0.1:" + str(server.server_port)
    # Only the loopback proxy serves completions. A stale tmux environment
    # cannot reach the model directly, even with the right session UUID.
    del env["HTTP_PROXY"]
    env["http_proxy"] = base
    # Do not accidentally use another Grok installation next to node or tmux.
    tools = home / "bin"
    tools.mkdir()
    for name in ("tmux", "node"):
        (tools / name).symlink_to(shutil.which(name))
    env.update({
        "PATH": str(tools) + ":/usr/bin:/bin:/usr/sbin:/sbin",
        "GROK_HOME": str(home / "Grok data"),
        "XAI_API_KEY": "vc-local-test-only",
        "GROK_XAI_API_BASE_URL": base,
        "GROK_CLI_CHAT_PROXY_BASE_URL": base,
        "DISABLE_TELEMETRY": "1",
        "DISABLE_ERROR_REPORTING": "1",
        "GROK_TELEMETRY_TRACE_UPLOAD": "false",
    })
    data = Path(env["GROK_HOME"])
    data.mkdir()
    config = data / "config.toml"
    config.write_text(f'''[cli]
auto_update = false
[ui]
permission_mode = "default"
[models]
default = "fixture-model"
[model.fixture-model]
model = "fixture-model"
name = "Local fixture"
base_url = "http://grok.invalid/v1"
env_key = "XAI_API_KEY"
api_backend = "chat_completions"
context_window = 128000
[endpoints]
xai_api_base_url = "{base}"
[hints]
api_key_models_note_seen = true
[marketplace]
default_skills_installs_purged = true
''')
    return data, config
