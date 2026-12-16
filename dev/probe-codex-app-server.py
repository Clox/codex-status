#!/usr/bin/env python3
"""Probe the installed CLI in an empty, network-isolated home."""
import json
import os
import select
import subprocess
import tempfile
import time

base = os.path.expanduser('~/.local/share/codex-status-dev/state')
with tempfile.TemporaryDirectory(prefix='probe-', dir=base) as home:
    os.mkdir(home + '/codex', mode=0o700)
    command = ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--bind', home, home,
               '--tmpfs', '/tmp', '--dev', '/dev', '--proc', '/proc', '--unshare-net']
    for key, value in {'HOME': home, 'CODEX_HOME': home + '/codex',
                       'XDG_CONFIG_HOME': home + '/config', 'XDG_CACHE_HOME': home + '/cache',
                       'XDG_DATA_HOME': home + '/data'}.items():
        command += ['--setenv', key, value]
    process = subprocess.Popen(command + ['codex', 'app-server'], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    buffer = b''
    def send(message):
        process.stdin.write((json.dumps(message) + '\n').encode())
        process.stdin.flush()
    def response(identifier):
        global buffer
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
            ready, _, _ = select.select([process.stdout], [], [], max(0, deadline-time.monotonic()))
            if ready:
                chunk = os.read(process.stdout.fileno(), 65536)
                if not chunk:
                    break
                buffer += chunk
        return {'error': {'code': 'timeout-or-closed'}}
    try:
        send({'id': 1, 'method': 'initialize', 'params': {'clientInfo': {'name': 'codex_status_probe', 'version': '1'}}})
        init = response(1)
        print('initialize:', 'ok' if 'result' in init else init.get('error', {}).get('code'))
        if 'result' in init:
            send({'method': 'initialized', 'params': {}})
            send({'id': 2, 'method': 'thread/list', 'params': {'limit': 1}})
            listing = response(2)
            print('thread/list:', 'ok' if 'result' in listing else listing.get('error', {}).get('code'))
            if 'result' in listing:
                print('isolated thread count:', len(listing['result'].get('data', [])))
            send({'id': 3, 'method': 'thread/read', 'params': {'threadId': '00000000-0000-0000-0000-000000000000'}})
            reading = response(3)
            print('missing thread rejected:', 'error' in reading)
    finally:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
