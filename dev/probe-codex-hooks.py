#!/usr/bin/env python3
"""Exercise installed Codex with a local synthetic model and temporary profile.
Only event names and payload field names are recorded. No real credentials used.
"""
import http.server
import json
import os
from pathlib import Path
import shutil
import shlex
import subprocess
import tempfile
import threading

EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse',
          'PostToolUse', 'PermissionRequest', 'Stop', 'Interrupt',
          'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact']


class Model(http.server.BaseHTTPRequestHandler):
    calls = 0
    tool_names = set()
    def log_message(self, *_):
        pass

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        Model.calls += 1
        names = {tool.get('name') for tool in request.get('tools', []) if tool.get('name')}
        Model.tool_names.update(names)
        tool = None
        if Model.calls == 1:
            if 'shell_command' in names:
                tool = ('shell_command', {'command': 'pwd'})
            elif 'shell' in names:
                tool = ('shell', {'command': ['/bin/sh', '-c', 'pwd']})
            elif 'exec_command' in names:
                tool = ('exec_command', {'cmd': 'pwd'})

        response = {'id': 'resp_test', 'object': 'response', 'status': 'completed',
                    'output': [{'id': 'msg_test', 'type': 'message', 'role': 'assistant',
                                'status': 'completed', 'content': [
                                    {'type': 'output_text', 'text': 'Test complete', 'annotations': []}]}],
                    'usage': {'input_tokens': 1, 'output_tokens': 1, 'total_tokens': 2}}
        if tool:
            response['output'] = [{'id': 'fc_test', 'type': 'function_call', 'status': 'completed',
                                   'call_id': 'call_test', 'name': tool[0], 'arguments': json.dumps(tool[1])}]
        events = [{'type': 'response.created', 'response': {**response, 'status': 'in_progress', 'output': []}},
                  {'type': 'response.output_item.done', 'output_index': 0, 'item': response['output'][0]},
                  {'type': 'response.completed', 'response': response}]
        body = ''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    codex = shutil.which('codex')
    if not codex or not shutil.which('bwrap'):
        raise SystemExit('codex and bwrap required')
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Model)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory(prefix='codex-hook-probe-') as tmp:
            root = Path(tmp)
            home = root / 'home'
            profile = home / 'codex'
            profile.mkdir(parents=True)
            log = root / 'events.jsonl'
            handler = root / 'record.py'
            handler.write_text('import json,sys\np=json.load(sys.stdin)\n'
                               'with open(sys.argv[1],"a") as f: '
                               ' f.write(json.dumps({"event":p.get("hook_event_name"),"fields":sorted(p.keys())})+"\\n")\n')
            cli = Path(__file__).resolve().parents[1] / 'bin' / 'codex-center'
            node = shutil.which('node')
            if not node:
                raise SystemExit('node required')
            recorder = shlex.join([node, str(cli), 'hook-record', '--instance', 'probe'])
            hooks = {event: [{'hooks': [{'type': 'command', 'command':
                     f'/usr/bin/python3 {handler} {log}', 'timeout': 5},
                     {'type': 'command', 'command': recorder, 'timeout': 10}]}] for event in EVENTS}
            (profile / 'hooks.json').write_text(json.dumps({'hooks': hooks}))
            (profile / 'config.toml').write_text(
                'model = "test-model"\nmodel_provider = "local_test"\n'
                '[model_providers.local_test]\nname = "Synthetic"\n'
                f'base_url = "http://127.0.0.1:{server.server_port}/v1"\n'
                'wire_api = "responses"\nrequires_openai_auth = false\n')
            command = ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--bind', tmp, tmp,
                       '--dev', '/dev', '--proc', '/proc', '--clearenv',
                       '--setenv', 'HOME', str(home), '--setenv', 'CODEX_HOME', str(profile),
                       '--setenv', 'XDG_CONFIG_HOME', str(home / 'config'),
                       '--setenv', 'XDG_CACHE_HOME', str(home / 'cache'),
                       '--setenv', 'XDG_DATA_HOME', str(home / 'data'),
                       '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
                       '--setenv', 'CODEX_CENTER_STORE', str(root / 'state' / 'store.json'),
                       '--chdir', tmp, codex, 'exec', '--dangerously-bypass-hook-trust',
                       '--skip-git-repo-check', '--sandbox', 'read-only', '--json', 'Synthetic test']
            result = subprocess.run(command, capture_output=True, timeout=45, text=True)
            resume_command = command[:command.index(codex)] + [codex, 'exec', 'resume',
                '--dangerously-bypass-hook-trust', '--skip-git-repo-check', '--last', '--json', 'Synthetic resume']
            resumed = subprocess.run(resume_command, capture_output=True, timeout=45, text=True)
            events = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
            signals = list((root / 'state' / 'hook-signals').glob('*.json'))
            records = [json.loads(file.read_text()) for file in signals]
            redacted = all(set(r) <= {'instanceId', 'threadId', 'event', 'at', 'category'} for r in records)
            print(json.dumps({'recordedSignals': len(records), 'redacted': redacted, 'exitCode': result.returncode, 'resumeExitCode': resumed.returncode, 'observed': events,
                              'configured': EVENTS, 'modelRequests': Model.calls, 'desktopTested': False}, indent=2))
            if result.returncode or resumed.returncode or not records or not redacted:
                # The profile is synthetic and contains no credentials.
                print('diagnostic:', (result.stderr + resumed.stderr)[-1500:])
                raise SystemExit(1)
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
