"""Render the Hypher Pilot icons from the brand mark.

Run from the repository root after the mark changes:
    python3 prototype/mac/icon/make.py
Needs Pillow. Writes AppIcon.icns and the menu bar template PNGs beside this file.
"""

import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
MARK = HERE.parents[2] / "hypher-web/public/brand/hypher-mark.svg"
SUPERSAMPLE = 8


def outline():
    path = re.search(r' d="([^"]+)"', MARK.read_text()).group(1)
    tokens = re.findall(r"[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?", path)
    points, x, y, i = [], 0.0, 0.0, 0
    while i < len(tokens):
        op = tokens[i]
        i += 1
        take = lambda n: [float(t) for t in tokens[i : i + n]]
        if op in "ML":
            x, y = take(2)
            i += 2
            points.append((x, y))
        elif op == "H":
            (x,) = take(1)
            i += 1
            points.append((x, y))
        elif op == "V":
            (y,) = take(1)
            i += 1
            points.append((x, y))
        elif op == "C":
            x1, y1, x2, y2, x3, y3 = take(6)
            i += 6
            for step in range(1, 17):
                t = step / 16
                u = 1 - t
                points.append((
                    u**3 * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t**3 * x3,
                    u**3 * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t**3 * y3,
                ))
            x, y = x3, y3
        elif op != "Z":
            raise ValueError(f"unsupported path command {op}")
    return points, 446.0, 94.0


def draw(size, paint):
    big = Image.new("RGBA", (size[0] * SUPERSAMPLE, size[1] * SUPERSAMPLE), (0, 0, 0, 0))
    paint(ImageDraw.Draw(big), SUPERSAMPLE)
    return big.resize(size, Image.LANCZOS)


def mark(pen, k, left, top, height, color):
    points, _, full = outline()
    s = height / full
    pen.polygon([((left + px * s) * k, (top + py * s) * k) for px, py in points], fill=color)


def app_icon():
    side, inset, radius = 1024, 100, 185
    shadow = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (inset, inset + 12, side - inset, side - inset + 12), radius, fill=(0, 0, 0, 90))
    icon = shadow.filter(ImageFilter.GaussianBlur(18))

    tile = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    gradient = Image.linear_gradient("L").resize((side, side))
    face = Image.merge("RGB", [gradient.point(lambda v: 255 - v * 22 // 255)] * 3)
    shape = draw((side, side), lambda pen, k: pen.rounded_rectangle(
        (inset * k, inset * k, (side - inset) * k, (side - inset) * k), radius * k, fill="white"))
    tile.paste(face, (0, 0), shape.getchannel("A"))
    icon = Image.alpha_composite(icon, tile)

    _, width, height = outline()
    mark_width = 600
    mark_height = mark_width * height / width
    glyph = draw((side, side), lambda pen, k: mark(
        pen, k, (side - mark_width) / 2, (side - mark_height) / 2, mark_height, (28, 28, 28, 255)))
    icon = Image.alpha_composite(icon, glyph)
    icon.save(HERE / "AppIcon.icns", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])


def menu_icons():
    _, width, height = outline()
    tall, pad, dot, gap = 8, 1, 5, 3
    wide = round(width * tall / height)
    for name, extra in (("MenuMark", 0), ("MenuMarkNotice", gap + dot)):
        for scale, suffix in ((1, ""), (2, "@2x")):
            def paint(pen, k, extra=extra, scale=scale):
                mark(pen, k, 0, pad * scale, tall * scale, (0, 0, 0, 255))
                if extra:
                    x = (wide + gap) * scale
                    y = (tall + 2 * pad - dot) / 2 * scale
                    pen.ellipse((x * k, y * k, (x + dot * scale) * k, (y + dot * scale) * k), fill=(0, 0, 0, 255))
            draw(((wide + extra) * scale, (tall + 2 * pad) * scale), paint).save(HERE / f"{name}{suffix}.png")


app_icon()
menu_icons()
