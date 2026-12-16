#!/usr/bin/env python3
"""Verify a displayed pilot thread using the existing AT-SPI helper."""
import runpy
import sys
import time
import gi
gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
from gi.repository import Gtk, Gdk  # noqa: E402

helper = runpy.run_path(str(__import__('pathlib').Path(__file__).resolve().parents[1] / 'bin/codex-desktop-atspi'))
clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
ok, targets = clipboard.wait_for_targets()
allowed = {'TARGETS', 'TIMESTAMP', 'MULTIPLE', 'SAVE_TARGETS', 'UTF8_STRING', 'STRING',
           'TEXT', 'COMPOUND_TEXT', 'text/plain', 'text/plain;charset=utf-8', 'text/plain;charset=UTF-8'}
if ok and any(target.name() not in allowed for target in targets):
    print('CLIPBOARD_NON_TEXT')
    raise SystemExit(2)
try:
    root = helper['unique_root'](int(sys.argv[1]))
    helper['require_renderer_tree'](root)
    helper['verify_thread'](root, sys.argv[2])
    print('VERIFIED')
except Exception as error:
    print('NOT_VERIFIED')
    raise SystemExit(1)
