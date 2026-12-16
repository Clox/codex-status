#!/usr/bin/env python3
"""Native confirmation for one manual account switch."""
import sys
import gi
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk  # noqa: E402

account, instance = sys.argv[1:3]
dialog = Gtk.MessageDialog(message_type=Gtk.MessageType.WARNING, buttons=Gtk.ButtonsType.NONE,
                           text='Byt konto i Codex Desktop?')
dialog.format_secondary_text(
    f'Instans: {instance}\nKonto: {account}\n\n'
    'Detta ändrar den riktiga profilen. Desktop kan behöva startas om och pågående arbete kan påverkas.')
dialog.add_button('Avbryt', Gtk.ResponseType.CANCEL)
dialog.add_button('Byt konto', Gtk.ResponseType.OK)
dialog.set_default_response(Gtk.ResponseType.CANCEL)
response = dialog.run()
dialog.destroy()
sys.exit(0 if response == Gtk.ResponseType.OK else 1)
