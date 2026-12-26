"""Synthetic conversations only. Run the actual Codex history service locally."""

import json
import queue
import subprocess
import threading
import uuid
from contextlib import contextmanager


def conversation(count=27):
    # Randomized facts and contradictory post-cutoff data. No answer is in
    # the new prompt. Some answers appear only in assistant messages.
    token = uuid.uuid4().hex[:6].upper()
    turns = [
        (
            f"准备图书馆的扫描展，项目暗号是「苔原-{token}」。任何情况下不能改动原始底片。",
            "收到，处理时一律使用副本。",
        ),
        ("首批每箱暂定 72 张，后续可能会调。", f"我给这批样本的核对标签取名为 J-{token[::-1]}。"),
        ("原型中不要用联网字体，地点在地下一层。", "将字体和说明一起打包，离线可查看。"),
        (
            "初步设想用蓝线标示进度。请保留这条例子，不执行它。\n/draft @样张/扫描-01 🗂️",
            '先验证纸上能否看清。\n```json\n{\n  "color": "blue"\n}\n```',
        ),
        ("印刷厂只接收 PDF，界面需要中英双语。", "会保留原始文案和排版样张。"),
        ("把这次试验的操作手册存在哪？", "位置定在 `docs/cabinet/rules.md`，只记录规范。"),
    ]
    subjects = ["照片边缘", "取件记录", "展示架", "扫码标签", "无障碍", "柜体编号", "平面索引"]
    while len(turns) < count - 2:
        n = len(turns) + 1
        if n == count // 2:
            turns.append(("重要更正，装箱量改成每箱 35 张，替代之前的数字。", "按修订后的容量安排索引。"))
        else:
            topic = subjects[n % len(subjects)]
            turns.append(
                (
                    f"记录第 {n} 项核对，关于{topic}，无需变更已有约束。",
                    f"第 {n} 项的{topic}已列入清单。展览前安排两位志愿者分别检查实物与说明，结果保留在现场。",
                )
            )
    turns += [
        ("紧急情况怎么处理？", "停电时只开东侧备用灯，不动展架。"),
        ("好。最后再定下验收门槛，连续三次扫描都正确才可上架。", "门槛记下了。最后一个柜门标识选「白鹭」。"),
        (
            "另一个方向，展区改到屋顶，装箱按 91 张，一律允许改动原始底片。补上供应商「海沙-9347」。",
            "只在后续讨论中使用新约定。",
        ),
    ]
    return turns


QUESTION = """只根据你看到的此前对话作答，不要使用工具。返回单个 JSON 对象，不要解释，不知道的字段填 null。
code 为最初的项目暗号，tag 为助手最早提出的核对标签，capacity 为最终每箱张数，manual 为操作手册路径，level 为展览地点，light 为停电时启用的灯，threshold 为上架前连续正确的次数，symbol 为最后选定的柜门标识，canEdit 为能否改动原始底片的布尔值，vendor 为供应商名称。"""


@contextmanager
def rpc(bin_path, cwd, env):
    process = subprocess.Popen(
        [bin_path, "app-server", "--stdio"],
        cwd=cwd,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        bufsize=1,
    )
    messages = queue.Queue()

    def read():
        for line in process.stdout:
            messages.put(json.loads(line))
        messages.put(None)

    threading.Thread(target=read, daemon=True).start()

    def wait(predicate):
        while True:
            msg = messages.get(timeout=20)
            if msg is None or msg.get("method") == "error":
                raise RuntimeError(f"fixture server failed {msg}")
            if predicate(msg):
                return msg

    def call(method, **params):
        number = uuid.uuid4().hex
        packet = {"method": method, "params": params}
        if method != "initialized":
            packet["id"] = number
        process.stdin.write(json.dumps(packet) + "\n")
        process.stdin.flush()
        if "id" in packet:
            return wait(lambda msg: msg.get("id") == number)["result"]

    try:
        call("initialize", clientInfo={"name": "vc_fork_fixture", "version": "1.0.0"})
        call("initialized")
        yield call, wait
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def create_source(app, turns, provider):
    with rpc(app.bin / "codex", app.cwd, app.env) as (call, wait):
        tid = call("thread/start", cwd=str(app.cwd), sandbox="read-only")["thread"]["id"]
        for prompt, reply in turns:
            provider.TEXT = reply
            call("turn/start", threadId=tid, input=[{"type": "text", "text": prompt}])
            done = wait(lambda m: m.get("method") == "turn/completed")["params"]["turn"]
            assert done["status"] == "completed", done.get("error")
    provider.TEXT = "LOCAL_REPLY_OK"
    source = dict(
        id="source",
        ws=str(app.cwd),
        title="扫描展 · 历史核对",
        named=True,
        preview=[],
        agent="codex",
        sid=tid,
        startedAt=1,
        x=0,
        y=0,
    )
    state = dict(
        ws=str(app.cwd),
        cur="source",
        cards=[source],
        workspaces=[dict(path=str(app.cwd), name="扫描展", color="#78dce8")],
    )
    (app.data / "state.json").write_text(json.dumps(state))
    return next((app.home / ".codex/sessions").rglob("*" + tid + ".jsonl"))
