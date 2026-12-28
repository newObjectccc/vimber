"""Isolated Work Station rework/acceptance round trips.

Use with the desktop e2e build. No real Linear account, model tokens, project,
or production tmux server. The fixture supplies only synthetic decisions.
"""
import argparse
import json
import re
import shlex
import shutil
import sqlite3
import subprocess
import tempfile
from pathlib import Path

import relay_inbox
from linear import seed
from provider import setup, TEXT
from run import APP, HERE, Desktop, script


LOCAL = {
    'codex': [],
    'grok': [],
    'claude': [],  # Some interactive releases reject --tools. Only text replies here.
    'pi': ['--no-approve', '--no-extensions', '--no-skills', '--no-mcp',
           '--no-tools', '--no-context-files', '--provider', 'fixture', '--model', 'fixture-model'],
}


MANUAL = ['kimi', 'zcode', 'crush', 'dsh']
FIXTURES = MANUAL + ['droid','opencode','mimo','devin','copilot','cursor-agent','gemini','qwen']


def install(app, name, installed):
    if name in FIXTURES and name not in installed:
        # The dispatcher checks the foreground executable name for Droid.
        node = shutil.which('node')
        if name == 'droid':
            node = shutil.copy2(node, app.home / 'droid')
        prefix = ''
        if name == 'dsh':
            prefix = '# @deepseek-ai/dsh\n'
            (app.home / '.dsh/profiles/tui').mkdir(parents=True)
        script(app.bin / name, prefix + 'exec ' + shlex.join([str(node), str(HERE/'relay-cli.mjs'), name]) + ' "$@"')
        print('  process fixture', name, flush=True)
        return
    program = shutil.which(name)
    if not program:
        raise RuntimeError('Missing CLI ' + name)
    flags = relay_inbox.flags(name, app.data) if name in installed else LOCAL[name]
    script(app.bin / name, 'exec ' + shlex.join([program, *flags]) + ' "$@"')


def launch(app):
    with sqlite3.connect(app.data / 'station.sqlite3') as db:
        rows = db.execute('SELECT data FROM linear_launches').fetchall()
        assert len(rows) == 1
        return json.loads(rows[0][0])


def grok_config(home, env, server):
    base = "http://127.0.0.1:" + str(server.server_port)
    env.update({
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
base_url = "{base}/v1"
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


def scenario(home, args):
    cwd = home / '工程 with spaces'
    cwd.mkdir()
    server, env = setup(home, cwd)
    if 'grok' in (args.work, args.check):
        grok_config(home, env, server)
    if 'claude' in (args.work, args.check):
        # Only the empty, temporary fixture folder. No user settings or hooks.
        path = home / '.claude/.claude.json'
        cfg = json.loads(path.read_text())
        cfg.update(projects={str(cwd): {'hasTrustDialogAccepted': True, 'hasCompletedProjectOnboarding': True}})
        path.write_text(json.dumps(cfg))
    installed = {args.work, args.check} & relay_inbox.REAL.keys() if args.installed else set()
    sent = {}
    if installed:
        assert args.outcome in ('pass', 'rework')
        relay_inbox.configure(home, env, server, installed)
    app = Desktop(home, args.binary.resolve(), args.artifacts, env)
    source = (HERE / 'relay.js').read_text()
    requests = []
    end = {'limit':'exhausted', 'uncertain':'stopped'}.get(args.outcome, 'passed')
    rounds = 3 if end == 'exhausted' else 1 if args.outcome in ('pass','uncertain') else 2
    app.config.update(work=args.work, check=args.check, end=end, rounds=rounds,
                      restart=args.restart, outcome=args.outcome, installed=sorted(installed), manual=MANUAL)

    def answer(kind, stream, body):
        data = json.loads(body)
        if installed and kind == 'completions':
            tool = relay_inbox.handle(data, app.data, rounds, sent)
            if tool:
                yield from tool
                return
        text = '测试响应'
        messages = data.get('input') or data.get('messages') or []
        inputs = [m for m in messages if isinstance(m, dict) and m.get('role') == 'user']
        query = json.dumps(inputs[-1], ensure_ascii=False) if inputs else ''
        if kind in ('messages', 'responses') and not data.get('tools'):
            query = ''  # title or suggestions
        pointer = re.search(r'Vimber 请读资料目录内 ([a-f0-9]{16}\.md)', query)
        if pointer:
            path = next((app.data / 'linear-runs').glob('*/' + pointer.group(1)))
            assert path.stat().st_mode & 0o077 == 0
            query = path.read_text()
        job = re.search(r'第 (\d+)/3 轮 · (执行|验收)。.*?VIMBER ([0-9a-f]{16}) CODE', query)
        if '本次流程的独立验收 Agent' in query:
            text = '监听已就绪'
        elif job:
            num, role, key = job.groups()
            num = int(num)
            if role == '执行':
                if num > 1:
                    assert '复现步骤 A' in query and '证据 B' in query, 'missing feedback'
                result = 'READY'
                text = f'第 {num} 次交付记录，测试记录 C。'
            else:
                if not any(r[1] == '验收' and r[0] == num for r in requests):
                    assert f'第 {num} 次交付记录' in query, 'missing delivery'
                result = 'REWORK' if num < rounds or end == 'exhausted' else 'PASS'
                if num == 1 and not any(r[1] == '验收' for r in requests):
                    if args.outcome == 'blocked':
                        result = 'BLOCKED'
                    elif args.outcome in ('missing','uncertain'):
                        result = ''
                text = {'REWORK':'复现步骤 A，证据 B。请修正搜索结果。',
                        'PASS':'复验通过。清空后仍显示最近会话，键盘焦点正常。',
                        'BLOCKED':'请先在本机登录测试环境。',
                        '':'验收通过 PASS。此行测试缺失正式标记时不推进。'}[result]
            if result:
                text += '\nVIMBER ' + key + ' ' + result
            # Grok can make multiple background requests with identical history.
            if not any(r[-1] == key for r in requests):
                requests.append((num, role, result, key))
                print('  REPORT', num, role, result or 'no marker', flush=True)
        for frame in stream:
            # A real model can split the final marker and ID across SSE events.
            if kind == 'completions' and '\nVIMBER ' in text and 'grok' in (args.work, args.check):
                choice = frame['choices'][0]
                if choice['delta'].get('content') == TEXT:
                    start = text.index('\nVIMBER ')
                    for part in (text[:start], text[start:start+3], text[start+3:start+16], text[start+16:]):
                        choice['delta'] = {'content': part}
                        if part == text[:start]:
                            choice['delta']['role'] = 'assistant'
                        yield frame
                    continue
            yield json.loads(json.dumps(frame, ensure_ascii=False).replace(
                TEXT, json.dumps(text, ensure_ascii=False)[1:-1]))

    server.stream_test = answer
    try:
        for name in {args.work, args.check}:
            install(app, name, installed)
        app.run('init', source)
        seed(app, 'baseline')
        def event(line):
            if line.startswith('PREPARE_TUI '):
                role = json.loads(line.split(' ', 1)[1])
                assert role in ('work','check')
                relay_inbox.prepare_tui(app, launch(app)[role])
        cards = app.run('start', source, on_event=event)
        first = app.panes()
        if args.outcome == 'uncertain':
            # Simulate exit between the durable reservation and the last SQLite write.
            # A reply without a receipt is already present in the original CLI.
            previous = launch(app)
            assert previous['flow']['stage'] == 'missing'
            previous['flow'].update(stage='sending', note='')
            with sqlite3.connect(app.data / 'station.sqlite3') as db:
                db.execute('UPDATE linear_launches SET data=? WHERE id=?', (json.dumps(previous), previous['id']))
        if args.restart or args.outcome == 'uncertain':
            assert launch(app)['flow']['round'] == (1 if args.outcome == 'uncertain' else 2)
            print('Reopening with same panes', first, flush=True)
            restored = app.run('reopen', source)
            assert first == app.panes()
            assert {c['id']: c['sid'] for c in cards} == {c['id']: c['sid'] for c in restored}
        pair = launch(app)
        assert len(first) == 2 and set(first) == {pair[r]['card'] for r in ['work','check']}
        flow = pair['flow']
        assert flow['stage'] == end and flow['round'] == rounds
        seen = [(r['round'], r['signal']) for r in flow['reports']]
        expected = []
        for i in range(1, rounds+1):
            expected.append((i, 'READY'))
            if end == 'stopped':
                break
            if args.outcome == 'blocked' and i == 1:
                expected.append((1, 'BLOCKED'))
            expected.append((i, 'PASS' if i == rounds and end == 'passed' else 'REWORK'))
        assert seen == expected, seen
        # Count actual inputs, not title generation / speculative API requests.
        inputs = []
        for role in ['work','check']:
            leg = pair[role]
            if leg['agent'] in installed:
                receipts = [(r['ticket'],r['signal']) for r in flow['reports'] if r['role'] == role]
                assert receipts == [(key,v) for key,(agent,v) in sent.items() if agent == role]
                print('Verified installed', role, leg['agent'], len(receipts), 'reports', flush=True)
                inputs.extend(receipts)
                continue
            if leg['agent'] in FIXTURES:
                reports = (home / (leg['card'] + '.reports')).read_text().splitlines()
                assert reports == [r['ticket'] + ' ' + r['signal'] for r in flow['reports'] if r['role'] == role]
                print('Verified fixture', role, leg['agent'], len(reports), 'reports', flush=True)
                inputs.extend(reports)
                continue
            sid = leg['sid']
            logs = {'claude': '.claude/projects/*/' + sid + '.jsonl',
                    'codex': '.codex/sessions/**/rollout-*' + sid + '.jsonl',
                    'pi': '.pi/agent/sessions/**/*' + sid + '.jsonl',
                    'grok': 'Grok data/sessions/**/' + sid + '/updates.jsonl'}
            path = next(home.glob(logs[leg['agent']]))
            def is_user(m):
                if m.get('isSidechain'):
                    return False
                if leg['agent'] == 'grok':
                    return m['params']['update']['sessionUpdate'] == 'user_message_chunk'
                if leg['agent'] == 'codex':
                    return m['type'] == 'response_item' and m['payload'].get('role') == 'user'
                return m.get('message', {}).get('role') == 'user'
            prompts = [json.dumps(m,ensure_ascii=False) for m in map(json.loads,path.read_text().splitlines()) if is_user(m)]
            ids = re.findall(r'Vimber 请读资料目录内 ([0-9a-f]{16})\.md', '\n'.join(prompts))
            wanted = rounds - 1 if role == 'work' else rounds + int(args.outcome in ('missing','blocked'))
            assert len(set(ids)) == len(ids) == wanted, (role, len(prompts), ids, wanted)
            print('Verified', role, leg['agent'], sid, len(ids), 'unique follow-ups', flush=True)
        assert len(requests) + len(inputs) == len(expected) + (args.outcome in ('missing','uncertain'))
        assert not any(cwd.iterdir()), 'relay wrote into the project'
        print('PASS', args.work, args.check, end, seen, 'panes', first, flush=True)
    except Exception:
        if (app.data / 'station.sqlite3').exists():
            for name in [p.stem for p in (app.data / 'status').glob('*.run')]:
                cmd = [*app.tmux, 'capture-pane', '-p', '-t', '=vc-' + name + ':']
                print('fixture', name, subprocess.run(cmd, env=app.env, text=True, capture_output=True).stdout.strip()[-520:])
        raise
    finally:
        app.cleanup()
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--binary', type=Path, default=APP/'src-tauri/target/debug/vim-canvas')
    parser.add_argument('--artifacts')
    parser.add_argument('--work', choices=list(LOCAL)+FIXTURES, default='codex')
    parser.add_argument('--check', choices=list(LOCAL)+FIXTURES, default='codex')
    parser.add_argument('--outcome', choices=['pass','rework','blocked','missing','limit','uncertain'], default='rework')
    parser.add_argument('--installed', action='store_true', help='use installed OpenCode/MiMo/Copilot/Kimi/Crush with loopback models')
    parser.add_argument('--restart', action='store_true')
    options = parser.parse_args()
    if options.artifacts:
        Path(options.artifacts).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='vc-relay-') as tmp:
        scenario(Path(tmp).resolve(), options)
