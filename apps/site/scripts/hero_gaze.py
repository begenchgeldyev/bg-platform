"""Rebuild the home page gaze sprite: python3 apps/site/scripts/hero_gaze.py"""

from pathlib import Path

from PIL import Image

PUBLIC = Path(__file__).resolve().parents[1] / "public"
# Clockwise from east in screen coordinates, between the original open and closed frames.
DIRECTIONS = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]


def generate():
    source = Image.open(PUBLIC / "hero-portrait.png")
    forward = source.crop((0, 0, 64, 64))
    sprite = Image.new("P", (64, 640))
    sprite.putpalette(source.getpalette())
    sprite.paste(forward, (0, 0))
    sprite.paste(source.crop((0, 64, 64, 128)), (0, 576))

    # The two irises rest at opposite edges of their openings. To look sideways,
    # both must go one pixel past those resting positions, clipped by the lids.
    iris = forward.crop((23, 37, 27, 42))
    # A sideways iris is only three pixels wide. Retain one pixel of catchlight.
    side = iris.crop((0, 0, 3, 5))
    side.putpixel((0, 0), iris.getpixel((3, 0)))
    opening = forward.crop((21, 37, 22, 42)).resize((6, 5), Image.Resampling.NEAREST)
    for row, (dx, dy) in enumerate(DIRECTIONS, 1):
        frame = forward.copy()
        for left, origin in [(21, 2), (37, 0)]:
            eye = opening.copy()
            pupil = side if dx else iris
            x = (3 if dx > 0 else 0) if dx else origin
            if x == 0:
                pupil = pupil.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            eye.paste(pupil, (x, 2 * dy))
            frame.paste(eye, (left, 37))
        sprite.paste(frame, (0, row * 64))
    sprite.save(PUBLIC / "hero-gaze.png", transparency=source.info["transparency"], optimize=True)


if __name__ == "__main__":
    generate()
