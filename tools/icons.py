"""Regenerate the toolbar icons with only the Python standard library."""
from pathlib import Path
from struct import pack
from zlib import compress, crc32


def pixel(x, y):
    # Fold into a quadrant of a 32-unit square.
    u, v = abs(x - 16), abs(y - 16)

    def square(half, radius):
        return (max(0, u - half + radius)**2 +
                max(0, v - half + radius)**2 <= radius**2)

    if not square(16, 8):
        return (0, 0, 0, 0)
    pin = min(abs(min(u, v) - 4.5), min(u, v)) <= 1 and 7 <= max(u, v) <= 11
    if pin or (square(8.5, 2.8) and not square(6.25, 1.2)) or square(3.5, 1):
        return (30, 22, 61, 255)
    t = (x + 1.5 * y) / 80
    return (round(204 - 64*t), round(183 - 74*t), 255, 255)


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
