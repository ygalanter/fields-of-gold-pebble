#!/usr/bin/env python3
"""Draw the 25x25 on-watch menu icon at its native pixel size."""

from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "resources" / "images" / "menu_icon~color.png"

# Compact 4x5 glyphs, intentionally drawn as pixel art rather than downscaling
# a watch screenshot. Each logical pixel is a crisp 2x2 Pebble pixel block.
GLYPHS = {
    "0": ("1111", "1001", "1001", "1001", "1111"),
    "1": ("0110", "1110", "0110", "0110", "1111"),
    "9": ("1111", "1001", "1111", "0001", "1111"),
}


def draw_glyph(draw: ImageDraw.ImageDraw, digit: str, x: int, y: int, color: tuple[int, int, int]) -> None:
    for row, pattern in enumerate(GLYPHS[digit]):
        for column, enabled in enumerate(pattern):
            if enabled == "1":
                left = x + column * 2
                top = y + row * 2
                draw.rectangle((left, top, left + 1, top + 1), fill=color)


def main() -> None:
    black = (0, 0, 0)
    burgundy = (85, 0, 0)
    muted_gold = (170, 85, 0)
    coral = (255, 85, 85)
    gold = (255, 170, 85)

    image = Image.new("RGB", (25, 25), black)
    draw = ImageDraw.Draw(image)

    # A deliberately simple Sea Sunset motif survives the launcher's tiny
    # rendering better than a scaled photo: red sky, low sun, horizon, and a
    # narrow reflection in the gap between the digit columns.
    draw.rectangle((0, 0, 24, 11), fill=burgundy)
    draw.ellipse((9, 7, 15, 13), fill=muted_gold)
    draw.line((0, 12, 24, 12), fill=muted_gold, width=1)
    draw.rectangle((11, 13, 13, 16), fill=muted_gold)
    draw.line((10, 19, 14, 19), fill=burgundy, width=1)
    draw.line((9, 22, 15, 22), fill=burgundy, width=1)

    draw_glyph(draw, "1", 2, 1, coral)
    draw_glyph(draw, "0", 15, 1, gold)
    draw_glyph(draw, "0", 2, 14, gold)
    draw_glyph(draw, "9", 15, 14, coral)

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    image.save(OUTPUT, optimize=True)


if __name__ == "__main__":
    main()
