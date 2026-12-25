"""Regenerate the toolbar icons with only the Python standard library."""
from math import hypot
from pathlib import Path
from struct import pack
from zlib import compress, crc32

PAPER = (28, 27, 25, 255)       # #1c1b19
PANEL = (38, 36, 31, 255)       # #26241f
LINE = (58, 54, 47, 255)        # #3a362f
CLAY = (224, 138, 85, 255)      # #e08a55  in front
MOSS = (143, 191, 122, 255)     # #8fbf7a  sleeping
INK = (244, 239, 230, 255)      # #f4efe6
MUTED = (176, 168, 156, 255)    # #b0a89c


def rounded_square(x, y, half, radius):
    u, v = abs(x - 16), abs(y - 16)
    return (max(0, u - half + radius)**2 +
            max(0, v - half + radius)**2 <= radius**2)


def rounded_rect(x, y, x0, y0, x1, y1, radius):
    if x0 + radius <= x <= x1 - radius and y0 <= y <= y1:
        return True
    if y0 + radius <= y <= y1 - radius and x0 <= x <= x1:
        return True
    for cx, cy in ((x0 + radius, y0 + radius), (x1 - radius, y0 + radius),
                   (x0 + radius, y1 - radius), (x1 - radius, y1 - radius)):
        if hypot(x - cx, y - cy) <= radius:
            return True
    return False


def tab_shape(x, y, x0, y0, x1, y1):
    # Browser tab: rounded body plus a short top ear.
    body = rounded_rect(x, y, x0, y0 + 2.4, x1, y1, 2.4)
    ear = rounded_rect(x, y, x0, y0, x0 + 8.2, y0 + 4.6, 1.6)
    return body or ear


def crescent(x, y, cx, cy, radius):
    outer = hypot(x - cx, y - cy) <= radius
    inner = hypot(x - (cx + radius * 0.46), y - (cy - 0.1)) <= radius * 0.74
    return outer and not inner


def pixel(x, y):
    if not rounded_square(x, y, 15.2, 6.4):
        return (0, 0, 0, 0)
    if not rounded_square(x, y, 14.1, 5.6):
        return LINE

    # Sleeping tab sits behind and to the right.
    if tab_shape(x, y, 12.0, 5.6, 27.0, 20.8):
        if crescent(x, y, 21.2, 13.4, 3.5):
            return INK
        return MOSS

    # Front tab stays awake, matching the popup clay accent.
    if tab_shape(x, y, 5.0, 11.0, 21.6, 26.6):
        if rounded_rect(x, y, 7.8, 17.6, 18.8, 19.6, 0.8):
            return PAPER
        return CLAY

    if rounded_square(x, y, 12.6, 4.8):
        return PANEL
    return PAPER


def chunk(kind, data):
    return pack(">I", len(data)) + kind + data + pack(">I", crc32(kind + data))


def png(size):
    # The Web Store expects square artwork in the central 96px of a 128px icon.
    padding = 16 if size == 128 else 0
    scale = 32 / (size - 2 * padding)
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            samples = [pixel((x - padding + (i + .5)/4) * scale, (y - padding + (j + .5)/4) * scale)
                       for i in range(4) for j in range(4)]
            visible = [sample for sample in samples if sample[3]]
            if visible:
                raw.extend(round(sum(channel)/len(visible)) for channel in zip(*visible))
                raw[-1] = round(255 * len(visible)/16)
            else:
                raw.extend(bytes(4))
    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", compress(raw, 9)) + chunk(b"IEND", b""))


for dimension in (16, 48, 128):
    path = Path(__file__).resolve().parents[1] / "extension" / f"icon{dimension}.png"
    path.write_bytes(png(dimension))
