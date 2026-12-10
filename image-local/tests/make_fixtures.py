#!/usr/bin/env python3
"""Builds the fixture images the Image Local tests use.

Every fixture carries something that must NOT survive a conversion:
EXIF with GPS, a camera model, a datetime, PNG text chunks, an ICC-ish
comment, or transparency that must survive.

    python3 tests/make_fixtures.py
"""
from pathlib import Path

from PIL import Image, ImageDraw
from PIL.PngImagePlugin import PngInfo

HERE = Path(__file__).resolve().parent
OUT = HERE / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)


def gradient(width, height, left, right, diagonal=False):
    img = Image.new("RGB", (width, height))
    px = img.load()
    for y in range(height):
        for x in range(width):
            t = (x / max(1, width - 1)) if not diagonal else ((x + y) / max(1, width + height - 2))
            px[x, y] = (
                int(left[0] + (right[0] - left[0]) * t),
                int(left[1] + (right[1] - left[1]) * t),
                int(left[2] + (right[2] - left[2]) * t),
            )
    return img


def photo_with_gps():
    img = gradient(1600, 1200, (18, 52, 96), (32, 199, 184), diagonal=True)
    draw = ImageDraw.Draw(img)
    draw.rectangle([80, 80, 720, 200], fill=(11, 30, 58))
    draw.text((110, 120), "TEST PHOTO - 1600x1200", fill=(232, 240, 248))

    exif = Image.Exif()
    exif[0x010F] = "TestPhone"           # Make
    exif[0x0110] = "TestPhone 12 Pro"    # Model
    exif[0x0132] = "2026:12:10 12:34:56" # DateTime
    exif[0x0112] = 1                     # Orientation
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (37.0, 29.0, 12.0)          # 37°29'12" N
    gps[3] = "E"
    gps[4] = (126.0, 43.0, 37.0)         # 126°43'37" E
    path = OUT / "photo-gps.jpg"
    img.save(path, "JPEG", quality=92, exif=exif)
    check = Image.open(path).getexif()
    assert check.get(0x010F) == "TestPhone", "fixture lost its EXIF"
    assert check.get_ifd(0x8825), "fixture lost its GPS block"
    return path


def logo_with_alpha():
    img = Image.new("RGBA", (800, 600), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([100, 100, 700, 500], fill=(32, 199, 184, 255))
    draw.rectangle([300, 250, 500, 350], fill=(11, 30, 58, 255))
    info = PngInfo()
    info.add_text("Comment", "PRIVATE-NOTE-SHOULD-NOT-SURVIVE")
    info.add_text("Software", "TestFixture 1.0")
    path = OUT / "logo-alpha.png"
    img.save(path, "PNG", pnginfo=info)
    raw = path.read_bytes()
    assert b"PRIVATE-NOTE-SHOULD-NOT-SURVIVE" in raw, "PNG text chunk missing"
    return path


def wide_photo():
    img = gradient(4000, 1000, (4, 14, 28), (255, 140, 60))
    draw = ImageDraw.Draw(img)
    for x in range(0, 4000, 200):
        draw.line([(x, 0), (x, 1000)], fill=(255, 255, 255, 40), width=2)
    path = OUT / "wide-banner.jpg"
    img.save(path, "JPEG", quality=90)
    return path


def tiny_icon():
    img = Image.new("RGB", (120, 80), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle([10, 10, 110, 70], outline=(18, 52, 96), width=4)
    path = OUT / "tiny-icon.png"
    img.save(path, "PNG")
    return path


def korean_name():
    img = Image.new("RGB", (640, 480), (240, 240, 240))
    draw = ImageDraw.Draw(img)
    draw.text((40, 40), "Korean filename fixture", fill=(20, 20, 20))
    path = OUT / "사진 테스트.jpg"
    img.save(path, "JPEG", quality=88)
    return path


if __name__ == "__main__":
    made = [photo_with_gps(), logo_with_alpha(), wide_photo(), tiny_icon(), korean_name()]
    for path in made:
        print(f"{path.name}: {path.stat().st_size:,} bytes")
