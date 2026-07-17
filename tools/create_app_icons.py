#!/usr/bin/env python3
"""Create the two app-store icons from the curated Emery store shot."""

from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "appstore" / "screenshots" / "emery_01_seasunset_1009.png"
OUTPUTS = {
    80: ROOT / "icon_80x80.png",
    144: ROOT / "icon_144x144.png",
}


def main() -> None:
    image = Image.open(SOURCE).convert("RGBA")
    if image.size != (200, 228):
        raise ValueError(f"Expected a 200x228 Emery screenshot, got {image.size}")

    side = min(image.size)
    left = (image.width - side) // 2
    top = (image.height - side) // 2
    image = image.crop((left, top, left + side, top + side))

    for size, output in OUTPUTS.items():
        icon = image.resize((size, size), Image.Resampling.LANCZOS)
        icon.save(output, optimize=True)
        print(f"Created {output.relative_to(ROOT)} ({size}x{size})")


if __name__ == "__main__":
    main()
