"""Allowlisted model frames for the paired-phone tests. Only loopback traffic."""
import json
import time

from provider import anthropic


def codex_tool(mode):
    async_input = mode != "form"
    title = "要使用哪个版本？"
    labels = ["优先稳定版", "测试版"]
    if async_input:
        questions = [dict(title=title, options=labels)]
        if mode == "async":
            questions.append(dict(title="Any other requirements?"))
    else:
        choices = [dict(label=label, description=desc) for label, desc in zip(labels, ["Release later", "Update first"])]
        questions = [dict(header="Package", id="package", question=title, options=choices),
                     dict(header="Color", id="theme", question="Which theme?", options=[
                         dict(label="One", description="Primary"), dict(label="Two", description="Second")])]
    name = "request_user_input_async" if async_input else "request_user_input"
    msg = dict(type="function_call", name=name, id="fc_phone", call_id="call_phone",
               arguments=json.dumps(dict(questions=questions), ensure_ascii=False), status="completed")
    if not async_input:
        msg["namespace"] = "message_user"
    yield dict(type="response.created", response=dict(id="resp_phone", status="in_progress", output=[]))
    yield dict(type="response.output_item.added", item=dict(msg, arguments="", status="in_progress"), output_index=0)
    yield dict(type="response.output_item.done", item=msg, output_index=0)
    yield dict(type="response.completed", response=dict(id="resp_phone", status="completed", output=[msg],
                                                       usage=dict(input_tokens=10, output_tokens=10, total_tokens=20)))


def grok_tool(events, group):
    args = dict(questions=[dict(question="请选择操作方式", options=[
        dict(label="键盘", description="优先使用键盘"), dict(label="触控", description="优先使用触控")])])
    if group:
        args["questions"][0]["multi_select"] = True
        args["questions"].append(dict(question="Which theme?", options=[
            dict(label="Light", description="Light version"), dict(label="Dark", description="Dark version")]))
    chunks = list(events)
    tool = dict(index=0, id="test_ask_user_question", type="function",
                function=dict(name="ask_user_question", arguments=json.dumps(args)))
    chunks[0]["choices"][0]["delta"] = dict(role="assistant", tool_calls=[tool])
    chunks[1]["choices"][0]["finish_reason"] = "tool_calls"
    return chunks


def handler(mode, cwd):
    asked = False

    def stream(kind, events, body):
        nonlocal asked
        request = json.loads(body)
        if b"POCKET_QUESTION_TEST" not in body or not (request.get("tools") or kind == "responses"):
            return events
        if kind == "responses" and "Generate a concise, single-line task title" in str(request["input"][-1]):
            return events
        if not asked:
            asked = True
            print("Loopback question", mode, flush=True)
            if kind == "responses":
                return codex_tool(mode)
            if kind == "messages":
                frames = list(anthropic(1))
                if mode == "claude-group":
                    delta = next(f["delta"] for f in frames if f["type"] == "content_block_delta")
                    raw = json.loads(delta["partial_json"])
                    first = raw["questions"][0]
                    first["multiSelect"] = True
                    raw["questions"].append(dict(first, header="Theme", question="Which theme?", multiSelect=False))
                    delta["partial_json"] = json.dumps(raw)
                return frames
            return grok_tool(events, mode == "grok-group")
        if mode in ("single", "async"):
            # Keep the original turn live until both phone operations finish.
            for _ in range(300):
                if (cwd / ".questions-verified").exists():
                    break
                time.sleep(.1)
        return events
    return stream


def verify(mode, home):
    folder, expected = {
        "single": (".codex/sessions", ["保留浅色主题", "questionItemId"]),
        "claude-group": (".claude/projects", ["One, Two", "保留浅色主题"]),
        "grok-group": (".grok", ["键盘", "触控", "保留浅色主题", "UserAnswered"]),
        "async": (".codex/sessions", ["测试版", "保留浅色主题", "questionItemId"]),
        "form": (".codex/sessions", ["测试版", "user_note: 保留浅色主题"]),
        "claude": (".claude/projects", ["Choose local option 1?", "Two"]),
        "grok": (".grok", ["触控", "UserAnswered"]),
    }[mode]
    paths = (home / folder).rglob("*.jsonl") if not mode.startswith("grok") else home.rglob("updates.jsonl")
    for path in paths:
        logs = path.read_text()
        if not all(text in logs for text in expected):
            continue
        if mode.startswith("claude"):
            assert any("Two" in line and "tool_result" in line and '"type":"user"' in line for line in logs.splitlines())
        print("PASS verified original CLI log", mode, flush=True)
        return
    raise AssertionError(f"Missing {mode} answer in native history")
