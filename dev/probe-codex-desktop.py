#!/usr/bin/env python3
"""Isolated two-profile Desktop capability probe. Requires Xephyr and bwrap.
Never connects to the user's display for Desktop or uses the user's profiles.
"""
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time


def stop_group(process):
    if process and process.poll() is None:
        try:
            os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
        except ProcessLookupError:
            pass


def descendant(pid, ancestor):
    seen = set()
    while pid > 1 and pid not in seen:
        if pid == ancestor:
            return True
        seen.add(pid)
        try:
            pid = int(Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[1])
        except (OSError, ValueError, IndexError):
            return False
    return False


def inner(root):
    import pyatspi
    children = []
    try:
        for index in range(2):
            profile = root / ('profile-' + str(index))
            codex = root / ('codex-' + str(index))
            profile.mkdir()
            codex.mkdir()
            env = dict(os.environ, CODEX_HOME=str(codex), CODEX_ELECTRON_USER_DATA_PATH=str(profile),
                       NO_AT_BRIDGE='0', ELECTRON_ENABLE_ACCESSIBILITY='1')
            children.append(subprocess.Popen(['/usr/lib/chatgpt/ChatGPT', '--no-sandbox',
                '--force-renderer-accessibility', '--user-data-dir=' + str(profile)],
                env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True))
        deadline = time.monotonic() + 12
        roots = []
        total_roots = 0
        diagnostics = []
        while time.monotonic() < deadline:
            time.sleep(1)
            desktop = pyatspi.Registry.getDesktop(0)
            total_roots = desktop.childCount
            roots = []
            diagnostics = []
            for index in range(desktop.childCount):
                try:
                    app = desktop.getChildAtIndex(index)
                    try:
                        pid = int(app.get_process_id())
                    except Exception as error:
                        diagnostics.append(type(error).__name__)
                        continue
                    try:
                        comm = Path(f'/proc/{pid}/comm').read_text().strip()
                        ancestry = [descendant(pid, p.pid) for p in children]
                    except OSError:
                        comm, ancestry = 'unavailable', []
                    diagnostics.append({'pid': pid, 'comm': comm, 'children': app.childCount, 'ancestry': ancestry})
                    owners = [n for n, p in enumerate(children) if descendant(pid, p.pid)]
                    if owners:
                        roots.append({'profileIndex': owners[0], 'children': app.childCount})
                except Exception:
                    pass
            if len({r['profileIndex'] for r in roots if r['children'] > 0}) == 2:
                break
        print(json.dumps({'profilesRequested': 2, 'rootProcessesAlive': [p.poll() is None for p in children],
                          'accessibilityRoots': roots, 'totalAccessibilityRoots': total_roots, 'diagnostics': diagnostics, 'launchedPids': [p.pid for p in children], 'threadVerified': False,
                          'reason': 'No authenticated test threads provisioned'}), flush=True)
    finally:
        for process in children:
            stop_group(process)


def main():
    if len(sys.argv) > 1 and sys.argv[1] == '--inner':
        inner(Path(sys.argv[2]))
        return
    if not all(shutil.which(x) for x in ['Xephyr', 'bwrap', 'dbus-run-session']):
        raise SystemExit('Xephyr, bwrap and dbus-run-session required')
    with tempfile.TemporaryDirectory(prefix='codex-desktop-probe-') as tmp:
        display = next((f':{n}' for n in range(90, 120)
                        if not Path(f'/tmp/.X11-unix/X{n}').exists() and not Path(f'/tmp/.X{n}-lock').exists()), None)
        if not display:
            raise SystemExit('No unused nested display')
        x = subprocess.Popen(['Xephyr', display, '-screen', '1280x800', '-nolisten', 'tcp', '-ac'],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        try:
            for _ in range(50):
                if Path('/tmp/.X11-unix/X' + display[1:]).exists():
                    break
                if x.poll() is not None:
                    raise SystemExit('Nested display failed')
                time.sleep(.1)
            command = ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--tmpfs', '/tmp',
                       '--ro-bind', '/tmp/.X11-unix', '/tmp/.X11-unix', '--bind', tmp, tmp,
                       '--dev', '/dev', '--proc', '/proc', '--unshare-net', '--unshare-pid', '--die-with-parent', '--clearenv',
                       '--setenv', 'HOME', tmp, '--setenv', 'DISPLAY', display,
                       '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
                       '--setenv', 'XDG_CONFIG_HOME', tmp + '/config',
                       '--setenv', 'XDG_CACHE_HOME', tmp + '/cache',
                       '--setenv', 'XDG_DATA_HOME', tmp + '/data',
                       '--setenv', 'XDG_RUNTIME_DIR', tmp + '/runtime',
                       'dbus-run-session', '--', '/usr/bin/python3', str(Path(__file__).resolve()), '--inner', tmp]
            Path(tmp, 'runtime').mkdir(mode=0o700)
            result = subprocess.run(command, timeout=40, capture_output=True, text=True)
            if result.returncode:
                raise SystemExit('Isolated Desktop probe failed')
            print(result.stdout.strip())
        finally:
            stop_group(x)


if __name__ == '__main__':
    main()
