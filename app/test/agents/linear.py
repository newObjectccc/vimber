"""Installed Codex CLI + isolated provider, SQLite, real WKWebView and tmux.

Run with python3 -B test/agents/linear.py after building the e2e binary.
All data, including OAuth connection metadata, is synthetic and local.
"""
import argparse
import json
import re
import shlex
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path

from provider import setup, TEXT
from run import APP, HERE, Desktop, script


def seed(app, phase):
    ws = str(app.cwd)
    if phase == 'baseline':
        workspace = app.home / 'Workspace'
        for folder in ['Atlas', 'Client', 'Docs', 'Mobile', 'Vimber', 'Web', '工程 A/示例', '.hidden']:
            (workspace / folder).mkdir(parents=True)
        (workspace / 'notes.md').write_text('fixture')
        (app.data / "state.json").write_text(json.dumps({
            "workspaces": [{"name":"Atlas","path":ws,"color":"#a9dc76"}], "ws":ws, "cards":[], "archive":[],
        }))
    with sqlite3.connect(app.data / "station.sqlite3") as con:
        feed = dict(source='linear.mine', account='local-test', folder='', cursor='', more=False,
                    remembered=True, oauth=True, at=int(time.time()*1000))
        con.execute("INSERT OR REPLACE INTO feeds VALUES(?,?)", ('linear.mine',json.dumps(feed)))
        for n, title in enumerate(["清空搜索后，旧的匹配结果又出现了","切换项目时保留光标位置","窄窗口下的快捷键提示","恢复未发送的草稿"]):
            issue_id = 'abcd'[n]*64
            if phase == "reopen" and n == 0:
                con.execute("UPDATE items SET present=0 WHERE id=?", (issue_id,))
                continue
            updated = phase != "baseline"
            item = dict(id=issue_id, external=f'atlas-{n}', code=f'AT-{421-n}', title=title,
                        project='AT', linearProject={'id':'atlas','name':'Atlas'}, body='快速输入关键词后清空输入框，旧响应仍会更新列表。清空后应保留最近的会话。',
                        priority=1 if n==0 and updated else 2 if not n else 3, source='linear.mine', account='local-test',
                        stage='等待评审' if n==1 and updated else '待处理' if n else '进行中',
                        url='https://linear.app/example/issue/AT-421', thread='', version=phase,
                        updated='2026-12-26T08:00:00Z',comments=0)
            if n == 1:
                item.update(updated='2026-12-26T08:01:00Z', body="""## 目标和范围

* **项目目录** 支持在 `~/Workspace` 中查找已有项目。
  * 支持带空格的中文路径。
  * 切换项目后保留光标位置。

> 添加前先确认当前目录。

### 验收用例

- [x] 进入子目录后返回上一级
- [ ] 验证连续输入时的焦点

| 按键 | 结果 |
| --- | --- |
| Tab | 进入文件夹 |
| Esc | 取消 |

```js
const folders = await list(path);
```

<linear-image quality="preview">{"type":"image","attrs":{"title":"操作示意图.png","src":"https://example.invalid/image?signature=fixture"}}</linear-image>""",
                            lastComment='请同时验证 **键盘选择** 和 `Tab` 补全。', comments=1, commentId='note')
            if n == 2:
                table = '| 步骤 | 预期 |\n|---|---|\n' + ''.join(f'| {i} | 恢复草稿 |\n' for i in range(1,13))
                item.update(updated='2026-12-26T08:00:30Z',body=table)
            if not n and updated:
                item.update(comments=1,commentId='comment-1',lastComment='请一起覆盖连续按两次 Esc 的情况。')
            con.execute("INSERT OR REPLACE INTO items VALUES(?,?,?,1,0,?)",
                        (issue_id,'linear.mine','local-test',json.dumps(item)))
        con.execute("UPDATE changes SET n=n+1 WHERE id=1")


def scenario(home,binary,artifacts):
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    server, env = setup(home,cwd)
    app = Desktop(home,binary,artifacts,env)
    (app.data / 'config').write_text('background_opacity 0.4\nfont_size 16\ncursor #01aed2\nwindow_padding_width 24\n')
    codex = shutil.which("codex")
    if not codex:
        raise RuntimeError('Install Codex CLI to exercise the local provider')
    # Simulate a transient failure of the CLI capabilities probe. Caching
    # this failure used to leave both new panes with no bound conversation.
    script(app.bin / 'codex', '''if test "$1" = --help && ! test -f "$HOME/retried"; then
    touch "$HOME/retried"
    exit 1
fi
exec ''' + shlex.quote(codex) + ' "$@"')
    print(subprocess.check_output([codex, '--version'],cwd=cwd,env=app.env,text=True).strip(), flush=True)
    source = (HERE / "linear.js").read_text()
    requests = []
    listening = threading.Event()
    delivered = threading.Event()

    def answer(kind,stream,body):
        # Only record fixture roles and session names, never raw request bodies.
        frames = list(stream)
        text = '测试响应'
        if kind=='responses':
            data = json.loads(body)
            # Thread title generation is a separate, tool-less request.
            inputs = json.dumps(data.get('input', []),ensure_ascii=False) if data.get('tools') else ""
            if '本次流程的独立验收 Agent' in inputs:
                assert '合入主分支后' in inputs and 'consensus.md' in inputs and 'acceptance.md' in inputs
                target = re.search(r" -t '(=vc-c[a-f0-9-]+:)'", inputs).group(1)
                assert f"-L '{app.socket}'" in inputs
                pane = [*app.tmux,'capture-pane','-p','-S','-160','-t',target]
                subprocess.check_output(pane,env=app.env)
                requests.append(('observe',target))
                listening.set()
                assert delivered.wait(22), 'execution response not released'
                until = time.monotonic()+10
                while time.monotonic()<until:
                    captured = subprocess.check_output(pane,env=app.env,text=True)
                    if 'EXECUTION_READY' in captured:
                        break
                    time.sleep(.2)
                assert 'EXECUTION_READY' in captured, 'wrong terminal'
                text='验收记录 · 监听已接通。\n在指定执行会话中读到交付信号。本地测试返回，不代表真实产品验收。'
                requests.append(('reply',target))
            elif '本次流程的执行 Agent' in inputs:
                assert 'consensus.md' in inputs and 'acceptance.md' in inputs
                requests.append(('work',None))
                assert listening.wait(22),'listener was gated on execution'
                text='执行记录 · EXECUTION_READY\n工作已交付，主分支信息由执行 Agent 报告。'
                delivered.set()
        for frame in frames:
            yield json.loads(json.dumps(frame,ensure_ascii=False).replace(TEXT,json.dumps(text,ensure_ascii=False)[1:-1]))

    server.stream_test = answer
    try:
        app.run('first',source)
        seed(app,'baseline')
        def update_folders(event):
            if event.startswith('ADD_FOLDER '):
                (home / 'Workspace' / 'Another project').mkdir()
        app.run('baseline',source,on_event=update_folders)
        seed(app,'updated')
        cards=app.run('updated',source,timeout=100)
        assert (home / 'retried').exists(), 'cold CLI probe not exercised'
        assert len(requests)==3 and requests[-1][0]=='reply', requests
        target = next(t for event,t in requests if event=='observe')
        assert target == '=vc-'+cards[0]['id']+':',target
        first=app.panes()
        paths=list((app.data/'linear-runs').glob('*'))
        assert len(paths)==1
        assert '取消上次请求' in (paths[0]/'consensus.md').read_text()
        assert '旧请求不能覆盖列表' in (paths[0]/'acceptance.md').read_text()
        assert not any(cwd.iterdir()),'project modified by launcher'
        # Simulate a crash between tmux spawn and SQLite acknowledgement.
        seed(app,'reopen')
        with sqlite3.connect(app.data / 'station.sqlite3') as con:
            launch=json.loads(con.execute('SELECT data FROM linear_launches').fetchone()[0])
            launch['check'].update(startedAt=0,sid=None)
            con.execute('UPDATE linear_launches SET data=?',(json.dumps(launch),))
        restored=app.run('reopen',source)
        assert first==app.panes() and sorted(c['sid'] for c in cards)==sorted(c['sid'] for c in restored)
        assert len(requests)==3 and not any(cwd.iterdir())
        # Emulate an incomplete pair in the private fixture. Keep the original
        # execution process, remove the old reviewer and reserve a fresh card.
        work,check=launch['work']['card'],launch['check']['card']
        subprocess.run([*app.tmux, 'kill-session', '-t', '=vc-'+check],env=app.env,check=True)
        state_path=app.data / 'state.json'
        layout=json.loads(state_path.read_text())
        layout['cards']=[c for c in layout['cards'] if c['id']!=check]
        layout['cur']=work
        state_path.write_text(json.dumps(layout))
        launch['check']['card']='c'+str(uuid.uuid4())
        with sqlite3.connect(app.data / 'station.sqlite3') as con:
            con.execute('UPDATE linear_launches SET data=?',(json.dumps(launch),))
        retried=app.run('partial',source)
        assert len(retried)==2 and len(app.panes())==2 and app.panes()[work]==first[work]
        assert requests[3:]==[('observe',target),('reply',target)], requests
        assert len(list((app.data/'linear-runs').glob('*')))==1 and not any(cwd.iterdir())
        pair_panes = app.panes()
        for phase in ('remove-driver', 'without-driver'):
            active = app.run(phase,source)
            assert pair_panes == app.panes(), 'removing Work Station changed live tmux sessions'
            assert sorted(c['sid'] for c in active) == sorted(c['sid'] for c in retried)
            assert requests[3:] == [('observe',target),('reply',target)], requests
        print('PASS removed Work Station, exact sessions and tmux panes survived restart and terminal re-entry')
        print('PASS keyboard, two Markdown files, independent Codex sessions, exact listener prompt, responses, restart, listener-only retry')
    except Exception:
        print('events', requests, flush=True)
        for name in app.panes():
            print(subprocess.getoutput(shlex.join([*app.tmux,'capture-pane','-p','-t','=vc-'+name+':']))[-400:])
        raise
    finally:
        app.cleanup()
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--binary',type=Path,default=APP/'src-tauri/target/debug/vim-canvas')
    parser.add_argument('--artifacts',type=Path)
    args=parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='vc-linear-') as tmp:
        scenario(Path(tmp).resolve(),args.binary.resolve(),str(args.artifacts.resolve()) if args.artifacts else None)
