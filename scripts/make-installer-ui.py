#!/usr/bin/env python3
"""Новогодний баннер для кастомных страниц установщика → assets/installer-banner.bmp.

Кастомный установщик duopi (build/installer.nsi) использует nsDialogs-страницы,
у которых нет штатного header'а MUI — вместо него баннер сверху.
NSIS принимает только BMP, поэтому рядом кладём и PNG (для правок).

Запуск: python scripts/make-installer-ui.py
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
OUT_PNG = os.path.join(ASSETS, "installer-banner.png")
OUT_BMP = os.path.join(ASSETS, "installer-banner.bmp")
ICON = os.path.join(ASSETS, "icon.png")

W, H = 480, 92
NAVY_TOP = (16, 24, 52)
NAVY_BOT = (7, 9, 20)
ICE = (154, 205, 255)


def font(size, bold=True):
    name = "segoeuib.ttf" if bold else "segoeui.ttf"
    try:
        return ImageFont.truetype(os.path.join(r"C:\Windows\Fonts", name), size)
    except OSError:
        return ImageFont.load_default()


def main():
    random.seed(1231)
    img = Image.new("RGB", (W, H), NAVY_BOT)
    d = ImageDraw.Draw(img)

    # вертикальный градиент «зимнего неба»
    for y in range(H):
        t = y / H
        c = tuple(int(NAVY_TOP[i] + (NAVY_BOT[i] - NAVY_TOP[i]) * t) for i in range(3))
        d.line((0, y, W, y), fill=c)

    # тонкая ледяная кромка снизу
    d.line((0, H - 2, W, H - 2), fill=(90, 140, 210))
    d.line((0, H - 1, W, H - 1), fill=(50, 80, 140))

    # иконка со шапкой Деда Мороза
    if os.path.exists(ICON):
        ic = Image.open(ICON).convert("RGBA").resize((64, 64), Image.LANCZOS)
        img.paste(ic, (14, (H - 64) // 2), ic)

    # заголовки
    d.text((92, 14), "duopi", font=font(30), fill=(255, 255, 255))
    d.text((92, 52), "Установка · С Новым годом!", font=font(16, bold=False), fill=ICE)

    # снежинки по фону (не задевая текст и иконку)
    for _ in range(46):
        x, y = random.randrange(W), random.randrange(H)
        if 14 <= x <= 84 and 10 <= y <= H - 10:
            continue
        if 88 <= x <= 400 and 10 <= y <= 76:
            continue
        r = random.choice([1, 2, 2, 3])
        a = random.randint(120, 230)
        col = (a, a, min(255, a + 25))
        if r <= 2:
            d.ellipse((x - r, y - r, x + r, y + r), fill=col)
        else:
            for k in range(3):
                ang = math.pi * k / 3
                dx, dy = math.cos(ang) * r, math.sin(ang) * r
                d.line((x - dx, y - dy, x + dx, y + dy), fill=col, width=1)

    img.save(OUT_PNG)
    rgb = img.convert("RGB")
    rgb.save(OUT_BMP, "BMP")
    print("-> assets/installer-banner.png + .bmp", img.size)


if __name__ == "__main__":
    main()
