#!/usr/bin/env python3
"""Optional Cinnamon/X11 tray for the isolated DEV service."""
import json
import os
import subprocess
import sys
import urllib.parse
import urllib.request
import uuid
import warnings

warnings.filterwarnings('ignore', category=DeprecationWarning)

import gi
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk, GLib
try:
    import cairo
    from gi.repository import Gdk
except ImportError:
    cairo = None
try:
    gi.require_version('Notify', '0.7')
    from gi.repository import Notify
except (ValueError, ImportError):
    Notify = None

base = os.path.expanduser('~/.local/share/codex-status-dev')
seen_path = os.path.join(base, 'state', 'tray-seen.json')
launcher = os.path.join(base, 'bin', 'codex-status-dev')
notifications = []

def launch(*args):
    subprocess.Popen(['systemd-run', '--user', '--quiet', '--collect',
        '--unit=codex-status-dev-action-' + uuid.uuid4().hex, launcher, *args],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True)

def open_item(item):
    page = 'tasks' if item.get('kind') == 'task' else 'threads'
    params = {'item': item['id']}
    if item.get('instanceId'):
        params['instance'] = item['instanceId']
    launch('focus', page + '?' + urllib.parse.urlencode(params))

def read_seen():
    try:
        with open(seen_path, encoding='utf-8') as f:
            return set(json.load(f))
    except (OSError, ValueError, TypeError):
        return None

def save_seen(values):
    temp = seen_path + '.' + str(os.getpid()) + '.tmp'
    with open(temp, 'w', encoding='utf-8') as f:
        json.dump(sorted(values), f)
    os.replace(temp, seen_path)

def show_notification(item):
    if not Notify:
        return
    n = Notify.Notification.new('Codex Status DEV', item.get('title') or 'Ny uppmärksamhet', 'applications-development')
    if 'actions' in (Notify.get_server_caps() or []):
        n.add_action('open', 'Öppna', lambda *_: open_item(item))
        n.add_action('default', 'Öppna', lambda *_: open_item(item))
    try:
        n.show()
        notifications.append(n)
        if len(notifications) > 20:
            notifications.pop(0)
    except Exception:
        pass

def update_icon(count, attention):
    if not cairo:
        icon.set_from_icon_name('dialog-warning' if attention else 'applications-development')
        return
    try:
        surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, 32, 32)
        ctx = cairo.Context(surface)
        ctx.set_source_rgb(*( (0.9, 0.55, 0.16) if attention else (0.35, 0.83, 0.69) ))
        ctx.arc(16, 16, 15, 0, 6.2832)
        ctx.fill()
        ctx.set_source_rgb(0.06, 0.15, 0.12)
        ctx.select_font_face('Sans', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
        text = str(count) if count < 100 else '99+'
        ctx.set_font_size(15 if len(text) < 3 else 11)
        ext = ctx.text_extents(text)
        ctx.move_to((32-ext.width)/2-ext.x_bearing, (32-ext.height)/2-ext.y_bearing)
        ctx.show_text(text)
        icon.set_from_pixbuf(Gdk.pixbuf_get_from_surface(surface, 0, 0, 32, 32))
    except Exception:
        icon.set_from_icon_name('dialog-warning' if attention else 'applications-development')

def poll():
    try:
        with urllib.request.urlopen('http://127.0.0.1:8767/api/operations/tray', timeout=5) as response:
            data = json.load(response)
        items = data.get('attention', [])
        keys = {item['fingerprint'] for item in items}
        seen = read_seen()
        if seen is not None and data.get('notifications'):
            for item in items:
                if item['fingerprint'] not in seen and item['type'] in data.get('notificationTypes', []):
                    show_notification(item)
        # Keep a bounded history to avoid repeat notifications after a temporary disappearance.
        save_seen(set(list(seen or [])[-1000:]) | keys)
        icon.set_tooltip_text('Codex Status DEV · ' + str(data.get('running', 0)) +
                              ' pågående · ' + str(len(items)) + ' behöver uppmärksamhet')
        update_icon(data.get('running', 0), bool(items))
    except (OSError, ValueError, KeyError):
        icon.set_tooltip_text('Codex Status DEV · tjänsten svarar inte')
        icon.set_from_icon_name('applications-development')
    return True

icon = Gtk.StatusIcon.new_from_icon_name('applications-development')
icon.set_title('Codex Status DEV')
icon.set_visible(True)
icon.connect('activate', lambda *_: launch('open'))

def menu(*_):
    m = Gtk.Menu()
    for label, args in [('Öppna Codex Status DEV', ('open',)), ('Stoppa Codex Status DEV', ('stop',))]:
        item = Gtk.MenuItem.new_with_label(label)
        item.connect('activate', lambda _item, a=args: launch(*a))
        m.append(item)
    m.show_all()
    m.popup(None, None, Gtk.StatusIcon.position_menu, icon, 3, Gtk.get_current_event_time())

icon.connect('popup-menu', menu)
if Notify:
    Notify.init('Codex Status DEV')
def initial_poll():
    poll()
    return False
GLib.idle_add(initial_poll)
GLib.timeout_add_seconds(30, poll)
def report_embedding():
    print('DEV tray embedded:', icon.is_embedded(), flush=True)
    return False
GLib.timeout_add_seconds(3, report_embedding)
Gtk.main()
