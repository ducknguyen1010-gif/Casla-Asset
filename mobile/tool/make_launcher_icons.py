"""Draws the Android launcher PNGs of CASLA Kiểm kê from the logo's geometry.

    python tool/make_launcher_icons.py        (from mobile/, needs Pillow)

The logo is assets/brand/casla-kiemke-icon.svg: a white open "A" inside four gold scanner
corners, with CASLA's four-pointed star above it. Devices on Android 8+ use the adaptive icon
(res/mipmap-anydpi-v26/ic_launcher.xml, a vector); these PNGs are for Android 7 and for
launchers that ask for a bitmap. Keep the coordinates below equal to the SVG's.
"""

from pathlib import Path

from PIL import Image, ImageDraw

NAVY = (0x04, 0x16, 0x5C, 255)
GOLD = (0xC3, 0x9C, 0x56, 255)
STAR_GOLD = (0xD8, 0xBD, 0x95, 255)
WHITE = (255, 255, 255, 255)

# Coordinates on the SVG's 512 x 512 canvas.
CORNERS = [
    [(134, 144), (190, 144), (190, 162), (152, 162), (152, 198), (134, 198)],
    [(378, 144), (378, 198), (360, 198), (360, 162), (322, 162), (322, 144)],
    [(378, 368), (322, 368), (322, 350), (360, 350), (360, 314), (378, 314)],
    [(134, 368), (134, 314), (152, 314), (152, 350), (190, 350), (190, 368)],
]
STAR = [(256, 116), (263, 137), (284, 144), (263, 151), (256, 172), (249, 151), (228, 144), (249, 137)]
PEAK = [(256, 186), (342, 335), (305, 335), (256, 250), (207, 335), (170, 335)]

SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
# A bitmap icon has no mask around it, so the artwork can sit larger than in the adaptive icon.
ART_SCALE = 1.3
CORNER_RADIUS = 0.22
# Below this size the star is a smudge between the two upper corners: leave it out.
STAR_MIN_SIZE = 72
SUPERSAMPLE = 8


def draw(size: int) -> Image.Image:
    big = size * SUPERSAMPLE
    unit = big / 512

    def place(points):
        return [((256 + (x - 256) * ART_SCALE) * unit, (256 + (y - 256) * ART_SCALE) * unit) for x, y in points]

    image = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    canvas = ImageDraw.Draw(image)
    canvas.rounded_rectangle((0, 0, big - 1, big - 1), radius=big * CORNER_RADIUS, fill=NAVY)
    for corner in CORNERS:
        canvas.polygon(place(corner), fill=GOLD)
    if size >= STAR_MIN_SIZE:
        canvas.polygon(place(STAR), fill=STAR_GOLD)
    canvas.polygon(place(PEAK), fill=WHITE)
    return image.resize((size, size), Image.LANCZOS)


def main() -> None:
    res = Path(__file__).resolve().parent.parent / "android" / "app" / "src" / "main" / "res"
    for density, size in SIZES.items():
        target = res / f"mipmap-{density}" / "ic_launcher.png"
        draw(size).save(target, optimize=True)
        print(f"{target.relative_to(res)}  {size}x{size}")


if __name__ == "__main__":
    main()
