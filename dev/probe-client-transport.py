#!/usr/bin/env python3
"""Run the installed App Server against a temporary synthetic Responses API."""
import http.server
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile
import threading

root = Path(__file__).resolve().parents[1]
base = runpy.run_path(str(root / 'dev/probe-codex-hooks.py'))['Model']
class StreamingModel(base):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        names = {tool.get('name') for tool in request.get('tools', [])}
        calls = any(item.get('type') == 'function_call_output' for item in request.get('input', []) if isinstance(item, dict))
        tool = None
        if not calls:
            if 'shell_command' in names:
                tool = ('shell_command', {'command': 'pwd'})
            elif 'shell' in names:
                tool = ('shell', {'command': ['/bin/sh', '-c', 'pwd']})
            elif 'exec_command' in names:
                tool = ('exec_command', {'cmd': 'pwd'})
        item = ({'id': 'fc_test', 'type': 'function_call', 'status': 'completed', 'call_id': 'call_test',
                 'name': tool[0], 'arguments': json.dumps(tool[1])} if tool else
                {'id': 'msg_test', 'type': 'message', 'role': 'assistant', 'status': 'completed',
                 'content': [{'type': 'output_text', 'text': 'Synthetic answer', 'annotations': []}]})
        response = {'id': 'resp_test', 'object': 'response', 'status': 'completed', 'output': [item],
                    'usage': {'input_tokens': 1, 'output_tokens': 1, 'total_tokens': 2}}
        events = [{'type': 'response.created', 'response': {**response, 'status': 'in_progress', 'output': []}},
                  {'type': 'response.output_item.added', 'output_index': 0, 'item': item}]
        if not tool:
            events += [{'type': 'response.output_text.delta', 'item_id': 'msg_test', 'output_index': 0,
                        'content_index': 0, 'delta': 'Synthetic '},
                       {'type': 'response.output_text.delta', 'item_id': 'msg_test', 'output_index': 0,
                        'content_index': 0, 'delta': 'answer'}]
        events += [{'type': 'response.output_item.done', 'output_index': 0, 'item': item},
                   {'type': 'response.completed', 'response': response}]
        body = ''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
model = StreamingModel
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), model)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with tempfile.TemporaryDirectory(prefix='codex-client-probe-') as tmp:
        home = Path(tmp)
        account_home = home / 'accounts' / 'one'
        profile = account_home / 'codex'
        profile.mkdir(parents=True)
        (home / 'accounts' / 'other').mkdir()
        (profile / 'config.toml').write_text('model = "test-model"\nmodel_provider = "local_test"\n'
            '[model_providers.local_test]\nname = "Synthetic"\n'
            f'base_url = "http://127.0.0.1:{server.server_port}/v1"\n'
            'wire_api = "responses"\nrequires_openai_auth = false\n')
        env = ['--setenv', 'HOME', str(account_home), '--setenv', 'PROBE_ISOLATED', '1', '--setenv', 'CODEX_HOME', str(profile),
               '--setenv', 'XDG_CONFIG_HOME', tmp + '/config', '--setenv', 'XDG_CACHE_HOME', tmp + '/cache',
               '--setenv', 'XDG_DATA_HOME', tmp + '/data', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
               '--setenv', 'PROBE_CODEX', shutil.which('codex'),
               '--setenv', 'PROBE_MODEL_URL', f'http://127.0.0.1:{server.server_port}/v1']
        prefix = ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--tmpfs', '/tmp', '--bind', tmp, tmp,
                        '--dev', '/dev', '--proc', '/proc', '--unshare-pid', '--die-with-parent',
                        '--clearenv', *env, '--chdir', tmp, shutil.which('node')]
        for script in ['probe-client-transport.js', 'probe-client-workflow.js']:
            subprocess.run([*prefix, str(root / 'dev' / script)], check=True, timeout=90)
finally:
    server.shutdown()
