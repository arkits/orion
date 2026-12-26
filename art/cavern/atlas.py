"""Seamless bedrock and a trim sheet for survey equipment and mineral facets."""
from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

out = Path(sys.argv[1])
rng = np.random.default_rng(6235)


def save(prefix, color, height, orm, size):
    dx = np.roll(height, 1, 1) - np.roll(height, -1, 1)
    dy = np.roll(height, -1, 0) - np.roll(height, 1, 0)
    normal = np.stack([dx, dy, np.ones_like(dx)], 2)
    normal = 128 + 126 * normal / np.linalg.norm(normal, axis=2)[:, :, None]
    for k, data in zip("BNO", (color, normal, orm)):
        image = Image.fromarray(np.uint8(np.clip(data, 0, 255)))
        image.resize((size, size), Image.Resampling.BICUBIC).save(
            out / (prefix + k + '.jpg'), quality=91, subsampling=0)


def noise(w, h=None):
    # Wrap both the lattice and the reconstruction filter.
    grid = rng.integers(0, 256, (h or w, w), dtype='uint8')
    pad = Image.fromarray(np.pad(grid, 2, mode='wrap'))
    return np.asarray(pad.resize((size, size), Image.Resampling.BICUBIC,
                                 box=(2, 2, w+2, (h or w)+2)), dtype='f') / 127.5 - 1


size = 1024
y, x = np.indices((size, size), dtype='f') / size
silt = noise(32)*.48 + noise(90)*.29 + noise(231)*.18 + noise(475)*.1
warp = noise(5)*.022 + noise(14)*.008 + silt*.009
u, v = x + noise(6)*.018 + silt*.008, y + warp
# Faults following two different planes of cleavage. Shear the beds across faults.
joints = np.sin((u*5 - v*2 + noise(7)*.34)*np.pi*2)
v += .005 * np.tanh(14*joints)
beds = np.sin((v*9 + u*1 + noise(4)*.45)*np.pi*2)
fissure = np.maximum(0, 1-abs(joints)*9) * np.maximum(0, noise(8)+.24)
bedding = np.maximum(0, 1-abs(beds)*6) * np.maximum(0, noise(9, 23)+.36)
lamina = np.sin((v*47+x*3+noise(12)*.73)*np.pi*2)
shelf = np.tanh(5*beds) * (.43+noise(7)*.34)
crack = fissure + bedding
grit = noise(560)
rock = noise(9)*.64 + noise(26)*.37 + noise(72)*.21
relief = (rock*2.6 + silt*1.48 + shelf*.66 + lamina*.14 - crack*1.75
          + noise(130, 310)*.12 + grit*.047)
value = rock*32 + silt*35 + shelf*14 + beds*7 + lamina*4 - crack*55 + grit*6
color = value[:, :, None] + np.array([128, 121, 113])
orm = np.stack([244+value*.37-crack*65, 190-rock*34-shelf*20+grit*8, x*0], 2)
save('rock', color, relief, orm, 2048)

# 4x4 sheet. Upper half is the crystal, with long inclusions parallel to growth.
size = 1024
paint = Image.new('RGB', (size, size))
height = Image.new('L', paint.size, 128)
d, h = ImageDraw.Draw(paint), ImageDraw.Draw(height)
ink, metal = '#171b20', '#919699'
for i, col in enumerate(['#f4aa1a', ink, metal, '#ffbd20', '#f8ad19', '#33383b', '#f7ad16', '#dddcd5']):
    a, b = (i % 4)*256, 512+(i//4)*256
    d.rectangle((a, b, a+255, b+255), col)
    if i == 3:
        stripe = Image.new("RGB", (256,256), col)
        for y0 in range(-384, 300, 128):
            ImageDraw.Draw(stripe).polygon([(0, y0), (255, y0+256),
                                            (255, y0+320), (0, y0+64)], ink)
        paint.paste(stripe, (a,b))
    if i in (4, 5, 6):
        for pen, edge, bright in [(d, ink, '#dad6bb'), (h, 80, 162)]:
            pen.rounded_rectangle((a+13, b+13, a+242, b+242), 15, outline=edge, width=4)
            pen.rounded_rectangle((a+18, b+18, a+237, b+237), 13, outline=bright)
            for dx in (31, 225):
                for dy in (31, 225):
                    pen.ellipse((a+dx-5,b+dy-5,a+dx+5,b+dy+5), edge, bright, 1)
        if i == 4:
            font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf', 70)
            d.text((a+46,b+67), 'S / 7', ink, font=font)
            for j in range(3):
                d.ellipse((a+48+j*21, b+171-j*4,a+60+j*21,b+183-j*4), ink)
            for j in range(117, 204, 5):
                d.rectangle((a+j,b+161,a+j+int(rng.integers(0,4)),b+185), ink)
        if i == 5:
            for dy in range(55, 220, 21):
                d.rectangle((a+48,b+dy,a+207,b+dy+10), '#08090a')
                h.rectangle((a+48,b+dy,a+207,b+dy+10),70)
    for j in range(85):
        px, py = a+int(rng.integers(6,250)), b+int(rng.integers(6,250))
        d.line((px,py,px-4,py+int(rng.integers(1,14))), metal, 1)

# Fresnel cells under a common dust seal.
for j in range(6):
    for i in range(10):
        a, b = 768+i*25.6, 768+j*42.66
        d.rounded_rectangle((a,b,a+25,b+42), 6, fill='#bd9c72')
        d.rounded_rectangle((a+1,b+2,a+24,b+40), 5, fill='#f4d3a7')
        d.ellipse((a+4,b+6,a+21,b+36), fill='#ffefca')
        d.ellipse((a+8,b+11,a+17,b+31), fill='#fffdee')
color = np.array(paint, dtype='f')
relief = np.array(height, dtype='f')*.008
grain = noise(280)*6 + noise(19)*10 + noise(10, 370)*3
color += grain[:, :, None]
orm = np.stack([239+grain, 126+grain*2, np.full_like(grain, 86)], 2)
orm[512:768,512:768,2] = 213
shine = noise(240,5)*8 + noise(31,3)*13 + noise(8, 16)*7
color[:512] = (250 - np.linspace(0,1,512)[:,None]**1.65 * 123 + shine[:512]
               - np.repeat([7,56,19,75,0,46], 168)[np.clip(((np.arange(1024)-10)/1004*1008).astype(int),0,1007)])[:,:,None]
save('trim', color, relief + grain*.002, orm, 2048)
