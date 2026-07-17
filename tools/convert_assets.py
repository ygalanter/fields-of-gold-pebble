#!/usr/bin/env python3
"""Generate platform-specific Pebble photos and binary digit masks.

Photos are cover-cropped, resized, and Floyd-Steinberg dithered to an
image-specific selection of at most 16 Pebble RGB222 colors. Digit sprites are
converted from luminance masks to strict white/transparent silhouettes.

The source directory must contain ``images/<preset>.jpg`` and
``digits/<0-9>.png``.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
PHOTOS = ("aquarium", "leopard", "paradise", "pasture", "seasunset", "sunbeams")
PLATFORMS = {
    "basalt": {"screen": (144, 168), "digit": (60, 69)},
    "chalk": {"screen": (180, 180), "digit": (59, 69)},
    "emery": {"screen": (200, 228), "digit": (84, 97)},
    "gabbro": {"screen": (260, 260), "digit": (85, 99)},
}
RGB222_LEVELS = (0, 85, 170, 255)
RGB222_COLORS = tuple(
    (red, green, blue)
    for red in RGB222_LEVELS
    for green in RGB222_LEVELS
    for blue in RGB222_LEVELS
)
PHOTO_COLOR_LIMIT = 16


def palette_image(colors: tuple[tuple[int, int, int], ...]) -> Image.Image:
    if not colors or len(colors) > 256:
        raise ValueError("A palette must contain between 1 and 256 colors")

    padded_colors = colors + (colors[-1],) * (256 - len(colors))
    flat = [channel for color in padded_colors for channel in color]
    palette = Image.new("P", (1, 1))
    palette.putpalette(flat)
    return palette


def select_photo_colors(
    image: Image.Image,
    full_palette: Image.Image,
) -> tuple[tuple[int, int, int], ...]:
    """Select the most-used RGB222 colors before applying final dithering."""
    nearest = image.quantize(palette=full_palette, dither=Image.Dither.NONE)
    palette = nearest.getpalette()
    counts = nearest.getcolors(maxcolors=256) or []
    counts.sort(key=lambda item: (-item[0], item[1]))

    selected: list[tuple[int, int, int]] = []
    for _, index in counts:
        offset = index * 3
        color = tuple(palette[offset : offset + 3])
        if color not in selected:
            selected.append(color)
        if len(selected) == PHOTO_COLOR_LIMIT:
            break
    return tuple(selected)


def compact_palette(
    image: Image.Image,
) -> tuple[Image.Image, tuple[tuple[int, int, int], ...]]:
    """Remap a paletted image to contiguous indices suitable for a 4-bit PNG."""
    source_palette = image.getpalette()
    source_pixels = list(image.getdata())
    colors: list[tuple[int, int, int]] = []
    color_indices: dict[tuple[int, int, int], int] = {}
    output_pixels: list[int] = []

    for source_index in source_pixels:
        offset = source_index * 3
        color = tuple(source_palette[offset : offset + 3])
        if color not in color_indices:
            color_indices[color] = len(colors)
            colors.append(color)
        output_pixels.append(color_indices[color])

    output = Image.new("P", image.size)
    output.putdata(output_pixels)
    output.putpalette(palette_image(tuple(colors)).getpalette())
    return output, tuple(colors)


def cover_crop(image: Image.Image, target_size: tuple[int, int]) -> Image.Image:
    source_w, source_h = image.size
    target_w, target_h = target_size
    if source_w * target_h > source_h * target_w:
        crop_w = source_h * target_w // target_h
        left = (source_w - crop_w) // 2
        box = (left, 0, left + crop_w, source_h)
    else:
        crop_h = source_w * target_h // target_w
        top = (source_h - crop_h) // 2
        box = (0, top, source_w, top + crop_h)
    return image.crop(box)


def convert_photo(
    source: Path,
    destination: Path,
    size: tuple[int, int],
    full_palette: Image.Image,
) -> None:
    image = Image.open(source).convert("RGB")
    image = cover_crop(image, size).resize(size, Image.Resampling.LANCZOS)
    selected_colors = select_photo_colors(image, full_palette)
    image = image.quantize(
        palette=palette_image(selected_colors),
        dither=Image.Dither.FLOYDSTEINBERG,
    )
    image, used_colors = compact_palette(image)

    if len(used_colors) > PHOTO_COLOR_LIMIT:
        raise RuntimeError(f"{source} uses {len(used_colors)} colors")
    if any(channel not in RGB222_LEVELS for color in used_colors for channel in color):
        raise RuntimeError(f"{source} contains a color outside Pebble RGB222")

    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination, optimize=True, bits=4)


def source_digit_mask(source: Path) -> Image.Image:
    rgba = Image.open(source).convert("RGBA")
    pixels = rgba.load()
    mask = Image.new("L", rgba.size)
    out = mask.load()
    for y in range(rgba.height):
        for x in range(rgba.width):
            r, g, b, a = pixels[x, y]
            luminance = (299 * r + 587 * g + 114 * b) // 1000
            out[x, y] = luminance * a // 255
    return mask


def convert_digit(source: Path, destination: Path, size: tuple[int, int]) -> None:
    mask = source_digit_mask(source).resize(size, Image.Resampling.LANCZOS)
    alpha = mask.point(lambda value: 255 if value >= 96 else 0)
    transparent = Image.new("RGBA", size, (0, 0, 0, 0))
    white = Image.new("RGBA", size, (255, 255, 255, 255))
    digit = Image.composite(white, transparent, alpha)
    destination.parent.mkdir(parents=True, exist_ok=True)
    digit.save(destination, optimize=True)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--source",
        type=Path,
        required=True,
        help="Directory containing images/<preset>.jpg and digits/<0-9>.png",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    source = args.source.resolve()
    if not source.is_dir():
        raise SystemExit(f"Source asset directory does not exist: {source}")
    full_palette = palette_image(RGB222_COLORS)

    for platform, spec in PLATFORMS.items():
        screen_size = spec["screen"]
        digit_size = spec["digit"]
        for name in PHOTOS:
            destination = ROOT / "resources" / "images" / platform / f"{name}.png"
            convert_photo(
                source / "images" / f"{name}.jpg",
                destination,
                screen_size,
                full_palette,
            )
            print(f"photo {platform:7s} {name:10s} {screen_size[0]}x{screen_size[1]}")

        for digit in range(10):
            destination = ROOT / "resources" / "digits" / platform / f"{digit}.png"
            convert_digit(source / "digits" / f"{digit}.png", destination, digit_size)
        print(f"digits {platform:7s} 0-9        {digit_size[0]}x{digit_size[1]}")


if __name__ == "__main__":
    main()
