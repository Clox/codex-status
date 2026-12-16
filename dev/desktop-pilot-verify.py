#!/usr/bin/env python3
"""Verify a displayed pilot thread. The new UI fallback is limited to the known test."""
import json
from pathlib import Path
import runpy
import sqlite3
import sys
import gi
gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
from gi.repository import Gtk, Gdk  # noqa: E402

helper = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'bin/codex-desktop-atspi'))
pid, thread_id, profile = int(sys.argv[1]), sys.argv[2], sys.argv[3]
marker = 'Svara endast med OK. Detta ar ett isolerat integrationstest.'


def verify_pilot_marker(root):
    # This fallback only proves the single, known test thread in an isolated profile.
    if profile not in ('a', 'b'):
        return False
    base = Path.home() / '.local/share/codex-status-dev/desktop-pilot' / profile / 'codex'
    db = sqlite3.connect((base / 'state_5.sqlite').as_uri() + '?mode=ro', uri=True)
    try:
        rows = db.execute('select id, rollout_path from threads').fetchall()
    finally:
        db.close()
    if len(rows) != 1 or rows[0][0] != thread_id:
        return False
    rollout = Path(rows[0][1]).resolve()
    if not rollout.is_relative_to(base.resolve()) or not rollout.is_file() or rollout.stat().st_size > 8 * 1024 * 1024:
        return False
    found = False
    with rollout.open() as stream:
        for line in stream:
            event = json.loads(line)
            payload = event.get('payload') or {}
            if (event.get('type') == 'response_item' and payload.get('type') == 'message'
                    and payload.get('role') == 'user' and marker in json.dumps(payload.get('content'), ensure_ascii=False)):
                found = True
                break
    if not found:
        return False
    nodes = [node for node in helper['walk'](root, limit=40) if helper['visible'](node)]
    if sum(helper['role_name'](node) == 'push button' and
           helper['node_name'](node) == 'Switch mode, current mode: Codex' for node in nodes) != 1:
        return False
    matches = []
    for node in nodes:
        if helper['role_name'](node) != 'static' or helper['node_name'](node) != marker:
            continue
        parent = node
        for _ in range(4):
            parent = parent.parent
            if helper['role_name'](parent) == 'paragraph':
                matches.append(node)
                break
    return len(matches) == 1


try:
    root = helper['unique_root'](pid)
    helper['require_renderer_tree'](root)
    if not verify_pilot_marker(root):
        # The older Desktop UI exposes an exact deeplink through its action menu.
        if len(helper['visible_named'](root, ['Chat actions'])) != 1:
            raise ValueError('NO_VERIFIABLE_THREAD_CONTROL')
        clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
        ok, targets = clipboard.wait_for_targets()
        allowed = {'TARGETS', 'TIMESTAMP', 'MULTIPLE', 'SAVE_TARGETS', 'UTF8_STRING', 'STRING',
                   'TEXT', 'COMPOUND_TEXT', 'text/plain', 'text/plain;charset=utf-8', 'text/plain;charset=UTF-8'}
        if ok and any(target.name() not in allowed for target in targets):
            raise ValueError('CLIPBOARD_NON_TEXT')
        helper['verify_thread'](root, thread_id)
    print('VERIFIED')
except Exception:
    print('NOT_VERIFIED')
    raise SystemExit(1)
