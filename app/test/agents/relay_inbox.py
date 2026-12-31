"""Opt-in local models for installed CLI inbox tests (no user config)."""
import json
import re
import shlex
import subprocess
import time

from grok import tool_response

REAL = {'opencode': 'opencode', 'mimo': 'mimocode', 'copilot': 'copilot',
        'kimi': 'kimi-code', 'crush': 'crush'}


def flags(name, data):
    if name in ('kimi', 'crush'):
        # Only the isolated E2E process, with no credentials or user project.
        # The loopback provider emits exclusively the allowlisted calls below.
        return ['-y', '--add-dir', str(data / 'linear-runs')] if name == 'kimi' else [
            '-y', '--data-dir', str(data / 'crush')]
    if name == 'copilot':
        # Limited to this test process with a local provider. Only the
        # constructed commands below can run in the empty fixture project.
        return ['--disable-builtin-mcps', '--no-auto-update', '--add-dir', str(data / 'linear-runs'),
                '--allow-tool=shell(sh:*)']
    return ['--model', 'fixture/fixture-model']


def configure(home, env, server, names):
    config = {
        'autoupdate': False,
        'enabled_providers': ['fixture'],
        'provider': {'fixture': {
            'npm': '@ai-sdk/openai-compatible', 'name': 'Fixture',
            'options': {'baseURL': f'http://127.0.0.1:{server.server_port}/v1', 'apiKey': 'test-only'},
            'models': {'fixture-model': {'name': 'Fixture'}},
        }},
        'model': 'fixture/fixture-model', 'small_model': 'fixture/fixture-model',
    }
    env.update({
        'XDG_CONFIG_HOME': str(home / '.config'), 'XDG_DATA_HOME': str(home / 'data'),
        'XDG_CACHE_HOME': str(home / 'cache'), 'XDG_STATE_HOME': str(home / 'state'),
        'DISABLE_TELEMETRY': '1', 'DO_NOT_TRACK': '1',
    })
    url = f'http://127.0.0.1:{server.server_port}/v1'
    for cli in names:
        if cli == 'kimi':
            cfg = home / '.kimi-code'
            cfg.mkdir()
            env.update(KIMI_CODE_HOME=str(cfg), KIMI_CODE_DISABLE_AUTO_UPDATE='1')
            (cfg / 'config.toml').write_text(f'''default_model = "fixture"
[providers.fixture]
type = "openai"
base_url = "{url}"
api_key = "test-only"
[models.fixture]
provider = "fixture"
model = "fixture-model"
max_context_size = 120000
''')
            continue
        if cli == 'crush':
            path = home / '.config/crush/crush.json'
            path.parent.mkdir(parents=True)
            env.update(CRUSH_DISABLE_PROVIDER_AUTO_UPDATE='1')
            path.write_text(json.dumps({
                'options': {'disable_provider_auto_update':True, 'disable_metrics':True},
                'models': {k:{'model':'fixture-model', 'provider':'fixture'} for k in ('large','small')},
                'providers': {'fixture': {
                    'id':'fixture', 'type':'openai', 'name':'Fixture', 'base_url':url,
                    'api_key':'test-only', 'models':[{'id':'fixture-model', 'name':'Fixture model',
                        'context_window':120000, 'default_max_tokens':8000}]
                }}
            }))
            continue
        if cli == 'copilot':
            cfg = home / '.copilot'
            cfg.mkdir()
            (cfg / 'config.json').write_text(json.dumps({'trusted_folders':[str(home / '工程 with spaces')]}))
            env.update(COPILOT_PROVIDER_BASE_URL=f'http://127.0.0.1:{server.server_port}/v1',
                       COPILOT_PROVIDER_API_KEY='test-local', COPILOT_MODEL='fixture-model',
                       COPILOT_PROVIDER_TYPE='openai', COPILOT_TELEMETRY='off')
            continue
        name = REAL[cli]
        path = home / '.config' / name / (name + '.json')
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps(config))
        for flag in ('DISABLE_MODELS_FETCH', 'DISABLE_AUTOUPDATE', 'DISABLE_DEFAULT_PLUGINS',
                     'DISABLE_LSP_DOWNLOAD', 'DISABLE_CLAUDE_CODE'):
            env[name.upper() + '_' + flag] = '1'


def prepare_tui(app, leg):
    # Only the temporary desktop's tmux server and the empty fixture project.
    assert app.socket.startswith('vc-test-') and app.home.name.startswith(('vc-relay-', 'vc-context-'))
    assert leg['agent'] in ('kimi','crush') and leg['card'] in app.panes()
    target = '=vc-' + leg['card'] + ':'
    def tm(*args):
        return subprocess.check_output([*app.tmux, *args], env=app.env, text=True, timeout=3)
    for _ in range(14):
        output = tm('capture-pane', '-p', '-t', target)
        trust = 'Trust this folder?' in output or ('Trust this project?' in output and 'Trust and continue' in output)
        if trust and '工程 with spaces' in output:
            tm('send-keys', '-t', target, 'Enter')
        elif 'Choose a Model' in output and 'Fixture model' in output:
            tm('send-keys', '-t', target, 'Enter')
        elif 'Would you like to initialize now?' in output:
            tm('send-keys', '-t', target, 'Right', 'Enter')
        elif 'No session yet' in output or ('◇ Fixture model' in output and 'ctrl+p commands' in output):
            return
        time.sleep(.25)
    raise AssertionError('Fixture TUI not ready ' + output.strip()[-600:])


def handle(data, root, rounds, sent):
    """Only emit known commands for private test files, never run model text."""
    tools = [t['function']['name'] for t in data.get('tools', []) if 'function' in t]
    shell = next((tool for tool in tools if tool.lower() == 'bash'), None)
    if not shell:
        return None
    messages = data['messages']
    first = next((m['content'] for m in messages if m.get('role') == 'user'
                  and '本次流程的' in str(m['content'])), None)
    if not first:
        return None
    role = 'work' if '本次流程的执行 Agent' in str(first) else 'check'
    # Kimi may append a date reminder after the user or tool message.
    text = next((str(m['content']) for m in reversed(messages)
                 if m.get('role') == 'tool' or m.get('content') == first), '')
    if 'END ·' in text:
        return None
    directory, = (root / 'linear-runs').iterdir()
    assert directory.resolve().parent == root.resolve() / 'linear-runs'
    script = directory / (role + '.sh')
    assert script.is_file() and not script.is_symlink()
    # Copilot treats absolute executables as additional directory reads.
    executable = 'sh' if 'write_bash' in tools or 'read_bash' in tools else '/bin/sh'
    cmd = shlex.join([executable, str(script)])
    match = re.search(r'第 (\d+)/3 轮 · (执行|验收)。.*?report ([a-f0-9]{16}) CODE', text, re.S)
    if match:
        n, label, key = match.groups()
        assert label == ('执行' if role == 'work' else '验收')
        assert (directory / (role + '.current')).read_text() == key
        assert key not in sent
        n = int(n)
        if role == 'work':
            if n > 1:
                assert '复现步骤 A' in text and '证据 B' in text
            signal, body = 'READY', f'第 {n} 次交付记录，测试记录 C。'
        else:
            assert f'第 {n} 次交付记录' in text
            signal, body = ('REWORK', '复现步骤 A，证据 B。') if n < rounds else ('PASS', '复验通过。')
        sent[key] = (role, signal)
        command = f"{cmd} report {key} {signal} <<'VIMBER_{key}_EOF'\n{body}\nVIMBER_{key}_EOF\n{cmd} wait {key}"
        print('  REAL INBOX', role, n, signal, flush=True)
    elif '本次流程的' in text or 'WAIT ·' in text:
        command = cmd + ' wait'
    else:
        raise AssertionError('Unexpected fixture request from ' + role + ' ' + text[-120:])
    frames = tool_response(shell, {'description': '交接本机测试数据', 'command': command})
    frames[0]['choices'][0]['delta']['tool_calls'][0]['id'] += '_' + str(len(messages))
    return frames
