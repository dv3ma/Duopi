#!/usr/bin/env python3
"""Новогодний фон для DMG-установщика macOS → assets/dmg-background.png.

Размер делается в2 раза больше окна установщика (680x420 → 1360x840),
чтобы на Retina картинка была чёткой. Левая и правая трети по центру
остаются свободными: туда electron-builder сам поставит иконку приложения
и ссылку на Applications.

Запуск: python scripts/make-dmg-bg.py
"""
import math
import os
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
OUT = os.path.join(ASSETS, "dmg-background.png")

W, H = 1360, 840          #2x от окна680x420
NAVY_TOP = (13, 18, 38)
NAVY_BOT = (5, 6, 13)
SNOW = (255, 255, 255)
ICE = (154, 205, 255)


def font(size, bold=True):
    names = ("segoeuib.ttf", "segoeui.ttf") if bold else ("segoeui.ttf",)
    for n in names:
        try:
            return ImageFont.truetype(os.path.join(r"C:\Windows\Fonts", n), size)
        except OSError:
            pass
    return ImageFont.load_default()


def flake(d, x, y, r, color, width=2):
    for k in range(3):
        a = math.pi * k / 3
        dx, dy = math.cos(a) * r, math.sin(a) * r
        d.line((x - dx, y - dy, x + dx, y + dy), fill=color, width=width)


def main():
    random.seed(20261231)
    img = Image.new("RGB", (W, H), NAVY_BOT)
    d = ImageDraw.Draw(img)

    # вертикальный градиент: сверху чуть светлее (зимнее небо)
    for y in range(H):
        t = y / H
        c = tuple(int(NAVY_TOP[i] + (NAVY_BOT[i] - NAVY_TOP[i]) * t) for i in range(3))
        d.line((0, y, W, y), fill=c)

    # мягкие «сияния» — полярное сияние в углу
    glow = Image.new("RGB", (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-300, -420, 700, 160), fill=(16, 60, 70))
    gd.ellipse((W - 620, -380, W + 260, 200), fill=(28, 34, 86))
    glow = glow.filter(ImageFilter.GaussianBlur(90))
    base = Image.new("RGB", (W, H), NAVY_BOT)
    bd = ImageDraw.Draw(base)
    for y in range(H):
        t = y / H
        c = tuple(int(NAVY_TOP[i] + (NAVY_BOT[i] - NAVY_TOP[i]) * t) for i in range(3))
        bd.line((0, y, W, y), fill=c)
    img = Image.blend(base, glow, 0.55)
    d = ImageDraw.Draw(img)

    # гирлянда сверху: дуга с огоньками
    garland = [(int(W * i / 12), int(46 + 34 * math.sin(math.pi * i / 12))) for i in range(13)]
    for i in range(len(garland) - 1):
        d.line([garland[i], garland[i + 1]], fill=(40, 54, 84), width=3)
    lights = [(232, 84, 84), (255, 196, 84), (86, 200, 140), (110, 168, 255), (240, 120, 200)]
    for i, p in enumerate(garland):
        if i % 2 == 0:
            r = 9
            d.ellipse((p[0] - r, p[1] - r + 6, p[0] + r, p[1] + r + 6), fill=lights[i % len(lights)])

    # заголовок
    f1 = font(64)
    title = "duopi"
    tw = d.textlength(title, font=f1)
    d.text(((W - tw) / 2, 96), title, font=f1, fill=SNOW)

    f2 = font(30)
    sub = "С Новым годом! · Happy New Year"
    sw = d.textlength(sub, font=f2)
    d.text(((W - sw) / 2, 176), sub, font=f2, fill=ICE)

    # ёлки по углам (ниже центра, чтобы не мешать иконкам)
    def tree(cx, base_y, h, w, col1, col2):
        d.polygon([(cx, base_y - h), (cx - w, base_y), (cx + w, base_y)], fill=col1)
        d.polygon([(cx, base_y - h * 0.62), (cx - w * 0.78, base_y - h * 0.18),
                   (cx + w * 0.78, base_y - h * 0.18)], fill=col2)
        d.rectangle((cx - 9, base_y, cx + 9, base_y + 26), fill=(120, 78, 46))
        d.ellipse((cx - 12, base_y - h - 14, cx + 12, base_y - h + 10), fill=(255, 214, 92))

    tree(96, H - 70, 210, 74, (34, 104, 66), (44, 130, 82))
    tree(W - 96, H - 70, 170, 58, (30, 92, 60), (40, 118, 74))

    # снежинки: мелкие и крупные, поверх всего
    for _ in range(150):
        x, y = random.randrange(W), random.randrange(H)
        r = random.choice([2, 2, 3, 3, 4, 6])
        a = random.randint(90, 220)
        flake(d, x, y, r, (a, a, min(255, a + 30)), 2 if r >= 4 else 1)

    # подсказка снизу (иконки приложения и Applications ставит установщик)
    f3 = font(24, bold=False)
    hint = "Перетащите duopi в Applications"
    hw = d.textlength(hint, font=f3)
    d.text(((W - hw) / 2, H - 58), hint, font=f3, fill=(174, 190, 220))

    # стрелка между иконками (центр окна)
    ax, ay = W // 2, 400
    d.line((ax - 70, ay, ax + 60, ay), fill=(150, 170, 210), width=5)
    d.polygon([(ax + 78, ay), (ax + 48, ay - 20), (ax + 48, ay + 20)], fill=(150, 170, 210))

    img.save(OUT)
    print("-> assets/dmg-background.png", img.size)


if __name__ == "__main__":
    main()
