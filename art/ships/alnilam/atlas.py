from PIL import Image, ImageDraw, ImageFont
import numpy as np, random
from pathlib import Path

random.seed(172)
np.random.seed(172)
root = Path(__file__).parent
N = 2048
base = Image.new("RGB", (N, N))
orm = Image.new("RGB", (N, N))
height = Image.new("L", (N, N), 128)
emit = Image.new("RGB", (N, N))
bone = "#e4dfd2"
sun = "#ffb000"
ink = "#171820"
colors = [
    bone,
    sun,
    ink,
    "#525966",
    "#efeadd",
    sun,
    "#24262e",
    "#93999d",
    bone,
    ink,
    sun,
    ink,
    ink,
    bone,
    ink,
    ink,
]
for i, c in enumerate(colors):
    b = Image.new("RGB", (512, 512), c)
    o = Image.new("RGB", b.size, (255, 153, 55) if i not in (3, 7) else (255, 109, 218))
    h = Image.new("L", b.size, 128)
    e = Image.new("RGB", b.size)
    d, g, k, l = map(ImageDraw.Draw, (b, o, h, e))

    def label(s, box, col=ink, glow=False):
        x, y, w, t = box
        f = ImageFont.truetype(
            "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf", 180
        )
        r = f.getbbox(s)
        m = Image.new("L", (r[2] - r[0], r[3] - r[1]))
        ImageDraw.Draw(m).text((-r[0], -r[1]), s, font=f, fill=255)
        m = m.resize((w, t))
        b.paste(col, (x, y, x + w, y + t), m)
        if glow:
            e.paste(col, (x, y, x + w, y + t), m)

    if i < 8:
        for t in range(480):
            x = random.randrange(512)
            y = random.randrange(512)
            g.line(
                (x, y, x + random.randint(8, 105), y),
                fill=(255, random.randint(85, 185), 105),
            )
        for x, y in ((24, 24), (488, 24), (24, 488), (488, 488)):
            for a, v, q in ((7, 80, "#666461"), (5, 154, "#a9a6a1"), (3, 85, ink)):
                box = (x - a, y - a, x + a, y + a)
                d.ellipse(box, q)
                k.ellipse(box, v)
        if i < 4:
            for line in [
                [(0, 369), (345, 369), (373, 341), (512, 341)],
                [(123, 369), (123, 512)],
                [(0, 106), (61, 106), (81, 86), (81, 0)],
            ]:
                for width, val, ao in ((16, 128, 165), (8, 158, 235), (4, 68, 90)):
                    k.line(line, val, width)
                    g.line(line, (ao, 162, 110), width)
                d.line(line, "#313038", 4)
            for j in range(7):
                x = 155 + j * 14
                d.rounded_rectangle((x, 403, x + 7, 465), 3, ink)
                k.rectangle((x, 403, x + 7, 465), 60)
            label("AUX   /   240", (345, 395, 105, 22), bone if i >= 2 else ink)
            for j in range(22):
                x = random.randint(341, 450)
                d.line((x, 430, x, 450), bone if i >= 2 else ink, random.randint(1, 3))
        for t in range(185):
            x = random.randrange(512)
            y = random.choice(
                [
                    random.randrange(6, 18),
                    random.randrange(494, 505),
                    random.randrange(363, 374) if i < 4 else 12,
                ]
            )
            d.line(
                (x, y, x + random.randrange(8), y + 1), "#a19e95", random.randint(1, 3)
            )
    if i == 8:
        label("ALNILAM", (22, 52, 360, 384))
        label("/ ε", (400, 52, 88, 384))
    if i == 9:
        label("ORE  //  07", (24, 55, 458, 231), bone)
        label("INDUSTRIAL   EXTRACTION", (30, 341, 448, 107), sun)
    if i == 10:
        for x in range(-600, 600, 128):
            d.polygon([(x, 0), (x + 64, 0), (x + 320, 512), (x + 256, 512)], ink)
    if i == 11:
        label("CAUTION", (25, 40, 459, 104), sun)
        label("HIGH PRESSURE", (25, 165, 459, 63), bone)
        for j in range(9):
            d.rectangle(
                (26, 263 + j * 12, random.randint(295, 470), 267 + j * 12), bone
            )
        for j in range(96):
            x = random.randrange(25, 490)
            d.line((x, 402, x, 465), bone, random.randint(1, 4))
    if i == 12:
        for j in range(16):
            y = 18 + j * 30
            d.rectangle((10, y, 502, y + 10), "#505665")
            k.rectangle((10, y, 502, y + 14), 187)
    if i == 13:
        for j in range(3):
            d.ellipse((44 + j * 149, 263 - j * 70, 161 + j * 149, 380 - j * 70), ink)
    if i == 14:
        label("01    /    HAB", (25, 60, 460, 235), bone, True)
        label("CREW ACCESS", (25, 341, 451, 85), sun, True)
    if i == 15:
        label("02   /   FLIGHT", (25, 60, 460, 235), bone, True)
        label("COMMAND DECK", (25, 341, 451, 85), sun, True)
    pos = i % 4 * 512, i // 4 * 512
    for dst, src in zip((base, orm, height, emit), (b, o, h, e)):
        dst.paste(src, pos)
a = np.asarray(height, dtype="float32")
y, x = np.gradient(a)
n = np.stack([-x, -y, np.full_like(x, 47)], axis=2)
normal = Image.fromarray(
    (128 + 127 * n / np.linalg.norm(n, axis=2, keepdims=True))
    .clip(0, 255)
    .astype("uint8")
)
for name, im in zip(("paint", "orm", "normal", "emission"), (base, orm, normal, emit)):
    im.save(root / (name + ".png"))
