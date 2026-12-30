#!/usr/bin/env python3
"""Зимние ассеты duopi (Windows-копия).

1) иконка приложения со шапкой Деда Мороза:
      assets/icon.png   — обновлённая иконка 1024 (её же использует win.icon)
      assets/icon.ico   — многослойная .ico для Windows/NSIS
      assets/tg-icon.png— PNG для ТГ-канала и бота
   Шапка рисуется поверх текущей иконки; углы снова обрезаются
   маской исходного файла, чтобы закругления не «залезли» белым.
2) картинки установщика NSIS в стиле Нового года:
      assets/nsis-header.png            150x57
      assets/nsis-sidebar.png           164x314
      assets/nsis-uninstaller-sidebar.png 164x314

Запуск: python scripts/make-winter-assets.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
ICON = os.path.join(ASSETS, "icon.png")
# исходник БЕЗ шапки: если его нет, берём текущую иконку (первый запуск)
BASE = os.path.join(ASSETS, "icon-base.png")
SRC = BASE if os.path.exists(BASE) else ICON

RED = (226, 58, 62, 255)
RED_DARK = (170, 34, 40, 255)
FUR = (247, 250, 252, 255)
FUR_SHADE = (219, 228, 236, 255)
NAVY = (11, 16, 32, 255)
NAVY_TOP = (17, 24, 48, 255)
SNOW = (255, 255, 255)


def font(size, bold=False):
    for name in (("segoeuib.ttf", "segoeui.ttf") if bold else ("segoeui.ttf",)):
        try:
            return ImageFont.truetype(os.path.join(r"C:\Windows\Fonts", name), size)
        except OSError:
            pass
    return ImageFont.load_default()


def qbez(p0, p1, p2, n=40):
    """Квадратичная кривая Безье — точки для полигона."""
    pts = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0]
        y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]
        pts.append((x, y))
    return pts


def hat_overlay(size):
    """Шапка Деда Мороза поверх иконки size x size."""
    s = size / 1024.0
    ov = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)

    A = (240 * s, 208 * s)   # левый край основания
    B = (805 * s, 208 * s)   # правый край основания
    T = (835 * s, 92 * s)    # кончик шапки (смотрит вправо)

    body = qbez(A, (300 * s, 52 * s), T) + qbez(T, (875 * s, 158 * s), B)
    d.polygon(body, fill=RED)
    # тень снизу шапки — объём
    shadow = qbez((262 * s, 196 * s), (520 * s, 176 * s), (795 * s, 196 * s))
    d.polygon(shadow + [(795 * s, 210 * s), (262 * s, 210 * s)], fill=RED_DARK)

    # махровая оторочка — скруглённая полоса вдоль основания
    band = (192 * s, 176 * s, 838 * s, 272 * s)
    d.rounded_rectangle(band, radius=int(48 * s), fill=FUR)
    # лёгкая тень под оторочкой
    d.rounded_rectangle(
        (192 * s, 250 * s, 838 * s, 274 * s), radius=int(20 * s), fill=FUR_SHADE
    )

    # помпон на кончике
    cx, cy, r = 852 * s, 86 * s, 54 * s
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=FUR)
    d.ellipse((cx - r * 0.55, cy - r * 0.6, cx + r * 0.1, cy - r * 0.05),
              fill=(255, 255, 255, 255))
    return ov


def make_icon():
    src = Image.open(SRC).convert("RGBA")
    if src.size != (1024, 1024):
        src = src.resize((1024, 1024), Image.LANCZOS)

    out = Image.alpha_composite(src, hat_overlay(1024))
    # углы снова прозрачные — маска исходной иконки
    out.putalpha(src.getchannel("A"))

    out.save(ICON)
    print("→ assets/icon.png (шапка Деда Мороза)")

    # PNG для ТГ-канала/бота
    out.save(os.path.join(ASSETS, "tg-icon.png"))
    print("→ assets/tg-icon.png")

    # многослойная .ico (её же ставит NSIS в папку установки)
    ico_path = os.path.join(ASSETS, "icon.ico")
    out.save(ico_path, format="ICO",
             sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64),
                    (128, 128), (256, 256)])
    print("→ assets/icon.ico")


def snow(d, x, y, r, color=SNOW, width=2):
    """Снежинка: шесть лучей."""
    import math
    for k in range(3):
        a = math.pi * k / 3
        dx, dy = math.cos(a) * r, math.sin(a) * r
        d.line((x - dx, y - dy, x + dx, y + dy), fill=color, width=width)


def save_both(img, name):
    """PNG (для правок) + BMP — NSIS принимает только BMP."""
    img = img.convert("RGBA")
    img.save(os.path.join(ASSETS, name + ".png"))
    rgb = Image.new("RGB", img.size, img.getpixel((0, 0))[:3])
    rgb.paste(img, (0, 0), img)
    rgb.save(os.path.join(ASSETS, name + ".bmp"), "BMP")
    print("→ assets/%s.png + .bmp" % name)


def make_nsis_images():
    icon = Image.open(ICON).convert("RGBA")

    # ── боковая панель установщика 164x314 ──
    w, h = 164, 314
    side = Image.new("RGBA", (w, h), NAVY)
    d = ImageDraw.Draw(side)
    # лёгкая светлая шапка сверху (не градиент-декор, а просто тон)
    d.rectangle((0, 0, w, 70), fill=NAVY_TOP)

    # снежинки фоном
    flakes = [(14, 34, 4), (146, 52, 5), (30, 96, 3), (134, 120, 4),
              (18, 168, 5), (148, 196, 3), (36, 240, 4), (126, 268, 5),
              (82, 292, 3), (150, 300, 4)]
    for (x, y, r) in flakes:
        snow(d, x, y, r, (255, 255, 255, 150), 1)

    # иконка приложения (со шапкой)
    isz = 92
    ic = icon.resize((isz, isz), Image.LANCZOS)
    side.alpha_composite(ic, ((w - isz) // 2, 26))

    # название
    f = font(26, bold=True)
    tw = d.textlength("duopi", font=f)
    d.text(((w - tw) / 2, 130), "duopi", font=f, fill=(255, 255, 255, 255))

    f2 = font(13)
    line = "С Новым годом!"
    tw2 = d.textlength(line, font=f2)
    d.text(((w - tw2) / 2, 166), line, font=f2, fill=(174, 208, 255, 255))

    # маленькая ёлка-треугольник с «шариком» у подписи
    tree_c = w // 2
    d.polygon([(tree_c, 236), (tree_c - 22, 284), (tree_c + 22, 284)],
              fill=(38, 122, 74, 255))
    d.polygon([(tree_c, 254), (tree_c - 16, 296), (tree_c + 16, 296)],
              fill=(46, 143, 87, 255))
    d.rectangle((tree_c - 5, 296, tree_c + 5, 306), fill=(120, 78, 46, 255))
    d.ellipse((tree_c - 5, 224, tree_c + 5, 234), fill=(255, 214, 92, 255))

    save_both(side, "nsis-sidebar")
    save_both(side, "nsis-uninstaller-sidebar")

    # ── шапка установщика 150x57 ──
    hw, hh = 150, 57
    head = Image.new("RGBA", (hw, hh), NAVY)
    hd = ImageDraw.Draw(head)
    for (x, y, r) in [(12, 14, 4), (138, 12, 3), (60, 46, 3), (110, 40, 4),
                      (30, 44, 2)]:
        snow(hd, x, y, r, (255, 255, 255, 170), 1)
    hisz = 40
    hic = icon.resize((hisz, hisz), Image.LANCZOS)
    head.alpha_composite(hic, (6, (hh - hisz) // 2))
    hf = font(20, bold=True)
    hd.text((54, (hh - 26) / 2), "duopi", font=hf, fill=(255, 255, 255, 255))
    save_both(head, "nsis-header")


if __name__ == "__main__":
    make_icon()
    make_nsis_images()
    print("готово ✓")
