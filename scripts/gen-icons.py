#!/usr/bin/env python3
"""Генератор иконок мобильного приложения из десктопной иконки assets/icon.png.

Android: ic_launcher.png / ic_launcher_round.png / ic_launcher_foreground.png
         во все mipmap-* плотности + iOS AppIcon (1024).
"""
import os
import sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "icon.png")
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
IOS_ICON = os.path.join(
    ROOT, "ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset",
    "AppIcon-512@2x.png",
)

# плотность -> размер ic_launcher.png
LAUNCHER = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}
# mipmap-* -> размер холста adaptive-иконки (108dp)
FOREGROUND = {
    "mipmap-mdpi": 108,
    "mipmap-hdpi": 162,
    "mipmap-xhdpi": 216,
    "mipmap-xxhdpi": 324,
    "mipmap-xxxhdpi": 432,
}


def circle(img: Image.Image) -> Image.Image:
    """Круглая маска: прозрачные углы."""
    n = img.width
    mask = Image.new("L", (n, n), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, n - 1, n - 1), fill=255)
    out = img.convert("RGBA").copy()
    out.putalpha(mask)
    return out


def foreground(canvas_size: int) -> Image.Image:
    """Холст adaptive-иконки: иконка по центру с запасом (safe zone ~66%)."""
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    inner = int(canvas_size * 2 / 3)
    icon = src.resize((inner, inner), Image.LANCZOS)
    off = (canvas_size - inner) // 2
    canvas.paste(icon, (off, off), icon)
    return canvas


src = Image.open(SRC).convert("RGBA")
if src.width != src.height:
    side = min(src.size)
    src = src.crop(
        ((src.width - side) // 2, (src.height - side) // 2,
         (src.width + side) // 2, (src.height + side) // 2)
    )

written = []
for folder, size in LAUNCHER.items():
    d = os.path.join(RES, folder)
    if not os.path.isdir(d):
        continue
    plain = src.resize((size, size), Image.LANCZOS)
    for name in ("ic_launcher.png", "ic_launcher_round.png"):
        p = os.path.join(d, name)
        (circle(plain) if "round" in name else plain).save(p)
        written.append(p)

for folder, size in FOREGROUND.items():
    d = os.path.join(RES, folder)
    if not os.path.isdir(d):
        continue
    p = os.path.join(d, "ic_launcher_foreground.png")
    foreground(size).save(p)
    written.append(p)

if os.path.isdir(os.path.dirname(IOS_ICON)):
    src.resize((1024, 1024), Image.LANCZOS).save(IOS_ICON)
    written.append(IOS_ICON)

print(f"иконок обновлено: {len(written)}")
sys.exit(0 if written else 1)
