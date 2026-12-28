"""A signed Work Station, a locally built source-company.vimber and no external accounts."""
import argparse
import json
import sqlite3
import tempfile
import time
from pathlib import Path

from linear import seed
from run import APP, HERE, Desktop, script


def scenario(home, binary, artifacts, package, starter=None):
    app = Desktop(home, binary, artifacts)
    source = (HERE / 'sources.js').read_text()
    if starter:
        package = starter / 'dist' / 'source-my-company-1.0.0.vimber'
    app.config['package'] = package.read_text()
    script(app.bin / 'gemini', 'printf "%s\\n" "$@" > "$HOME/gemini.args"\nexec /bin/sleep 180')
    (app.data / 'config').write_text('background_opacity 0.86\nfont_size 15\n')
    try:
        app.run('empty', source)
        if starter:
            # Use the result of the public kit tutorial verbatim. No account and
            # no built-in adapter is necessary for installing a custom source.
            path = app.data / 'feeds' / 'source-my-company.json'
            def copy_sample(line):
                if line.startswith('Sample '):
                    path.write_bytes((starter / 'sample.json').read_bytes())
                    path.chmod(0o600)
            cards = app.run('starter', source, on_event=copy_sample)
            assert path.exists() and not cards and not app.panes()
            print('PASS exported SDK, missing-file hint, ungrouped task, reconnect revocation and no CLI')
            return
        seed(app, 'baseline')
        cards = app.run('connect', source)
        deadline = time.monotonic() + 10
        args = home / 'gemini.args'
        while time.monotonic()<deadline and (not args.is_file() or 'issue.json' not in args.read_text()):
            time.sleep(0.08)
        assert len(cards)==1 and args.is_file() and 'issue.json' in args.read_text()
        original = app.panes()
        assert len(original) == 1
        with sqlite3.connect(app.data / 'station.sqlite3') as db:
            draft = json.loads(db.execute('SELECT data FROM linear_delegations').fetchone()[0])
            assert draft['work']['card'] == cards[0]['id'] and draft['code'] == 'OPS-24'
            assert db.execute("SELECT count(*) FROM items WHERE source='ext.source-company' AND present=1").fetchone() == (2,)
            assert db.execute('SELECT count(*) FROM source_links').fetchone() == (1,)
        docs = list((app.data / 'linear-delegations').rglob('issue.json'))
        assert len(docs) == 1 and json.loads(docs[0].read_text())['source'] == 'ext.source-company'
        assert 'checklist.pdf' not in docs[0].read_text() and 'checklist.pdf' not in args.read_text()
        assert not list(app.cwd.iterdir())
        print('PASS independent adapter, mixed and filtered tasks, Markdown, private attachment picker, isolated single session')
        path = app.data / 'feeds' / 'source-company.json'
        ticket = dict(ref='OPS-24', subject='新清单', team='AT', group='Atlas', level=2,
                      replies=[dict(id='c1', by='林晴', at='2026-12-28T06:30:00Z', text='前一条'),
                               dict(id='c2', by='林晴', at='2026-12-28T07:30:00Z', text='**更新后的证据**')])
        feed = json.dumps(dict(account='example', tickets=[ticket]), ensure_ascii=False)
        path.write_text(feed)
        path.chmod(0o600)
        def switch(line):
            if line.startswith('Corrupt '):
                path.write_text('{"tickets":')
            elif line.startswith('Remove '):
                path.unlink()
            elif line.startswith('Account '):
                path.write_text(feed.replace('example','replaced'))
            elif line.startswith('Restore '):
                path.write_text(feed)
                path.chmod(0o600)

        cards = app.run('updates', source, on_event=switch)
        assert len(cards) == 1 and original == app.panes() and path.read_text() == feed
        with sqlite3.connect(app.data / 'station.sqlite3') as db:
            assert db.execute('SELECT count(*) FROM source_threads').fetchone() == (0,)
            assert db.execute('SELECT count(*) FROM source_links').fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM items WHERE source='linear.mine'").fetchone() == (4,)
            assert db.execute("SELECT count(*) FROM items WHERE source='ext.source-company'").fetchone() == (0,)
        print('PASS update, rollback, reconnect, isolated failure recovery and uninstall without losing session')
        path.write_text(feed.replace('OPS-24','OPS-25'))
        cards = app.run('paired', source)
        assert len(cards)==3 and len(app.panes())==3
        with sqlite3.connect(app.data / 'station.sqlite3') as db:
            launch = json.loads(db.execute('SELECT data FROM linear_launches').fetchone()[0])
            assert launch['source']=='ext.source-company' and launch['code']=='OPS-25'
            assert launch['work']['startedAt'] and launch['check']['startedAt']
            directory=app.data/'linear-runs'/launch['id']
            snap=json.loads((directory/'issue.json').read_text())
            assert snap['source']=='ext.source-company' and snap['identifier']=='OPS-25' and snap['project']['name']=='Atlas'
            assert '清单' in (directory/'consensus.md').read_text()
            assert '依据' in (directory/'acceptance.md').read_text()
        print('PASS two bound CLI sessions and one immutable third-party task snapshot')
    finally:
        app.cleanup()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--binary', type=Path, default=APP/'src-tauri/target/debug/vim-canvas')
    parser.add_argument('--artifacts', type=Path)
    demo = parser.add_mutually_exclusive_group(required=True)
    demo.add_argument('--package', type=Path)
    demo.add_argument('--starter', type=Path, help='Directory of a built my-company from the exported source kit')
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='vc-sources-') as temp:
        scenario(Path(temp).resolve(), args.binary.resolve(), str(args.artifacts.resolve()) if args.artifacts else None, args.package, args.starter)
