"""Test signed Outlook and Feishu adapters using native read-only clients on loopback."""
import argparse
import json
import sqlite3
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

from run import APP, HERE, Desktop


class Provider(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        assert self.headers.get('Authorization') == 'Bearer test-token'
        url = urlparse(self.path)
        params = parse_qs(url.query)
        base = 'http://127.0.0.1:%d/' % self.server.server_port
        self.server.requests.append(url.path)
        if url.path == '/me':
            assert params == {'$select':['id']}
            result = dict(id='one')
        elif url.path in ('/me/mailFolders/inbox/messages/delta','/me/mailFolders/archive/messages/delta'):
            assert self.headers.get('Prefer') and 'bodyPreview' in params['$select'][0]
            result = {'@odata.deltaLink':base + 'next',
                      'value':[dict(id='K', subject='请确认发版窗口', importance='high',
                                    flag=dict(flagStatus='flagged', dueDateTime=dict(dateTime='2026-12-30',timeZone='UTC')),
                                    conversationId='mail-thread', bodyPreview='请在周三之前回复可上线的时间。',
                                    webLink='https://outlook.example/message/K'),
                               dict(id='B', subject='private unflagged subject',flag=dict(flagStatus='notFlagged'))]}
        elif url.path == '/next':
            result = {'@odata.deltaLink':base + 'last','value':[{'id':'K','@removed':{}}]}
        elif url.path == '/authen/v1/user_info':
            result = dict(code=0, data=dict(tenant_key='tenant', open_id='member'))
        elif url.path == '/task/v2/tasks':
            assert params['type'] == ['my_tasks'] and params['completed'] == ['false']
            result = dict(code=0, data=dict(has_more=False, items=[
                dict(guid='K', task_id='T-37', summary='核对灰度清单', completed_at='0',
                     description='补上**回滚**步骤和检查人。', due=dict(timestamp='1798560000000',is_all_day=True))]))
        else:
            raise AssertionError(url.path)
        data = json.dumps(result).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def scenario(home, args, server):
    source = (HERE/'source_accounts.js').read_text()
    app = Desktop(home, args.binary.resolve(), str(args.artifacts.resolve()) if args.artifacts else None,
                  dict(VIMBER_TEST_ACCOUNT_PORT=str(server.server_port)))
    if args.outlook and args.feishu:
        app.config.update(outlook=args.outlook.read_text(),feishu=args.feishu.read_text())
    try:
        app.run('authorize',source)
        assert server.requests == ['/me','/me/mailFolders/inbox/messages/delta',
                                   '/authen/v1/user_info','/task/v2/tasks','/me',
                                   '/me/mailFolders/archive/messages/delta','/me','/next'], server.requests
        with sqlite3.connect(app.data/'station.sqlite3') as db:
            rows = db.execute('SELECT source, present, data FROM items ORDER BY source').fetchall()
            assert [(k, present) for k,present,_ in rows] == [('ext.source-feishu',1),('ext.source-outlook',0)]
            assert json.loads(rows[0][2])['dueAllDay']
            assert json.loads(rows[1][2])['dueZone'] == 'UTC'
            assert json.loads(rows[1][2])['thread'] == 'mail-thread'
            stored = ''.join(db.iterdump())
            assert 'test-token' not in stored and 'private unflagged subject' not in stored
        print('PASS signed services, cancel, explicit authorization, identity, folder grant expiry, flag removal and Feishu isolation')
        app.run('restart',source)
        assert len(server.requests)==8
        with sqlite3.connect(app.data/'station.sqlite3') as db:
            assert not db.execute('SELECT source FROM feeds').fetchall()
        print('PASS no token after restart, cached tasks and explicit disconnect')
    finally:
        app.cleanup()


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--binary', type=Path, default=APP/'src-tauri/target/debug/vim-canvas')
    parser.add_argument('--artifacts', type=Path)
    parser.add_argument('--outlook', type=Path, help='Test explicit file import with --feishu instead of the offline catalog')
    parser.add_argument('--feishu', type=Path)
    args=parser.parse_args()
    if bool(args.outlook) != bool(args.feishu):
        parser.error('use both --outlook and --feishu for file import')
    if args.artifacts:
        args.artifacts.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='vc-accounts-') as temp, ThreadingHTTPServer(('127.0.0.1',0),Provider) as server:
        server.requests=[]
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            scenario(Path(temp).resolve(),args,server)
        finally:
            server.shutdown()
