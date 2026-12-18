#!/usr/bin/env python3
"""Exercise explicit approval denial and interruption with a synthetic model."""
import http.server
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time

class Model(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        content = json.dumps(request.get('input', []))
        if 'interrupt-test' in content:
            time.sleep(5)
        names = {t.get('name') for t in request.get('tools', [])}
        outputs = any(i.get('type') == 'function_call_output' for i in request.get('input', []) if isinstance(i, dict))
        tool = None
        if not outputs and 'approval-test' in content:
            if 'exec_command' in names:
                tool = ('exec_command', {'cmd': 'pwd', 'sandbox_permissions': 'require_escalated',
                                        'justification': 'Synthetic approval test'})
            elif 'shell_command' in names:
                tool = ('shell_command', {'command': 'pwd', 'sandbox_permissions': 'require_escalated',
                                         'justification': 'Synthetic approval test'})
        item = ({'id': 'fc', 'type': 'function_call', 'status': 'completed', 'call_id': 'call',
                 'name': tool[0], 'arguments': json.dumps(tool[1])} if tool else
                {'id': 'msg', 'type': 'message', 'role': 'assistant', 'status': 'completed',
                 'content': [{'type': 'output_text', 'text': 'Synthetic answer', 'annotations': []}]})
        response = {'id': 'resp', 'object': 'response', 'status': 'completed', 'output': [item],
                    'usage': {'input_tokens': 1, 'output_tokens': 1, 'total_tokens': 2}}
        events = [{'type': 'response.created', 'response': {**response, 'status': 'in_progress', 'output': []}},
                  {'type': 'response.output_item.done', 'output_index': 0, 'item': item},
                  {'type': 'response.completed', 'response': response}]
        body = ''.join('data: ' + json.dumps(e) + '\n\n' for e in events).encode()
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Model)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with tempfile.TemporaryDirectory(prefix='codex-approval-probe-') as tmp:
        home = Path(tmp)
        profile = home / 'codex'
        profile.mkdir()
        (profile / 'config.toml').write_text('model = "test-model"\nmodel_provider = "local_test"\n'
            '[model_providers.local_test]\nname = "Synthetic"\n'
            f'base_url = "http://127.0.0.1:{server.server_port}/v1"\n'
            'wire_api = "responses"\nrequires_openai_auth = false\n')
        env = ['--setenv', 'HOME', tmp, '--setenv', 'CODEX_HOME', str(profile),
               '--setenv', 'PROBE_MODEL_URL', f'http://127.0.0.1:{server.server_port}/v1',
               '--setenv', 'XDG_CONFIG_HOME', tmp + '/config', '--setenv', 'XDG_CACHE_HOME', tmp + '/cache',
               '--setenv', 'XDG_DATA_HOME', tmp + '/data', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
               '--setenv', 'PROBE_CODEX', shutil.which('codex')]
        subprocess.run(['/usr/bin/bwrap', '--ro-bind', '/', '/', '--tmpfs', '/tmp', '--bind', tmp, tmp,
                        '--dev', '/dev', '--proc', '/proc', '--unshare-pid', '--die-with-parent',
                        '--clearenv', *env, '--chdir', tmp, shutil.which('node'),
                        str(Path(__file__).with_suffix('.js'))], check=True, timeout=60)
finally:
    server.shutdown()
