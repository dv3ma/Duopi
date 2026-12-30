#!/usr/bin/env python3
"""assets/icon.icns (macOS) из иконки со шапкой Деда Мороза.

Pillow умеет писать ICNS: собираем стандартный набор размеров
16/32/64/128/256/512/1024, чтобы macOS не масштабировал точечно.

Запуск: python scripts/make-icns.py
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "icon.png")
OUT = os.path.join(ROOT, "assets", "icon.icns")

SIZES = [(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)]

im = Image.open(SRC).convert("RGBA")
if im.size != (1024, 1024):
    im = im.resize((1024, 1024), Image.LANCZOS)

im.save(OUT, format="ICNS", sizes=SIZES)

back = Image.open(OUT)
got = sorted(back.info.get("sizes") or [])
print("-> assets/icon.icns", os.path.getsize(OUT), "bytes; sizes:", got or "n/a")
