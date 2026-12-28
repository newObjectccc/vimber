"""Real macOS WKWebView, tmux, installed Codex with a local model and two
isolated discovery fixtures. Seed a signed Work Station beside the e2e binary.
"""
import argparse
import json
import shlex
import shutil
import sqlite3
import subprocess
import tempfile
from pathlib import Path

from linear import seed
from provider import setup
from run import APP, HERE, Desktop, script


def scenario(home, binary, artifacts):
    cwd = home / "工程 with spaces"
    cwd.mkdir()
    server, env = setup(home, cwd)
    app = Desktop(home, binary, artifacts, env)
    source = (HERE / "linear_delegate.js").read_text()
    codex = shutil.which('codex')
    assert codex, 'Install Codex to exercise the local model'
    script(app.bin / 'codex', 'exec ' + shlex.quote(codex) + ' "$@"')
    for agent in ['gemini', 'kimi']:
        script(app.bin / agent, 'printf "%s\\n" "$@" > "$HOME/' + agent + '.args"\nexec /bin/sleep 180')
    (app.data / 'config').write_text('background_opacity 1\nfont_size 15\n')
    received = []

    def inspect(kind, stream, body):
        if kind == 'responses':
            data = json.loads(body)
            if data.get('tools'):
                user = [x for x in data.get('input', []) if x.get('role') == 'user']
                if user:
                    received.append(json.dumps(user[-1], ensure_ascii=False))
        yield from stream

    server.stream_test = inspect
    try:
        app.run('empty', source)
        seed(app, 'baseline')
        with sqlite3.connect(app.data / 'station.sqlite3') as db:
            db.execute('DELETE FROM items')
            for i in range(69):
                project = [
                    ('atlas', 'Atlas'), ('blue', 'Dashboard 2.0'), ('green', 'Dashboard 2.0'), ('', ''),
                ][i % 4]
                title = ['清空搜索后仍然显示旧结果', '导出报表时保留筛选条件', '修复移动端上传时的重复提示',
                         '保留标签顺序与选中状态', '小窗口下的键盘提示', '改进设备事件时间线'][i % 6]
                item = dict(id=f'{i+1:064x}', version='local', external=f'issue-{i}', code=f'IND-{3200+i}',
                            project='IND', linearProject=dict(zip(('id','name'),project)), title=title,
                            priority=2 if i < 4 else 3, updated=f'2026-12-24T10:{59-i%60:02d}:00Z',
                            stage='In Review', url='', thread='', source='linear.mine', account='local-test', comments=0,
                            body='**需求**　保留键盘焦点，确保只显示最后一次操作的结果。\n\n'
                                 '**验收标准**　使用键盘快速连续输入，列表与选中项应保持一致。')
                db.execute('INSERT INTO items VALUES(?,?,?,1,0,?)',
                           (item['id'],item['source'],item['account'],json.dumps(item)))
            db.execute('UPDATE changes SET n=n+1 WHERE id=1')

        first = app.run('delegate',source)
        assert len(first) == 1 and first[0]['agent'] == 'codex' and first[0]['sid']
        original = app.panes()
        assert list(original) == [first[0]['id']]
        assert len(received) == 1 and 'issue.json' in received[0], len(received)
        assert all(w not in received[0] for w in ['键盘焦点','consensus.md','acceptance.md','监听','IND-3203'])
        print('PASS installed Codex received one isolated prompt from the local provider', flush=True)
        with sqlite3.connect(app.data / 'station.sqlite3') as db:
            d = json.loads(db.execute('SELECT data FROM linear_delegations').fetchone()[0])
            assert d['work']['card'] == first[0]['id'] and d['code'] == 'IND-3203'
            assert 'check' not in d and 'flow' not in d
            # Crash between native spawn and acknowledgment. Reopen must repair, never re-send.
            d['work'].update(startedAt=0,sid=None)
            db.execute('UPDATE linear_delegations SET data=?',(json.dumps(d),))
        path = app.data / 'linear-delegations' / d['id']
        assert [f.name for f in path.iterdir()] == ['issue.json']
        assert json.loads((path/'issue.json').read_text())['identifier'] == 'IND-3203'
        cards = app.run('reopen',source)
        assert len(cards) == 3 and set(c['agent'] for c in cards) == {'codex','gemini','kimi'}
        panes = app.panes()
        assert len(panes) == 3 and all(panes.get(k)==v for k,v in original.items())
        assert len(received) == 1
        assert '--prompt-interactive\n' in (home/'gemini.args').read_text() and 'issue.json' in (home/'gemini.args').read_text()
        assert 'issue.json' not in (home/'kimi.args').read_text()
        with sqlite3.connect(app.data / 'station.sqlite3') as db:
            assert db.execute('SELECT count(*) FROM linear_launches').fetchone() == (0,)
            rows = [json.loads(r[0]) for r in db.execute('SELECT data FROM linear_delegations')]
            assert len(rows) == 3 and all(d['work']['startedAt'] and not d['error'] for d in rows)
            assert [d['work']['agent'] for d in rows if d['manual']] == ['kimi']
        assert not (app.data / 'linear-runs').exists()
        assert not list((app.data / 'linear-drafts').rglob('*.md'))
        assert not any(cwd.iterdir())
        print('PASS 69 issues, same-name projects, unassigned, search, direct Codex, original PID on reopen, '
              'detected Gemini and manual Kimi fixtures, no paired launches or Markdown writes')
    finally:
        app.cleanup()
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--binary', type=Path, default=APP/'src-tauri/target/debug/vim-canvas')
    parser.add_argument('--artifacts', type=Path)
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='vc-delegate-') as temp:
        scenario(Path(temp).resolve(), args.binary.resolve(), str(args.artifacts.resolve()) if args.artifacts else None)
