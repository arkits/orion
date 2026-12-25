"""Blender -b -P art/pilot/build.py [-- review | quick]"""

import bpy, os, sys, json, subprocess, math
from math import sin, cos, pi
from mathutils import Vector as V, Matrix as M, Euler

D = os.path.dirname(os.path.realpath(__file__))
os.chdir(D)
sys.path.insert(0, D)
sys.dont_write_bytecode = True
os.makedirs("renders", exist_ok=True)
raw = os.path.abspath("../raw") + "/"
if "reuse" not in sys.argv:
    subprocess.run(["/usr/bin/python3", D + "/paint.py"], check=True)


def setup():
    global scene, mats, objects, rig
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    def mat(name, c, rough, metal=0):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes.get("Principled BSDF")
        for k, v in [("Base Color", (*c, 1)), ("Roughness", rough), ("Metallic", metal)]:
            b.inputs[k].default_value = v
        return m

    suit = mat("SUIT", (1, 1, 1), 0.5)
    nt = suit.node_tree
    link = nt.links.new
    b = nt.nodes.get("Principled BSDF")

    def tex(name):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(D + "/" + name + ".png")
        if name in ["normal", "orm"]:
            n.image.colorspace_settings.name = "Non-Color"
        return n.outputs[0]

    link(tex("distance" if lod else "paint"), b.inputs["Base Color"])
    if not lod:
        normal = nt.nodes.new("ShaderNodeNormalMap")
        link(tex("normal"), normal.inputs[1])
        link(normal.outputs[0], b.inputs["Normal"])
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        link(tex("orm"), sep.inputs[0])
        link(sep.outputs[1], b.inputs["Roughness"])
        link(sep.outputs[2], b.inputs["Metallic"])
        group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        group.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        node = nt.nodes.new("ShaderNodeGroup")
        node.node_tree = group
        link(sep.outputs[0], node.inputs[0])
    glow = mat("EMIT_ACCENT", (0.66, 1, 0.042), 0.24)
    b = glow.node_tree.nodes.get("Principled BSDF")
    b.inputs["Emission Color"].default_value = (0.66, 1, 0.042, 1)
    b.inputs["Emission Strength"].default_value = 2
    mats = [suit, mat("VISOR", (0.018, 0.035, 0.052), 0.126, 0.76), glow]
    objects = {}
    rig = {}


def start(name, parent, p, length):
    global verts, faces, uvs, indices, smooth, org, obj
    verts = []
    faces = []
    uvs = []
    indices = []
    smooth = []
    obj = bpy.data.objects.new(name, bpy.data.meshes.new(name) if parent else None)
    scene.collection.objects.link(obj)
    org = V(p)
    if parent:
        obj.parent = objects[parent]
        obj.location = (org - V(rig[parent]["p"])) * 0.001
    rig[name] = dict(p=list(p), parent=parent, length=length * 0.001)
    objects[name] = obj


def finish():
    m = obj.data
    m.from_pydata(verts, [], faces)
    m.update()
    layer = m.uv_layers.new()
    for i in sorted(set(indices)):
        m.materials.append(mats[i])
    slots = sorted(set(indices))
    for f, mi, sm, uv in zip(m.polygons, indices, smooth, uvs):
        f.material_index = slots.index(mi)
        f.use_smooth = sm
        for l, (u, v) in zip(f.loop_indices, uv):
            layer.data[l].uv = (u, v)


def face(ids, t, coords=None, sm=False):
    if lod and t == 17:
        t = 2
    indices.append(0 if t < 16 else t - 15)
    t %= 16
    faces.append(ids)
    smooth.append(sm)
    if coords is None:
        coords = [
            (0.5 + 0.44 * sin(i * 2 * pi / len(ids)), 0.5 - 0.44 * cos(i * 2 * pi / len(ids)))
            for i in range(len(ids))
        ]
    uvs.append([((t % 4 + 0.018 + u * 0.964) / 4, (3 - t // 4 + 0.018 + v * 0.964) / 4) for u, v in coords])


def surface(rows, t, sm=True, cap=True, detail=None):
    n = len(rows[0])
    k = len(verts)
    h = len(rows) - 1
    for row in rows:
        verts.extend([(V(p) - org) * 0.001 for p in row])
    for j in range(h):
        for i in range(n):
            a = k + n * j + i
            b = k + n * j + (i + 1) % n
            u, v = i / n, j / h
            w, r = (i + 1) / n, (j + 1) / h
            d = detail and i == n // 2 - 1 and j == 1
            face(
                [a, b, b + n, a + n],
                detail if d else t,
                [(0, 0), (1, 0), (1, 1), (0, 1)] if d else [(u, v), (w, v), (w, r), (u, r)],
                sm,
            )
    if cap:
        face(list(reversed(range(k, k + n))), t)
        face(list(range(k + n * h, k + n * h + n)), t)


def power(a, e):
    return math.copysign(abs(a) ** e, a)


def loft(x, t, profile, n=14, e=0.83, fold=0):
    # rings from bottom to top, z, half-width, half-depth, forward and lateral offsets
    rows = []
    for j, p in enumerate(profile):
        z, a, b, y, dx = (*p, 0, 0)[:5]
        row = []
        for i in range(n):
            q = i * 2 * pi / n
            f = fold if 0 < j < len(profile) - 1 else 0
            w = 1 + 0.03 * f * sin(3 * q + 2 * j)
            row.append(
                (
                    x + dx + a * power(sin(q), e) * w,
                    y - b * power(cos(q), e) * w,
                    z + f * (3 * sin(q * 2 + j) + 2 * cos(q + j * 2)),
                )
            )
        rows.append(row)
    surface(rows, t)


def box(p, size, t, b=3, rot=(0, 0, 0), label=None):
    a, c, h = [i / 2 for i in size]
    b = min(b, a * 0.72, c * 0.72, h * 0.72)
    R = Euler(rot).to_matrix()
    rows = []
    for z, k in [(-h, 0.53), (-h + b, 0), (h - b, 0), (h, 0.53)]:
        u = a - b * k
        v = c - b * k
        r = b * (1 - k)
        rows.append(
            [
                V(p) + R @ V((x, y, z))
                for x, y in [
                    (-u + r, -v),
                    (u - r, -v),
                    (u, -v + r),
                    (u, v - r),
                    (u - r, v),
                    (-u + r, v),
                    (-u, v - r),
                    (-u, -v + r),
                ]
            ]
        )
    # front face is edge 4
    surface([q[1:] + q[:1] for q in rows], t, False, True, label)


def pipe(path, r, t, n=8):
    rows = []
    u = None
    for j, p in enumerate(path):
        d = (V(path[min(j + 1, len(path) - 1)]) - V(path[max(0, j - 1)])).normalized()
        if u is None:
            u = d.orthogonal()
        v = d.cross(u).normalized()
        u = v.cross(d)
        radius = r[j] if isinstance(r, list) else r
        rows.append([V(p) + radius * (u * cos(i * 2 * pi / n) + v * sin(i * 2 * pi / n)) for i in range(n)])
    surface(rows, t)


def band(x, z, a, b, h, t, y=0, n=12):
    loft(
        x,
        t,
        [
            (z - h / 2, a - 2, b - 2, y),
            (z - h * 0.34, a, b, y),
            (z + h * 0.34, a, b, y),
            (z + h / 2, a - 2, b - 2, y),
        ],
        n,
        0.77,
    )


def model():
    start("pilot", None, (0, 0, 0), 944)
    start("pelvis", "pilot", (0, 0, 944), 107)
    loft(
        0,
        4,
        [(841, 111, 94, -19), (868, 161, 131, -13), (933, 180, 141, -3), (998, 167, 113), (1054, 144, 99)],
        8 if lod else 20,
        0.76,
    )
    if not lod:
        band(0, 1010, 177, 125, 57, 6, 0, 20)
        box((0, 125, 1011), (99, 21, 54), 3, 7)
        box((0, 138, 1011), (71, 9, 34), 1, 4, label=15)
        for s in [-1, 1]:
            box((s * 111, 99, 1007), (57, 39, 65), 1, 7, (0, 0, -s * 0.42))
            box((s * 112, 119, 1016), (48, 11, 21), 7, 3, (0, 0, -s * 0.42))
            box((s * 171, 13, 1007), (39, 92, 75), 5, 9)
    finish()
    start("spine", "pelvis", (0, 0, 1051), 455)
    loft(
        0,
        4,
        [
            (1007, 141, 99),
            (1060, 154, 110),
            (1170, 151, 108),
            (1335, 199, 127, 6),
            (1414, 218, 107),
            (1478, 127, 84),
        ],
        10 if lod else 20,
        0.8,
    )
    loft(
        0,
        0,
        [(1246, 151, 108, 13), (1320, 193, 133, 9), (1412, 213, 119, 3), (1461, 161, 95), (1480, 98, 87)],
        10 if lod else 20,
        0.73,
    )
    if not lod:
        loft(
            0,
            5,
            [
                (1030, 145, 104),
                (1054, 161, 116),
                (1066, 149, 108),
                (1083, 159, 116),
                (1095, 148, 108),
                (1109, 156, 115),
                (1120, 152, 112),
                (1151, 166, 119),
                (1166, 156, 114),
                (1202, 172, 122),
                (1249, 167, 118),
                (1270, 178, 122),
            ],
            20,
            0.83,
            1.6,
        )
        band(0, 1501, 103, 96, 9, 1, 0, 20)
        band(0, 1474, 125, 110, 34, 3, 0, 20)
        band(0, 1492, 116, 105, 14, 2, 0, 20)
        for s in [-1, 1]:
            box((s * 121, 88, 1433), (47, 91, 38), 6, 8, (0.49, 0, -s * 0.22))
            box((s * 117, 121, 1410), (39, 24, 33), 2, 4, (0.24, 0, -s * 0.28))
            box((s * 73, 106, 1121), (34, 23, 173), 6, 5, (0, s * 0.32, -s * 0.24))
            box((s * 71, 124, 1114), (44, 13, 41), 3, 5, (0, s * 0.32, -s * 0.24))
            box((s * 71, 132, 1114), (25, 6, 23), 1, 2, (0, s * 0.32, -s * 0.24))
        for j in range(3):
            box((0, 116 + j * 2, 1081 + 38 * j), (92 + j * 8, 15, 26), 1, 5)
        box((0, -128, 1298), (278, 99, 343), 1, 22)
        box((0, -167, 1305), (225, 48, 317), 7, 15)
        box((0, -191, 1353), (189, 19, 174), 0, 8, (0, 0, pi), 12)
        for j in range(5):
            box((0, -190, 1179 + 18 * j), (159, 11, 10), 1, 2)
        for s in [-1, 1]:
            box((s * 133, -146, 1296), (45, 78, 277), 3, 13)
            box((s * 133, -148, 1395), (47, 79, 52), 2, 8)
            for y, z, rx in [(119, 1373, -0.16), (118, 1190, 0.11)]:
                box((s * 115, y, z), (49, 24, 181), 6, 6, (rx, -s * 0.12, -s * 0.35))
            box((s * 111, 136, 1324), (63, 21, 58), 3, 5, (0, 0, -s * 0.31))
            box((s * 111, 148, 1324), (42, 9, 36), 1, 3, (0, 0, -s * 0.31))
            box((s * 111, 155, 1325), (44, 6, 9), 2, 2, (0, 0, -s * 0.31))
            pipe(
                [
                    (s * 56, 144, 1255),
                    (s * 89, 154, 1212),
                    (s * 110, 147, 1169),
                    (s * 145, 117, 1145),
                    (s * 164, 68, 1149),
                    (s * 172, 7, 1180),
                    (s * 166, -73, 1210),
                    (s * 127, -138, 1215),
                ],
                13,
                1,
                10,
            )
            pipe([(s * 69, 148, 1237), (s * 88, 153, 1213)], 17, 3, 10)
        for s in [-1, 1]:
            box((s * 177, 81, 1365), (41, 22, 97), 7, 6, (-0.12, -s * 0.27, -s * 0.76))
            box((s * 176, 93, 1362), (35, 10, 42), 1, 3, (-0.12, -s * 0.27, -s * 0.76), 15)
        box((0, 141, 1310), (165, 55, 159), 1, 12)
        box((0, 170, 1337), (143, 14, 91), 2, 6, label=9)
        box((0, 170, 1261), (141, 16, 43), 3, 4)
        for i in range(5):
            box((-48 + 24 * i, 181, 1261), (14, 8, 19), 17 if i < 2 else 1, 2)
    finish()
    helmet()
    for s, side in [(-1, "_l"), (1, "_r")]:
        arm(s, side)
        leg(s, side)


def helmet():
    start("head", "spine", (0, 0, 1506), 274)
    loft(0, 1, [(1448, 109, 89), (1501, 96, 90), (1564, 79, 74)], 8 if lod else 16)
    n = 12 if lod else 32
    loft(
        0,
        1,
        [
            (1504, 77, 83, 10),
            (1550, 116, 131, 16),
            (1650, 135, 151, 13),
            (1720, 121, 126, 9),
            (1760, 78, 85),
        ],
        n,
    )
    loft(
        0,
        16,
        [
            (1547, 88, 139, 24),
            (1582, 118, 156, 26),
            (1659, 137, 167, 22),
            (1700, 128, 150, 15),
            (1711, 108, 127, 12),
        ],
        n,
        0.87,
    )
    loft(
        0,
        0,
        [(1696, 140, 165, 19), (1726, 136, 153, 8), (1756, 109, 122, 1), (1775, 65, 81), (1780, 32, 43)],
        n,
        0.84,
    )
    loft(
        0,
        0,
        [(1512, 85, 100, 24), (1534, 111, 146, 32), (1560, 122, 148, 31), (1586, 118, 123, 15)],
        n,
        0.78,
    )
    if not lod:
        band(0, 1700, 142, 169, 13, 1, 20, 32)
        band(0, 1518, 98, 119, 17, 3, 23, 24)
        box((0, -125, 1621), (189, 69, 162), 7, 21)
        box((0, -159, 1624), (134, 14, 86), 1, 6, (0, 0, pi), 14)
        box((0, 177, 1546), (90, 20, 38), 1, 5)
        for j in range(5):
            box((-30 + 15 * j, 189, 1546), (7, 5, 21), 3, 2, (0, 0.29, 0))
        for s in [-1, 1]:
            for a, b, r, t in [
                (115, 143, 66, 1),
                (140, 151, 56, 0),
                (150, 154, 39, 3),
                (153, 158, 31, 1),
                (157, 160, 19, 2),
            ]:
                pipe([(s * a, -9, 1638), (s * b, -9, 1638)], r, t, 20)
            box((s * 113, 60, 1591), (26, 46, 124), 0, 9, (0.72, 0, 0))
            box((s * 124, 65, 1594), (11, 27, 80), 3, 4, (0.72, 0, 0))
            box((s * 105, -82, 1653), (42, 87, 117), 0, 12, (0, 0, s * 0.33))
            box((s * 101, -91, 1603), (41, 79, 24), 2, 6, (0, 0, s * 0.33))
        box((-78, 141, 1717), (66, 54, 33), 1, 7, (0.14, 0, 0.4))
        box((-87, 165, 1719), (45, 9, 14), 17, 3, (0.14, 0, 0.4))
        for j in [-1, 0, 1]:
            x = -j * 21
            z = 1647 + j * 11
            pipe([(x, 181, z), (x, 190 - abs(j) * 2, z)], 7 if j == 0 else 5.9, 17, 14)
    finish()


def arm(s, side):
    x = s * 266
    start("upperarm" + side, "spine", (x, 0, 1408), 315)
    loft(
        x,
        4,
        [
            (1040, 32, 33),
            (1095, 59, 65),
            (1160, 63, 65),
            (1295, 74, 80),
            (1408, 81, 86),
            (1450, 67, 72),
            (1479, 29, 33),
        ],
        7 if lod else 14,
    )
    loft(x, 0, [(1320, 79, 87), (1404, 82, 98), (1458, 68, 82), (1486, 42, 51)], 7 if lod else 16, 0.77)
    if not lod:
        band(x, 1444, 77, 90, 13, 7)
        for i in [-1, 1]:
            box((x + s * 41, i * 88, 1384), (20, 20, 76), 3, 4, (0, s * 0.12, -s * i * 0.41))
        band(x, 1327, 83, 92, 28, 2)
        band(x, 1252, 75, 81, 43, 6)
        box((x + s * 71, 0, 1241), (32, 113, 132), 5, 9)
        box((x + s * 88, 0, 1264), (96, 13, 75), 1, 5, (0, 0, -s * pi / 2), 14)
        box((x + s * 81, 0, 1396), (105, 12, 95), 0, 5, (0, 0, -s * pi / 2), 9 if s < 0 else 8)
        loft(
            x,
            4,
            [
                (1070, 52, 54),
                (1112, 60, 64),
                (1122, 67, 70),
                (1134, 58, 62),
                (1150, 69, 70),
                (1164, 61, 65),
                (1177, 71, 73),
                (1194, 68, 69),
                (1210, 70, 72),
            ],
            14,
            0.91,
            1,
        )
        box((x, 81, 1265), (66, 17, 46), 1, 4, label=15)
        box((x, -52, 1101), (91, 41, 108), 1, 14, (0.12, 0, 0))
    finish()
    start("forearm" + side, "upperarm" + side, (x, 0, 1093), 268)
    loft(
        x,
        4,
        [(811, 40, 42), (916, 54, 61), (1010, 68, 72), (1092, 59, 61), (1134, 41, 40), (1150, 18, 20)],
        7 if lod else 14,
    )
    loft(x, 0, [(864, 51, 54), (886, 57, 59), (991, 70, 75), (1022, 65, 71)], 7 if lod else 16, 0.72)
    if not lod:
        band(x, 1016, 71, 76, 25, 1)
        band(x, 994, 71, 75, 20, 2)
        band(x, 849, 55, 57, 39, 3)
        band(x, 829, 53, 55, 16, 1)
        band(x, 1044, 67, 70, 19, 5)
        box((x, 68, 935), (75, 18, 93), 7, 6, (-0.12, 0, 0), 15)
        box((x + s * 60, 0, 929), (88, 31, 111), 1, 9, (0, s * 0.1, -s * pi / 2))
        box((x + s * 76, 0, 929), (78, 11, 96), 3, 4, (0, s * 0.1, -s * pi / 2), 11 if s < 0 else 10)
        for j in range(3):
            box((x + s * 66, 49, 904 + j * 23), (13, 10, 14), 2 if j == 0 else 3, 2)
    finish()
    start("hand" + side, "forearm" + side, (x, 0, 825), 133)
    loft(
        x,
        1,
        [
            (711, 11, 41, 0, s * 4),
            (728, 20, 52, 0, s * 6),
            (763, 25, 53, 0, s * 4),
            (804, 33, 42),
            (842, 39, 40),
        ],
        7 if lod else 14,
        0.73,
    )
    if not lod:
        box((x + s * 27, 0, 766), (78, 19, 59), 7, 7, (0, 0, -s * pi / 2), 14)
        for j in range(4):
            y = 36 - 24 * j
            z = 713 + [2, 0, 3, 11][j]

            def P(a, b):
                return (x + s * a, y, b)

            pipe(
                [
                    P(13, 752),
                    P(15, z + 15),
                    P(8, z),
                    P(-16, z - 10),
                    P(-40, z - 9),
                    P(-62, z + 4),
                    P(-69, z + 25),
                    P(-66, z + 34),
                ],
                [13, 14, 13, 12, 12, 11, 10, 7],
                4,
                9,
            )
            box(P(23, z + 18), (15, 20, 26), 0, 4, (0, -s * 0.18, 0))
            pipe([P(-45, z - 5), P(-62, z + 4)], 12, 3, 8)
            pipe([P(-10, z - 8), P(-27, z - 10)], 12.8, 1)
        pipe(
            [
                (x, 28, 795),
                (x - s * 28, 47, 778),
                (x - s * 54, 46, 763),
                (x - s * 69, 28, 751),
                (x - s * 68, 10, 741),
            ],
            [22, 21, 17, 15, 12],
            4,
            10,
        )
        pipe([(x - s * 54, 49, 763), (x - s * 65, 36, 754)], 17, 7)
    finish()


def leg(s, side):
    x = s * 101
    start("thigh" + side, "pelvis", (x, 0, 944), 426)
    loft(
        x,
        4,
        [
            (457, 42, 45),
            (518, 64, 70),
            (650, 71, 82),
            (788, 90, 110),
            (913, 94, 115),
            (980, 77, 89),
            (1015, 51, 61),
        ],
        8 if lod else 16,
        0.85,
    )
    if not lod:
        for z, a, b in [(692, 86, 101), (824, 96, 116)]:
            band(x, z, a, b, 43, 6)
        box((x + s * 68, -35, 758), (38, 75, 187), 5, 12)
        box((x + s * 87, -35, 799), (68, 12, 83), 6, 7, (0, 0, -s * pi / 2), 15)
        box((x, 102, 755), (129, 35, 184), 1, 14, (-0.115, 0, 0))
        box((x, 120, 762), (116, 17, 156), 0, 8, (-0.115, 0, 0), 8 if s > 0 else 12)
        box((x, 108, 672), (69, 15, 17), 2)
        loft(
            x,
            5,
            [
                (523, 67, 74),
                (551, 73, 79),
                (564, 68, 77),
                (577, 76, 84),
                (593, 72, 81),
                (611, 78, 87),
                (628, 76, 86),
                (644, 80, 91),
                (665, 77, 90),
            ],
            16,
            0.88,
            1.5,
        )
    finish()
    start("shin" + side, "thigh" + side, (x, 0, 518), 422)
    loft(
        x,
        4,
        [
            (72, 44, 49),
            (206, 56, 67, -7),
            (350, 73, 84, -12),
            (448, 63, 71),
            (519, 69, 76),
            (564, 51, 54),
            (586, 24, 29),
        ],
        8 if lod else 14,
    )
    loft(
        x,
        0,
        [(399, 51, 56, 19), (464, 73, 74, 24), (526, 78, 80, 24), (565, 69, 68, 19), (582, 50, 51, 17)],
        8 if lod else 14,
        0.66,
    )
    loft(x, 1, [(84, 61, 74), (199, 66, 73), (316, 75, 86, -6), (358, 75, 88, -9)], 7 if lod else 14, 0.77)
    if not lod:
        box((x, 109, 242), (70, 10, 105), 7, 4, (-0.09, 0, 0), 14 if s == 1 else 15)
        box((x, 99, 512), (98, 21, 90), 7, 8)
        for j in range(3):
            box((x, 111, 491 + j * 17), (73 - 8 * j, 6, 7), 3, 2)
        band(x, 434, 74, 81, 35, 6)
        band(x, 349, 80, 94, 32, 2, -9)
        box((x, 84, 252), (109, 44, 164), 0, 15, (-0.09, 0, 0))
        for z in [151, 211, 294]:
            band(x, z, 76, 93, 24, 6)
            box((x + s * 57, 49, z), (34, 42, 30), 3, 5, (0, 0, -s * 0.51))
        band(x, 114, 67, 80, 26, 3)
    finish()
    start("foot" + side, "shin" + side, (x, 0, 96), 96)
    loft(
        x,
        1,
        [
            (0 if lod else 9, 68, 134.5 if lod else 147, 63),
            (43, 74, 150, 64),
            (79, 70, 138, 59),
            (111, 61, 94, 20),
            (148, 56, 68),
        ],
        8 if lod else 16,
        0.57,
    )
    if not lod:
        loft(x, 0, [(37, 73, 88, 127), (64, 74, 89, 127), (85, 68, 82, 124), (99, 52, 53, 115)], 16, 0.61)
        band(x, 29, 77, 153, 27, 3, 63, 16)
        for i in range(9):
            box((x, -69 + 32 * i, 10), (106 if i in [0, 8] else 134, 24, 20), 1, 4)
        box((x, -76, 70), (108, 23, 51), 7, 6)
    finish()


def generate(low):
    global lod
    lod = low
    setup()
    model()
    print(
        "TRIS",
        lod,
        sum(len(f.vertices) - 2 for o in objects.values() if o.data for f in o.data.polygons),
        flush=True,
    )
    bpy.ops.export_scene.gltf(
        filepath=raw + "pilot" + ("_lod" if lod else "") + ".glb",
        export_yup=True,
        export_image_format="AUTO",
    )


generate(True)
generate(False)
subprocess.run(
    ["/usr/bin/python3", "-B", "-c", "import poses,json,sys;poses.make(json.load(sys.stdin))"],
    input=json.dumps(rig).encode(),
    check=True,
)


def studio():
    global cam, lights
    lights = []
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 2 if quick else 3
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 94
    scene.world = bpy.data.worlds.new("Slate")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes.get("Background").inputs[0].default_value = (0.18, 0.21, 0.27, 1)
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"

    def light(p, energy, size, c):
        d = bpy.data.lights.new("Softbox", "AREA")
        o = bpy.data.objects.new("Softbox", d)
        scene.collection.objects.link(o)
        o.location = p
        o.rotation_euler = (V((0, 0, 1)) - V(p)).to_track_quat("-Z", "Y").to_euler()
        d.energy = energy
        d.color = c
        d.shape = "RECTANGLE"
        d.size = size
        d.size_y = size * 0.35
        lights.append(o)

    light((-2, 2, 3.4), 235, 2, (1, 0.89, 0.77))
    light((1, 1.7, 2), 93, 1.7, (0.68, 0.82, 1))
    light((1, -2, 2.4), 320, 2, (0.63, 0.81, 1))
    cam = bpy.data.objects.new("Review", bpy.data.cameras.new("Review"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.clip_start = 0.005


def shot(name, p, t, lens, aspect=1):
    cam.location = p
    cam.rotation_euler = (V(t) - V(p)).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "PERSP" if lens > 0 else "ORTHO"
    if lens > 0:
        cam.data.lens = lens
    else:
        cam.data.ortho_scale = -lens
    scene.render.resolution_x = 520 if quick else 1600
    scene.render.resolution_y = int(scene.render.resolution_x * aspect)
    if "fastfit" in sys.argv:
        return
    scene.render.filepath = D + "/renders/" + name + ".jpg"
    bpy.ops.render.render(write_still=True)


quick = "quick" in sys.argv
if quick or "review" in sys.argv:
    bpy.data.node_groups["glTF Material Output"].name = "Suit AO"
    studio()
    for name, p in [
        ("stand", (0, 4, 1)),
        ("threequarter", (-2, 4, 1.45)),
        ("side", (4, 0, 1)),
        ("back", (0, -4, 1)),
    ]:
        if "seatonly" not in sys.argv:
            shot(name, p, (0, 0, 0.89), -2.04)
    if "seatonly" not in sys.argv:
        shot("helmet", (-0.36, 0.94, 1.78), (0, 0, 1.61), 65, 0.8)
    if "seatonly" not in sys.argv:
        shot("hands", (-0.65, 0.33, 0.78), (-0.266, 0, 0.82), 39, 0.84)


def cv(p):
    return V((p[0], -p[2], p[1]))


def pose(e, hip=None):
    C = M.Rotation(pi / 2, 3, "X")
    for n, o in objects.items():
        x, y, z = e[n]
        o.rotation_euler = (
            C @ M.Rotation(x, 3, "X") @ M.Rotation(y, 3, "Y") @ M.Rotation(z, 3, "Z") @ C.transposed()
        ).to_euler()
    objects["pelvis"].location = cv(hip if hip is not None else [0, e.get("hipY", 0.944), 0])
    bpy.context.view_layer.update()


if quick or "review" in sys.argv:
    if "seatonly" not in sys.argv:
        objects["thigh_l"].hide_render = True
        objects["pelvis"].hide_render = True
        shot("grip", (-0.065, 0.3, 0.651), (-0.27, 0, 0.76), 65, 0.84)
        objects["thigh_l"].hide_render = False
        objects["pelvis"].hide_render = False
    data = json.load(open(raw + "pilot.json"))
    poses = data["poses"]
    for name, e in [
        ("wave", poses["wave"]),
        ("tablet", poses["stand_tablet"]),
        ("walk0", poses["walk"][0]),
        ("walk2", poses["walk"][2]),
    ]:
        if "seatonly" not in sys.argv:
            pose(e)
            shot(name, (-2, 4, 1.26), (0, 0, 0.9), -2.16)
    for name, seat in data["seats"].items():
        a = json.load(open(raw + name + ".json"))["anchors"]
        c = cv(a["camera"]["pos"])
        p = cv(a["seat"]["pos"])
        pose(seat["euler"], seat["hip"])
        old = set(scene.objects)
        bpy.ops.import_scene.gltf(filepath=raw + name + ".glb")
        ship = set(scene.objects) - old
        for l, q in zip(lights, [(0, 1.1, 1.44), (-0.84, 0.25, 1.2), (0.8, 0.6, 1.3)]):
            l.location = p + V(q)
            l.rotation_euler = (p + V((0, 0.1, 0.52)) - l.location).to_track_quat("-Z", "Y").to_euler()
            l.data.energy = 26
            l.data.size = 0.6
            l.data.size_y = 0.36
        objects["head"].hide_render = True
        shot(name + "_pilot", c, c + V((0, 1, -0.70020754)), 14, 0.625)
        objects["head"].hide_render = False
        shot(name + "_canopy", p + V((1.24, 4.8, 1.93)), p + V((0, 0.22, 0.77)), 92, 0.625)
        for o in ship:
            parent = o
            while parent.parent and parent.name != "interior":
                parent = parent.parent
            if parent.name != "interior":
                o.hide_render = True
        from inspect_fit import inspect_fit

        inspect_fit(ship, objects, name)
        inspect_fit(ship, objects, name, True)
        shot(name + "_side", p + V((1.58, 0.37, 0.25)), p + V((0, 0.37, 0.22)), 28, 1.04)
        for o in ship:
            bpy.data.objects.remove(o, do_unlink=True)
