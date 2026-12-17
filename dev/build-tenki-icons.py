#!/usr/bin/env python3
"""Regenerate the PWA icons. Requires Pillow only for development."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1] / 'web' / 'codex-center'
points = [(48, 53), (144, 53), (144, 76), (109, 76), (109, 143), (83, 143), (83, 76), (48, 76)]
for size in (180, 192, 512):
    scale = size * 4 / 192
    image = Image.new('RGB', (size * 4, size * 4), '#397b6b')
    ImageDraw.Draw(image).polygon([(round(x * scale), round(y * scale)) for x, y in points], fill='white')
    image.resize((size, size), Image.Resampling.LANCZOS).save(root / f'mobile-icon-{size}.png', optimize=True)
