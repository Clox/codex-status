#!/usr/bin/env python3
"""Exercise App Server thread operations in an empty, network-isolated profile."""
import http.server
import json
import runpy
import threading
import os
from pathlib import Path
import select
import sqlite3
import shutil
import subprocess
import tempfile
import time


def main():
    codex = shutil.which('codex')
    if not codex or not shutil.which('bwrap'):
        raise SystemExit('codex and bwrap required')
    with tempfile.TemporaryDirectory(prefix='codex-app-probe-') as tmp:
        home = Path(tmp)
        profile = home / 'codex'
        profile.mkdir()
        # Seed a persisted synthetic turn so resume exercises a real rollout.
        model = runpy.run_path(str(Path(__file__).with_name('probe-codex-hooks.py')))['Model']
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), model)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        (profile / 'config.toml').write_text('model = "test-model"\nmodel_provider = "local_test"\n'
            '[model_providers.local_test]\nname = "Synthetic"\n'
            f'base_url = "http://127.0.0.1:{server.server_port}/v1"\n'
            'wire_api = "responses"\nrequires_openai_auth = false\n')
        base = ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--tmpfs', '/tmp', '--bind', tmp, tmp,
                '--dev', '/dev', '--proc', '/proc', '--unshare-pid', '--die-with-parent', '--clearenv',
                '--setenv', 'HOME', tmp, '--setenv', 'CODEX_HOME', str(profile),
                '--setenv', 'XDG_CONFIG_HOME', tmp + '/config', '--setenv', 'XDG_CACHE_HOME', tmp + '/cache',
                '--setenv', 'XDG_DATA_HOME', tmp + '/data', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
                '--chdir', tmp]
        seed = subprocess.run(base + [codex, 'exec', '--skip-git-repo-check', '--sandbox', 'read-only',
                                      '--json', 'Synthetic seed'], capture_output=True, timeout=30)
        if seed.returncode:
            raise SystemExit('Synthetic thread seed failed')
        started_event = next((json.loads(line) for line in seed.stdout.splitlines()
                              if json.loads(line).get('type') == 'thread.started'), {})
        seeded_id = started_event.get('thread_id')
        if not seeded_id:
            raise SystemExit('Synthetic thread identity missing')
        def receipt():
            database = profile / 'state_5.sqlite'
            if not database.exists():
                return None
            try:
                with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True) as db:
                    db.execute('pragma query_only=on')
                    row = db.execute('select * from thread_read_receipts where thread_id=?', (seeded_id,)).fetchone()
                    return tuple(row) if row else None
            except sqlite3.Error:
                return None
        before_receipt = receipt()
        command = ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--tmpfs', '/tmp', '--bind', tmp, tmp,
                   '--dev', '/dev', '--proc', '/proc', '--unshare-net', '--unshare-pid', '--die-with-parent', '--clearenv',
                   '--setenv', 'HOME', tmp, '--setenv', 'CODEX_HOME', str(profile),
                   '--setenv', 'XDG_CONFIG_HOME', tmp + '/config', '--setenv', 'XDG_CACHE_HOME', tmp + '/cache',
                   '--setenv', 'XDG_DATA_HOME', tmp + '/data', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
                   '--chdir', tmp, codex, 'app-server']
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        buffer = b''

        def send(message):
            process.stdin.write((json.dumps(message) + '\n').encode())
            process.stdin.flush()

        def request(identifier, method, params):
            nonlocal buffer
            send({'id': identifier, 'method': method, 'params': params})
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                while b'\n' in buffer:
                    line, buffer = buffer.split(b'\n', 1)
                    try:
                        value = json.loads(line)
                        if value.get('id') == identifier:
                            return value
                    except ValueError:
                        pass
                ready, _, _ = select.select([process.stdout], [], [], max(0, deadline - time.monotonic()))
                if ready:
                    chunk = os.read(process.stdout.fileno(), 65536)
                    if not chunk:
                        break
                    buffer += chunk
            return {'error': {'code': 'timeout-or-closed'}}

        def outcome(reply):
            return 'ok' if 'result' in reply else 'error:' + str(reply.get('error', {}).get('code'))

        try:
            init = request(1, 'initialize', {'clientInfo': {'name': 'codex_status_probe', 'version': '1'}})
            if 'result' not in init:
                raise SystemExit('initialize failed: ' + outcome(init))
            send({'method': 'initialized', 'params': {}})
            listing = request(2, 'thread/list', {'limit': 5})
            missing = request(3, 'thread/read', {'threadId': '00000000-0000-0000-0000-000000000000'})
            started = request(4, 'thread/start', {'cwd': tmp, 'approvalPolicy': 'never', 'sandbox': 'read-only'})
            thread_id = started.get('result', {}).get('thread', {}).get('id')
            read = request(5, 'thread/read', {'threadId': thread_id}) if thread_id else {}
            unsub = request(6, 'thread/unsubscribe', {'threadId': thread_id}) if thread_id else {}
            seeded_read = request(7, 'thread/read', {'threadId': seeded_id})
            after_read = receipt()
            resumed = request(8, 'thread/resume', {'threadId': seeded_id})
            after_resume = receipt()
            # Release the App Server's writer before asking a separate CLI to resume.
            process.terminate()
            process.wait(timeout=3)
            next_turn = subprocess.run(base + [codex, 'exec', 'resume', '--skip-git-repo-check', '--last',
                '--json', 'Synthetic next turn'], capture_output=True, timeout=30)
            after_turn = receipt()
            print(json.dumps({'initialize': outcome(init), 'list': outcome(listing),
                'missingRead': outcome(missing), 'start': outcome(started),
                'read': outcome(read), 'unsubscribe': outcome(unsub), 'resume': outcome(resumed), 'seededRead': outcome(seeded_read),
                'receiptPresentBefore': before_receipt is not None, 'receiptChangedOnRead': before_receipt != after_read,
                'receiptChangedOnResume': after_read != after_resume,
                'nextTurn': 'ok' if next_turn.returncode == 0 else 'failed',
                'receiptChangedOnNextTurn': after_resume != after_turn, 'desktopAttached': False}, indent=2))
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            server.shutdown()


if __name__ == '__main__':
    main()
