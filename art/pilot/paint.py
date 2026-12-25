from PIL import Image, ImageDraw, ImageFont, ImageFilter
import numpy as np, os

os.chdir(os.path.dirname(os.path.realpath(__file__)))
rng = np.random.default_rng(717)
bone, ink, lime, steel = "#e4dfd2", "#161721", "#d4ff3a", "#737888"
base, orm, height = [Image.new(m, (2048, 2048)) for m in ["RGB", "RGB", "L"]]
for i, c in enumerate(
    [
        bone,
        ink,
        lime,
        steel,
        "#30313c",
        "#484853",
        "#282933",
        "#acaea7",
        bone,
        lime,
        ink,
        ink,
        bone,
        "#343540",
        ink,
        bone,
    ]
):
    b = Image.new("RGB", (512, 512), c)
    d = ImageDraw.Draw(b)
    h = Image.new("L", b.size, 128)
    g = ImageDraw.Draw(h)
    fg = ink if c in [bone, lime] else bone

    def txt(x, y, t, n, color=fg):
        d.text(
            (x, y),
            t,
            font=ImageFont.truetype("/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf", n),
            fill=color,
            anchor="lt",
        )

    def seam(x):
        for k, a in [(0, 66), (5, 159), (-5, 159)]:
            g.line((x + k, 0, x + k, 511), a, 3)
            d.line((x + k, 0, x + k, 511), "#111119" if not k else "#545560", 2)
        for y in range(0, 512, 12):
            d.line((x + 9, y, x + 9, y + 6), "#8c8c8b", 2)

    if i in (4, 5, 6, 13):
        for x in [65, 136, 370, 440] if i != 6 else [39, 463]:
            seam(x)
    if i in (8, 9, 10, 11, 12, 14, 15):
        for k, v in [(15, 72), (20, 162)]:
            g.rounded_rectangle((k, k, 511 - k, 511 - k), 26, outline=v, width=4)
            d.rounded_rectangle((k, k, 511 - k, 511 - k), 26, outline=steel, width=2)
        for x in (39, 473):
            for y in (39, 473):
                for r, v in [(10, 55), (7, 158), (3, 39)]:
                    g.ellipse((x - r, y - r, x + r, y + r), v)
                    d.ellipse((x - r, y - r, x + r, y + r), (v, v, v))
        if i in (8, 9, 10):
            txt(60, 45, "ORION    /    EVA   +   17", 40)
            txt(55, 107, "07", 345)
            for x in range(365, 450, 7):
                d.rectangle((x, 121, x + int(rng.integers(1, 6)), 390), fg)
            txt(60, 422, "F L I G H T    //    O P S", 39)
        if i == 11:
            txt(50, 58, "O₂   /   SYS     +    17:04", 41, lime)
            txt(49, 136, "98", 195)
            txt(245, 201, "%", 83, lime)
            for j in range(12):
                d.rectangle((348, 120 + 17 * j, 449, 130 + 17 * j), lime if j > 1 else steel)
            for j in range(38):
                d.line((53 + 10 * j, 405, 53 + 10 * j, 385 - 38 * np.sin(j * 0.34) ** 6), lime, 6)
            txt(55, 433, "CABIN    101 kPa     //     LINK   OK", 29)
        if i in (12, 14):
            for j in range(3):
                d.ellipse(
                    (75 + j * 135, 183 - j * 54, 163 + j * 135, 271 - j * 54), lime if i == 14 else fg
                )
            txt(68, 283, "ORION", 147)
            txt(72, 425, "S Y S T E M S    /    0 7", 35)
        if i == 15:
            txt(58, 49, "+   LOCK", 93)
            for j in range(6):
                d.line((59, 178 + j * 26, 330 if j % 3 else 432, 178 + j * 26), fg, 10)
            for j in range(7):
                x = 58 + j * 54
                d.polygon([(x, 451), (x + 28, 451), (x + 61, 352), (x + 33, 352)], fg)
    yy, xx = np.indices((512, 512))
    edge = np.minimum.reduce([xx, yy, 511 - xx, 511 - yy])
    dirt = np.exp(-edge / 23)
    cloth = i in [4, 5, 6, 13]
    weave = np.sin((xx + yy) * 1.57) * np.sin((xx - yy) * 0.8) * 12 if cloth else 0
    noise = rng.normal(0, 1, (512, 512)) + rng.normal(0, 0.9, (512, 1)) + weave
    if not cloth:
        for _ in range(250):
            x = int(rng.integers(512))
            y = int(abs(rng.normal(0, 11)))
            if x % 2:
                y = 511 - y
            d.line((x, y, x + 7, y - 1), "#999991")
    p = (i % 4 * 512, i // 4 * 512)

    def put(im, a):
        im.paste(Image.fromarray(np.clip(a, 0, 255).astype("uint8")), p)

    put(base, np.asarray(b) + (noise * 0.55 - 24 * dirt)[:, :, None])
    put(
        orm,
        np.stack(
            [
                255 - 75 * dirt,
                ([94, 119, 83, 91, 189, 176, 167, 125] + [104] * 8)[i] + noise + 45 * dirt,
                np.full_like(xx, 203 if i == 3 else 12 if cloth else 54),
            ],
            2,
        ),
    )
    put(height, np.asarray(h, dtype=float) + weave)
dy, dx = np.gradient(np.asarray(height.filter(ImageFilter.GaussianBlur(0.62)), dtype=float))
normal = Image.fromarray(
    np.clip(np.stack([128 - 3 * dx, 128 + 3 * dy, 255 - abs(dx) - abs(dy)], 2), 0, 255).astype("uint8")
)
for im, n in [(base, "paint"), (normal, "normal"), (orm, "orm"), (base.resize((256, 256)), "distance")]:
    im.save(n + ".png", compress_level=3)
