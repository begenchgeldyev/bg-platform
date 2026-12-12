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

    # Reuse the left iris, including its catchlight and the brown lower edge.
    iris = forward.crop((23, 37, 27, 42))
    opening = forward.crop((21, 37, 22, 42)).resize((6, 5), Image.Resampling.NEAREST)
    for row, (dx, dy) in enumerate(DIRECTIONS, 1):
        frame = forward.copy()
        eye = opening.copy()
        # The top lid masks part of the upward gaze, so expose two rows below it.
        eye.paste(iris, (1 + dx, -2 if dy < 0 else dy))
        for left in (21, 37):
            frame.paste(eye, (left, 37))
        sprite.paste(frame, (0, row * 64))
    sprite.save(PUBLIC / "hero-gaze.png", transparency=source.info["transparency"], optimize=True)


if __name__ == "__main__":
    generate()
