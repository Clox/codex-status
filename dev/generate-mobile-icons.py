#!/usr/bin/env python3
"""Regenerate the public PWA icons. Requires Pillow only for development."""
from pathlib import Path
from PIL import Image, ImageDraw

target = Path(__file__).resolve().parents[1] / 'web' / 'codex-center'
for size in (180, 192, 512):
    scale = 3
    side = size * scale
    image = Image.new('RGB', (side, side), '#397b6b')
    draw = ImageDraw.Draw(image)
    def box(coords):
        return tuple(round(v * side / 192) for v in coords)
    draw.ellipse(box((38, 38, 154, 154)), fill='white')
    draw.ellipse(box((60, 60, 132, 132)), fill='#397b6b')
    draw.polygon([tuple(round(v * side / 192) for v in p)
                  for p in ((108, 96), (155, 44), (172, 44), (172, 148), (155, 148))], fill='#397b6b')
    image.resize((size, size), Image.Resampling.LANCZOS).save(target / f'mobile-icon-{size}.png', optimize=True)
