"""ALNILAM / series 07 deep core hauler. Run with Blender in background.
Set VIEWS to comma-separated camera names to render, RELOAD=1 for GLB review."""

import bpy, bmesh, math, os, json, subprocess
from math import sin, cos, pi, atan2, hypot
from mathutils import Vector as V, Euler, Matrix
from pathlib import Path
from collections import defaultdict

root = Path(__file__).resolve().parent
(root / "renders").mkdir(exist_ok=True)
out = root.parents[2] / "public/models"
out.mkdir(exist_ok=True, parents=True)
subprocess.run(["/usr/bin/python3", str(root / "atlas.py")], check=True)
S = bpy.context.scene


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    global S
    S = bpy.context.scene


clear()


def mat(name, col=(0.02, 0.025, 0.04), power=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*col, 1)
    if power:
        p.inputs["Emission Color"].default_value = (*col, 1)
        p.inputs["Emission Strength"].default_value = power
    return m, p


skin, p = mat("ALNILAM • ceramic / alloy")
tree = skin.node_tree


def node(t, x, y):
    a = tree.nodes.new(t)
    a.location = (x, y)
    return a


def tex(name, y):
    t = node("ShaderNodeTexImage", -930, y)
    t.image = bpy.data.images.load(str(root / (name + ".png")))
    if name in ("orm", "normal"):
        t.image.colorspace_settings.name = "Non-Color"
    return t.outputs[0]


link = tree.links.new
link(tex("paint", 650), p.inputs["Base Color"])
link(tex("emission", 310), p.inputs["Emission Color"])
p.inputs["Emission Strength"].default_value = 1
nm = node("ShaderNodeNormalMap", -420, -380)
link(tex("normal", -380), nm.inputs[1])
link(nm.outputs[0], p.inputs["Normal"])
sep = node("ShaderNodeSeparateColor", -535, -100)
link(tex("orm", -50), sep.inputs[0])
for i, key in [(1, "Roughness"), (2, "Metallic")]:
    link(sep.outputs[i], p.inputs[key])
ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
gn = node("ShaderNodeGroup", -330, 130)
gn.node_tree = ng
link(sep.outputs[0], gn.inputs[0])
materials = {"skin": skin}
for name, col in [
    ("EMIT_WHITE", (1, 0.9, 0.74)),
    ("EMIT_ACCENT", (1, 0.4, 0.01)),
    ("EMIT_ENGINE", (1, 0.57, 0.14)),
    ("NAV_RED", (1, 0.01, 0.01)),
    ("NAV_GREEN", (0.01, 1, 0.2)),
    ("NAV_WHITE", (1, 1, 1)),
]:
    materials[name] = mat(name, col, 4)[0]
for q in ("LEFT", "CENTER", "RIGHT"):
    name = "SCREEN_" + q
    materials[name] = mat(name, (0.013, 0.045, 0.062), 0.4)[0]
glass, p = mat("GLASS", (0.043, 0.089, 0.119))
p.inputs["Alpha"].default_value = 0.115
p.inputs["Roughness"].default_value = 0.15
glass.surface_render_method = "BLENDED"
glass.use_backface_culling = False
materials["GLASS"] = glass
W = "EMIT_WHITE"
A = "EMIT_ACCENT"
E = "EMIT_ENGINE"
X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))
I = Matrix.Identity(3)


def R(x=0, y=0, z=0):
    return Euler((x, y, z)).to_matrix()


cache = {}


def shape(d, b, n):
    key = (d, b, n)
    if key in cache:
        return cache[key]
    m = bmesh.new()
    if n:
        bmesh.ops.create_cone(
            m,
            cap_ends=True,
            cap_tris=False,
            segments=n,
            radius1=d[0] / 2,
            radius2=d[0] / 2,
            depth=d[2],
        )
    else:
        bmesh.ops.create_cube(m, size=1)
        bmesh.ops.scale(m, verts=list(m.verts), vec=d)
    if b:
        bmesh.ops.bevel(
            m,
            geom=[
                e
                for e in m.edges
                if not n or abs((e.verts[0].co - e.verts[1].co).z) < 0.001
            ],
            offset=min(b, min(d) * 0.36),
            segments=1,
            affect="EDGES",
        )
    m.normal_update()
    m.verts.index_update()
    verts = [v.co.copy() for v in m.verts]
    faces = []
    uv = []
    norm = []
    for f in m.faces:
        ids = [v.index for v in f.verts]
        faces.append(ids)
        a = max(range(3), key=lambda i: abs(f.normal[i]))
        u, v = [(1, 2), (0, 2), (0, 1)][a]
        sign = 1 if f.normal[a] * (1 if a != 1 else -1) > 0 else -1
        for j in ids:
            t = verts[j]
            uv.append((0.5 + sign * t[u] / d[u], 0.5 + t[v] / d[v]))
            nn = f.normal.copy()
            if n and abs(nn.z) < 0.999:
                nn = (
                    V((t.x, t.y, 0)).normalized() * math.sqrt(max(0, 1 - nn.z**2))
                    + Z * nn.z
                )
            norm.append(nn)
    m.free()
    cache[key] = verts, faces, uv, norm
    return cache[key]


def add(c, vs, fs, uv, ns, loc=(0, 0, 0), r=I):
    key = group, c if isinstance(c, str) else "skin"
    verts, faces, coords, norm = data[key]
    off = len(verts)
    loc = V(loc) - V(pivots[group])
    verts.extend(loc + r @ v for v in vs)
    faces.extend(tuple(off + j for j in f) for f in fs)
    if isinstance(c, str):
        coords.extend(uv)
    else:
        coords.extend(
            ((c % 4 + 0.018 + 0.964 * u) / 4, (3 - c // 4 + 0.018 + 0.964 * v) / 4)
            for u, v in uv
        )
    norm.extend(r @ q for q in ns)


def B(loc, d, c=0, b=0.045, r=I, n=0, major=False):
    if lod and (not major or group not in ("hull", "ramp")):
        return
    if lod:
        c = 6 if isinstance(c, str) else c
        b = 0
        n = min(n, 10)
    add(c, *shape(tuple(d), b, n), loc, r)


def C(loc, rad, h, c=3, axis=Z, n=24, b=0.035, major=False):
    B(
        loc,
        (rad * 2, rad * 2, h),
        c,
        b,
        Z.rotation_difference(V(axis)).to_matrix(),
        n,
        major,
    )


def beam(a, b, w, c=3, h=None, major=False):
    a, b = V(a), V(b)
    v = b - a
    B(
        (a + b) / 2,
        (w, h or w, v.length),
        c,
        w * 0.16,
        v.to_track_quat("Z", "Y").to_matrix(),
        major=major,
    )


def tube(a, b, rad, c=3, n=12, major=False):
    a, b = V(a), V(b)
    v = b - a
    C((a + b) / 2, rad, v.length, c, v, n, rad * 0.16, major)


def quad(points, c, major=False):
    if lod and not major:
        return
    v = list(map(V, points))
    nn = (v[1] - v[0]).cross(v[2] - v[0]).normalized()
    add(
        6 if lod and isinstance(c, str) else c,
        v,
        [(0, 1, 2, 3)],
        [(0, 0), (1, 0), (1, 1), (0, 1)],
        [nn] * 4,
    )


def tag(pos, u, v, w, h, c):
    a = V(pos)
    u = u * w / 2
    v = v * h / 2
    quad([a - u - v, a + u - v, a + u + v, a - u + v], c)


def obj(name, d=None):
    o = bpy.data.objects.new(name, d)
    S.collection.objects.link(o)
    return o


def finish():
    parents = {}
    for name, pt in pivots.items():
        if lod and name not in ("hull", "ramp"):
            continue
        o = obj(name)
        o.location = pt
        parents[name] = o
        if name.startswith("gear_"):
            o.parent = parents["gear"]
    for (g, k), (verts, faces, uv, ns) in data.items():
        mesh = bpy.data.meshes.new(g + "_" + k)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        layer = mesh.uv_layers.new()
        layer.data.foreach_set("uv", [f for pair in uv for f in pair])
        mesh.polygons.foreach_set("use_smooth", [True] * len(faces))
        mesh.normals_split_custom_set(ns)
        ob = obj(g + "_" + k, mesh)
        ob.parent = parents[g]
        mesh.materials.append(materials[k])


def anchor(name, pt, d=None, **extra):
    def convert(v):
        return [v[0], v[2], -v[1]]

    anchors[name] = dict(pos=convert(pt), **extra)
    if d:
        anchors[name]["dir"] = convert(d)


sides = (-1, 1)


def exterior():
    global group
    group = "hull"
    # Double skin, lower keel and exposed upper truss
    B((0, -0.5, -4.14), (8.8, 37, 0.66), 2, 0.22, major=True)
    B((0, -5, 2.16), (8.8, 28, 0.7), 3, 0.18, major=True)
    for s in sides:
        B((s * 4.12, -0.5, -0.93), (0.48, 37, 6.1), 3, 0.16, major=True)
        for z in (2.85, -4.38):
            B((s * 2.65, -2, z), (0.64, 32, 0.65), 2, 0.12, major=True)
            for j in range(8):
                y = -16 + j * 4
                B((s * 2.65, y, z), (0.75, 0.42, 0.76), 7, 0.065)
                beam((s * 2.6, y - 2, z), (s * 0.24, y, z), 0.32, 7, major=True)
                beam((s * 0.24, y, z), (s * 2.6, y + 2, z), 0.32, 3, major=True)
        for i in range(3):
            x = s * (0.55 + i * 0.42)
            tube((x, -16, 2.92), (x, 9, 2.92), 0.17, [5, 7, 3][i], 16, True)
        for j in range(6):
            y = -12.35 + j * 4.35
            # lift-out ore cassettes, barrel ends captured in dark collars
            x = s * 7.3
            c = 1 if j in (1, 4) else 0
            C((x, y, -0.75), 3.14, 4.1, 2, Y, 12, 0.16, True)
            C((x, y, -0.75), 3.27, 3.55, c, Y, 12, 0.18, True)
            for t in sides:
                C((x, y + t * 1.61, -0.75), 3.33, 0.21, 6, Y, 12, 0.05, True)
                B((s * 5.3, y + t * 1.8, -0.6), (2.4, 0.38, 5.9), 3, 0.13, major=True)
                beam(
                    (s * 3.7, y + t * 1.8, 2.22),
                    (s * 7.3, y + t * 1.8, 2.62),
                    0.32,
                    7,
                    major=True,
                )
                B((x, y + t * 1.8, 2.52), (1.2, 0.61, 0.38), 2, 0.08)
            B(
                (s * 10.48, y, -0.75),
                (0.29, 2.96, 1.75),
                4 if c == 0 else 5,
                0.1,
                major=True,
            )
            tag((s * 10.633, y, -0.75), Y * s, Z, 1.95, 1.06, 11 if j % 3 else 9)
            for z in (-2.15, 0.65):
                B((s * 10.26, y, z), (0.28, 2.74, 0.28), 3, 0.06)
                for t in sides:
                    B((s * 10.27, y + t * 1.16, z), (0.37, 0.24, 0.36), 7)
            C((x, y, 2.46), 0.93, 0.24, 3, Z, 12, 0.04, True)
            C((x, y, 2.61), 0.68, 0.12, 6, Z, 16)
            B((x, y, 2.71), (0.93, 0.18, 0.12), 5)
        # longitudinal side signage
        B((s * 8.29, -1.5, 3.22), (0.79, 23, 1.56), 2, 0.15, major=True)
        B((s * 8.65, -1.5, 3.24), (0.3, 19.6, 1.42), 4, 0.08, major=True)
        tag((s * 8.804, -1.5, 3.24), Y * s, Z, 14, 1.37, 8)
        for t in sides:
            tag((s * 8.804, -1.5 + t * 8.49, 3.24), Y * s, Z, 2, 1.32, 13)
        for j in range(5):
            y = -11 + j * 4.8
            beam((s * 5, y, 1.72), (s * 8, y, 3.72), 0.26, 3)
            B((s * 8.26, y, 4.01), (0.56, 1.18, 0.12), 5)
        # keel manifolds, protected inspection ports
        for x in (0.37, 0.82):
            tube(
                (s * x, -17.2, -4.68), (s * x, 14.1, -4.68), 0.135, 7 if x < 0.5 else 5
            )
        for j in range(8):
            y = -16 + j * 4
            B((s * 0.59, y, -4.72), (1.08, 0.27, 0.32), 3, 0.06)
            B((s * 3.54, y, -4.45), (1.27, 3.65, 0.27), 0, 0.085)
            tag((s * 3.54, y, -4.591), X, -Y, 0.92, 2.48, 12)
            for t in sides:
                B((s * 3.53, y + t * 1.49, -4.58), (1.13, 0.13, 0.11), 5)
        for j in range(3):
            z = 2.93 + j * 0.52
            tube((s * 4.46, -15.29, z), (s * 4.46, -13.19, z), 0.17, 7)
            tube((s * 4.46, -13.19, z), (s * 3.38, -11.72, 2.48), 0.17, 3)
        B((s * 3.4, -12.48, 4.24), (1.61, 0.57, 2.72), 2, 0.13)
        tag((s * 3.4, -12.19, 4.24), -X, Z, 1.23, 2.23, 12)
        # machine room outriggers
        B((s * 6.6, -17.55, -0.18), (6.6, 6.2, 8.16), 2, 0.88, major=True)
        B((s * 7.15, -17.32, 0.03), (6.35, 4.93, 7.75), 1, 0.64, major=True)
        B((s * 7.2, -17.1, 3.98), (5.22, 4.39, 0.64), 0, 0.23, major=True)
        tag((s * 7.2, -17.1, 4.304), X, Y, 4.5, 3.47, 12)
        for j in range(8):
            y = -19.58 + j * 0.62
            B(
                (s * 10.87, y, 0.3),
                (2.27, 0.23, 7.5),
                3,
                0.08,
                R(0, s * 0.09),
                major=True,
            )
            B((s * 11.88, y, 0.3), (0.25, 0.26, 7.55), 7, 0.06, R(0, s * 0.09))
        B((s * 11.9, -17.38, 0.25), (0.34, 5.53, 0.83), 2, 0.09, major=True)
        B((s * 12.09, -17.38, 0.25), (0.07, 4.6, 0.26), A, 0.025)
        for y in (-18, 16.76):
            x = s * (8 if y < 0 else 5.36)
            C((x, y, -4.04), 1.13, 0.6, 3, Z, 24, 0.08, True)
            C((x, y, -4.37), 0.9, 0.15, 2)
            C((x, y, -4.46), 0.61, 0.06, E)
            anchor(
                "thruster_vtol_" + str((y > 0) * 2 + (s > 0)),
                (x, y, -4.5),
                -Z,
                radius=0.61,
            )
    B((0, -16.6, 3.95), (9.2, 8.4, 4.39), 3, 0.75, major=True)
    B((0, -16.5, 5.84), (8.6, 7.8, 1.13), 0, 0.41, major=True)
    for x in (-2.6, 0, 2.6):
        B((x, -16.4, 6.38), (2.24, 5.46, 0.32), 6, 0.09)
        tag((x, -16.4, 6.545), X, Y, 2.03, 5.23, 12)
    for i, (x, z) in enumerate([(-6.63, -0.48), (6.63, -0.48), (0, 4.04)]):
        for y, rad, h, c in [
            (-20.9, 3.01, 1.5, 3),
            (-21.58, 2.86, 0.56, 4),
            (-22.17, 2.61, 1.1, 2),
            (-22.82, 2.49, 0.33, 7),
            (-23.01, 2.27, 0.17, 6),
            (-23.12, 1.84, 0.07, E),
            (-23.17, 1.26, 0.06, 2),
            (-23.23, 0.98, 0.09, E),
            (-23.33, 0.61, 0.18, 3),
            (-23.44, 0.42, 0.06, 2),
        ]:
            C((x, y, z), rad, h, c, Y, 40, 0.07, h > 0.1)
        for k in range(32):
            a = k * pi / 16
            for y, r, w, h, t, c in [
                (-23.58, 2.18, 0.438, 1.27, 0.41, 3),
                (-24.13, 2.18, 0.44, 0.22, 0.37, 7),
                (-23.52, 1.93, 0.365, 0.94, 0.16, 6),
                (-23.25, 1.15, 0.15, 0.19, 0.43, 7),
            ]:
                B((x + r * sin(a), y, z + r * cos(a)), (w, h, t), c, 0.028, R(0, a))
        for j in range(20):
            a = j * pi / 10
            B(
                (x + 2.65 * sin(a), -22.13, z + 2.65 * cos(a)),
                (0.44, 1.19, 0.26),
                7,
                0.06,
                R(0, a),
            )
        anchor("thruster_main_" + str(i), (x, -24.27, z), -Y, radius=1.85)


def cab():
    global group
    # wheelhouse, windscreen and pressure frame
    B((0, 20.57, -1.56), (8.69, 5.62, 5.08), 0, 0.86, major=True)
    B((0, 20.87, 0.565), (9.25, 6.2, 0.85), 2, 0.31, major=True)
    B((0, 21.64, -1.76), (8.9, 4.1, 2.98), 1, 0.58, major=True)
    tag((0, 23.695, -1.46), -X, Z, 3.12, 1.39, 9)
    B((0, 16.5, 5.95), (9.48, 13.75, 1.14), 1, 0.46, major=True)
    B((0, 16.25, 6.43), (7.73, 11.6, 0.54), 4, 0.24, major=True)
    tag((0, 17.9, 6.706), X, Y, 6.94, 1.28, 8)
    B((0, 9.48, 4), (8.65, 1.32, 3.45), 0, 0.39, major=True)
    for s in sides:
        B((s * 4.36, 13.59, 3.29), (0.68, 8.69, 4.94), 0, 0.22, major=True)
        B((s * 4.74, 13.46, 3.45), (0.31, 6.22, 3.26), 1, 0.15, major=True)
        tag((s * 4.899, 13.46, 3.45), Y * s, Z, 4.8, 2.34, 9)
        B((s * 5.48, 14.49, -0.78), (3.28, 6.73, 6.7), 0, 0.68, major=True)
        B((s * 5.52, 14.86, 2.21), (3.13, 6.34, 1.11), 2, 0.33, major=True)
        B((s * 5.53, 14.93, 2.71), (2.76, 4.92, 0.48), 5, 0.15, major=True)
        B((s * 6.98, 14.78, -0.53), (0.6, 4.84, 4.44), 2, 0.23, major=True)
        tag((s * 7.284, 14.78, -0.57), Y * s, Z, 4.1, 3.66, 12)
        for j in range(2):
            x = s * (5.11 + j * 1.11)
            C((x, 17.89, -2.21), 0.52, 1.41, 3, Y, 20, 0.08, True)
            C((x, 18.61, -2.21), 0.41, 0.04, 6, Y)
            C((x, 18.66, -2.21), 0.31, 0.09, 5, Y)
        anchor("missile_" + str(int(s > 0)), (s * 5.11, 18.76, -2.21), Y)
        x = s * 5.9
        for y, r, h, c in [
            (18, 0.77, 1.47, 2),
            (18.71, 0.52, 1.07, 7),
            (20.36, 0.23, 2.82, 3),
            (21.57, 0.34, 0.72, 6),
            (21.95, 0.21, 0.03, 2),
        ]:
            C((x, y, 0.41), r, h, c, Y, 20, 0.03, True)
        anchor("gun_" + str(int(s > 0)), (x, 22, 0.41), Y)
        for j in range(6):
            C((x, 19.3 + 0.25 * j, 0.41), 0.29, 0.1, 2, Y, 16)
        for z in (-0.98, -1.98):
            B((s * 3.19, 23.62, z), (1.62, 0.33, 0.72), 2, 0.11, major=True)
            for dx in (-0.38, 0.38):
                C((s * 3.19 + dx, 23.81, z), 0.272, 0.11, W, Y)
        anchor("headlight_" + str(int(s > 0)), (s * 3.2, 23.97, -1), Y)
        # pod front hatch
        for y, r, c in [
            (11.56, 2.92, 3),
            (11.74, 2.56, 6),
            (11.89, 2.24, 1),
            (12.04, 1.59, 3),
            (12.14, 1.29, 2),
        ]:
            C((s * 7.3, y, -0.75), r, 0.29, c, Y, 24, 0.04, True)
        for dx in (-0.46, 0.46):
            tube((s * 8.79 + dx, 12.07, -3.08), (s * 8.79 + dx, 12.07, 1.51), 0.075, 7)
        for j in range(13):
            tube(
                (s * 8.33, 12.09, -2.99 + j * 0.36),
                (s * 9.25, 12.09, -2.99 + j * 0.36),
                0.049,
                5,
            )
        B(
            (s * 10.4, 10.34, 0.05),
            (0.71, 0.55, 0.49),
            "NAV_RED" if s < 0 else "NAV_GREEN",
            0.15,
        )
        for j in range(3):
            x = s * (2.8 + 0.39 * j)
            tube((x, 5, 3.13), (x, 8.82, 4.21), 0.14, 3)
            tube((x, 8.82, 4.21), (x, 9.8, 5.76), 0.14, 7)
        for j in range(4):
            B((s * 3.32, 11.61 + j * 1.15, 6.73), (0.84, 0.62, 0.17), 3)
        B((s * 3.7, 22.6, 5.42), (1.49, 0.43, 0.26), W, 0.07)
    # Forward sun shield, rangefinders, rescue hatch
    B((0, 23.06, 5.86), (7.42, 1.16, 0.53), 6, 0.18, major=True)
    B((0, 23.1, 6.14), (7.28, 1.29, 0.27), 4, 0.105, major=True)
    B((0, 23.67, 5.86), (3.46, 0.09, 0.32), 7, 0.03)
    for j in range(12):
        B((-0.99 + j * 0.18, 23.73, 5.86), (0.096, 0.05, 0.19), 2, 0.012)
    for s in sides:
        x = s * 2.74
        B((x, 23.67, 5.9), (1.32, 0.38, 0.62), 2, 0.12, major=True)
        for j in (-1, 0, 1):
            C((x + 0.36 * j, 23.88, 5.91), 0.147, 0.12, 7, Y, 16)
            C((x + 0.36 * j, 23.96, 5.91), 0.099, 0.05, W if j == 0 else 6, Y, 16)
        beam((s * 3.13, 23.79, 1.35), (s * 2.14, 23.61, 2.41), 0.078, 6)
        beam((s * 2.12, 23.73, 1.64), (s * 2.12, 23.47, 3.39), 0.072, 2)
        B((s * 2.3, 23.65, 0.66), (3.93, 0.62, 0.46), 3, 0.11, major=True)
        tag((s * 2.29, 23.965, 0.65), -X, Z, 2.97, 0.24, 10)
        for j in range(3):
            x = s * (1.57 + j * 0.37)
            tube((x, 23.81, -2.9), (x, 23.81, -1.19), 0.073, 7)
            tube((x, 23.81, -2.9), (x, 23.32, -3.31), 0.073, 3)
            B((x, 23.81, -1.16), (0.24, 0.21, 0.27), 2)
        for y in (13.09, 15.18):
            B((s * 3.19, y, 6.73), (1.43, 1.72, 0.14), 2)
            tag((s * 3.19, y, 6.806), X, Y, 1.25, 1.54, 12)
        for y in (19.58, 20.78):
            B((s * 3.23, y, 6.76), (0.95, 1.08, 0.13), 7)
            B((s * 3.23, y, 6.86), (0.27, 0.76, 0.17), 5)
        B((s * 4.47, 19.95, 5.89), (0.78, 5.73, 0.8), 2, 0.22, major=True)
        B((s * 4.67, 19.92, 6.09), (0.56, 4.45, 0.59), 0, 0.15)
        B((s * 4.91, 19.95, 5.92), (0.16, 3.8, 0.19), A)
        for j in range(4):
            y = 18.39 + j * 0.99
            B((s * 4.61, y, 1.08), (0.44, 0.75, 0.49), 3, 0.072)
        # service umbilicals and vented chin
        for j in range(3):
            z = -2.74 + j * 0.25
            tube((s * 4.32, 18.12, z), (s * 4.32, 22.42, z), 0.102, 3 if j != 1 else 5)
            for y in (18.37, 20, 22.28):
                C((s * 4.32, y, z), 0.139, 0.15, 7, Y, 12)
        B((s * 4.41, 20.86, -1.28), (0.24, 3.45, 1.35), 2, 0.08)
        tag((s * 4.536, 20.86, -1.28), s * Y, Z, 3.22, 1.08, 12)
        B((s * 4.41, 20.86, -0.44), (0.27, 3.66, 0.19), 7)
    for z, rad, c in [
        (6.75, 1.77, 3),
        (6.86, 1.56, 2),
        (6.94, 1.31, 5),
        (7.01, 0.94, 4),
    ]:
        C((0, 13.47, z), rad, 0.15, c, Z, 32, 0.042, True)
    tag((0, 13.47, 7.09), X, Y, 1.36, 0.88, 13)
    for s in sides:
        B((s * 0.97, 13.47, 7.05), (0.16, 0.86, 0.18), 3)
    # wrap-around panes
    lower = [
        (-4.34, 17.65, 1.12),
        (-4.6, 21.7, 1.12),
        (-3.16, 23.71, 1.12),
        (3.16, 23.71, 1.12),
        (4.6, 21.7, 1.12),
        (4.34, 17.65, 1.12),
    ]
    upper = [
        (-4.34, 17.65, 5.51),
        (-4.47, 21.65, 5.51),
        (-3.07, 23.09, 5.51),
        (3.07, 23.09, 5.51),
        (4.47, 21.65, 5.51),
        (4.34, 17.65, 5.51),
    ]
    for i, (a, b) in enumerate(zip(lower, upper)):
        beam(a, b, 0.27, 2, major=True)
        if i == 5:
            break
        d = lower[i + 1]
        c = upper[i + 1]
        quad((d, a, b, c), "GLASS", True)
        for r, t in [(a, d), (b, c)]:
            beam(r, t, 0.35, 3, major=True)
        beam(V(a).lerp(V(b), 0.11), V(d).lerp(V(c), 0.11), 0.14, 7)
    for s in sides:
        for z in (-2.94, 0.99):
            tube((s * 8.33, 12.09, z), (s * 8.33, 11.53, z), 0.072, 3)
            tube((s * 9.25, 12.09, z), (s * 9.25, 11.29, z), 0.072, 3)
    # excavation linkage
    B((0, 18.96, -3.85), (4.71, 4.52, 1.26), 2, 0.41, major=True)
    for s in sides:
        x = s * 1.1
        beam((x, 18.91, -3.99), (x, 22.2, -5.35), 0.99, 1, 1.02, True)
        beam((x, 22.2, -5.35), (x, 25.3, -4.04), 0.72, 3, 0.88, True)
        for j, (y, z) in enumerate([(19, -4), (22.2, -5.35), (25.3, -4.04)]):
            for dx, r, c in [(0, 0.81, 2), (0.61, 0.57, 7), (0.74, 0.32, 5)]:
                C((x + s * dx, y, z), r, 1.13 if not dx else 0.19, c, X, 20, 0.04, True)
        tube((x, 20, -3.48), (x, 22.7, -4.52), 0.22, 6)
        tube((x, 22.7, -4.52), (x, 24.6, -4.06), 0.14, 7)
        tube((x * 1.54, 22.21, -5.35), (x * 1.54, 25.32, -4.05), 0.092, 5)
    for y, r, h, c in [
        (24.93, 1.26, 2.15, 2),
        (25.74, 1.34, 0.75, 1),
        (26.48, 1.07, 1.05, 7),
        (27.09, 0.94, 0.37, 6),
        (27.31, 0.67, 0.17, A),
        (27.41, 0.53, 0.06, 2),
        (27.46, 0.26, 0.07, W),
    ]:
        C((0, y, -4.08), r, h, c, Y, 24, 0.05, True)
    anchor("mining", (0, 27.52, -4.08), Y)
    for s in sides:
        for i, y in enumerate((-14, 13.65)):
            x = s * 5.47
            group = "gear_" + str(i * 2 + (s > 0))
            pivots[group] = (x, y, -3.68)
            B((x, y, -4.06), (2.35, 3.21, 0.93), 2, 0.26)
            for t in sides:
                C((x, y + t * 0.85, -4.69), 0.45, 1.56, 3)
                C((x, y + t * 0.85, -5.58), 0.3, 1.29, 7)
                C((x, y + t * 0.85, -5.12), 0.49, 0.25, 5)
                beam(
                    (x - s * 0.94, y + t * 1.34, -4.25),
                    (x, y + t * 0.66, -6.16),
                    0.3,
                    7,
                )
            B((x, y, -6.19), (2.33, 3.81, 0.54), 3, 0.19)
            for k in range(7):
                B((x, y - 1.47 + k * 0.49, -6.51), (2.13, 0.39, 0.18), 6, 0.045)
            for t in sides:
                C((x + t * 0.86, y, -5.92), 0.16, 0.33, 7, Z, 12)
            B((x, y, -5.98), (1.96, 3.49, 0.36), 1, 0.12)
            tag((x + s * 1.17, y, -6.19), Y * s, Z, 2.62, 0.22, 10)
    # boarding
    group = "ramp"
    pivots[group] = (0, -19, -3.8)
    angle = atan2(2.8, 4.73)
    length = hypot(2.8, 4.73)

    def ramp(x, y, z, w, d, h, c, b=0.04, major=False):
        B(
            V(pivots[group]) + R(angle) @ V((x, y, z)),
            (w, d, h),
            c,
            b,
            R(angle),
            major=major,
        )

    ramp(0, -length / 2 + 0.224, -0.13, 6, length - 0.448, 0.26, 3, 0.08, True)
    ramp(0, -length / 2 + 0.041, -0.024, 6, length - 0.082, 0.048, 7, 0.014, True)
    ramp(0, -0.046, -0.007, 6, 0.115, 0.042, 7, 0.012, True)
    # Thin tapered threshold brings the tread down to the same datum as the skids.
    for x in (-2, 0, 2):
        quad(
            [
                V(pivots[group]) + R(angle) @ V((x + dx, y, z))
                for dx, y, z in [
                    (-1, -length, 0),
                    (1, -length, 0),
                    (1, -length + 0.14, 0.009),
                    (-1, -length + 0.14, 0.009),
                ]
            ],
            7,
            True,
        )
    for s in sides:
        ramp(s * 2.87, -length / 2, 0.11, 0.25, length, 0.27, 5)
        ramp(s * 2.43, -length / 2, 0.009, 0.24, length, 0.024, A)
    for j in range(14):
        ramp(0, -0.20 - 0.39 * j, 0.008, 4.32, 0.33, 0.034, 6, 0.012)
    for (g, k), (verts, *_) in data.items():
        if g == "ramp":
            for v in verts:
                v.z = max(v.z, -2.8)
    anchor("rampFoot", (0, -23.73, -6.6))
    return -(pi / 2 + angle)


def inside():
    global group
    group = "interior"
    # rear jambs
    for s in sides:
        B((s * 3.51, -18.74, -1.05), (0.99, 0.56, 5.59), 3)
        B((s * 3.31, -19.06, -1.04), (0.29, 0.14, 5.21), 5)
        B((s * 3.48, -19.07, 0.93), (0.47, 0.17, 0.31), "NAV_WHITE")
    for j in range(14):
        y = -18 + 2 * j
        B((0, y, -3.91), (7.95, 1.988, 0.22), 6, 0.026)
        for s in sides:
            B((s * 1.66, y, -3.795), (0.091, 1.91, 0.012), 5, 0.004)
            B((s * 1.37, y, -3.793), (0.095, 1.91, 0.014), 7, 0.004)
            B((s * 3.87, y, -1.12), (0.18, 1.96, 5.39), 0, 0.055)
            B((s * 2, y, 1.68), (3.96, 1.94, 0.26), 3, 0.06)
            if j % 2 == 0:
                B((s * 3.63, y, -1.14), (0.33, 0.34, 5.42), 3)
                beam((s * 3.63, y, 0.03), (s * 2.28, y, 1.56), 0.33, 7)
                B((s * 1.52, y, 1.52), (3.13, 0.35, 0.32), 6)
            B((s * 1.21, y, 1.27), (0.33, 1.59, 0.12), W)
            if j < 10:
                B((s * 2.45, y, 1.11), (0.32, 2, 0.31), 5)
                B((s * 2.45, y, 0.9), (0.56, 2, 0.11), 3)
    for s in sides:
        for j in range(3):
            tube(
                (s * (0.21 + j * 0.31), -19, 1.23),
                (s * (0.21 + j * 0.31), 9, 1.23),
                0.112,
                7 if j else 5,
            )
        for j in range(4):
            y = -15.45 + j * 4.36
            x = s * 2.7
            anchor("cargo_" + str(j * 2 + (s > 0)), (x, y, -3.8))
            for h in range(1 + int((s + j) % 3 != 0)):
                z = -2.83 + h * 1.97
                B((x, y, z), (1.82, 3.51, 1.91), 3, 0.14)
                B((x, y, z), (1.9, 3.29, 1.62), 1 if (j + h) % 3 == 0 else 0, 0.12)
                for t in sides:
                    B((x, y + t * 1.11, z), (1.98, 0.15, 1.97), 2, 0.04)
                    B((x - s * 1.01, y + t * 1.11, z), (0.12, 0.28, 0.42), 7)
                    B((x - s * 1.08, y + t * 1.11, z), (0.05, 0.18, 0.23), 5)
                tag((x - s * 0.955, y, z), -s * Y, Z, 1.22, 0.79, 11)
                tag((x, y - 1.761, z), X, Z, 1.37, 0.81, 9)
    # bulkhead sliding doors
    for j, y in enumerate((1, 9)):
        group = "interior"
        for s in sides:
            B((s * 2.47, y, -1.1), (2.94, 0.43, 5.44), 4)
            B((s * 1.14, y, -2.49), (0.29, 0.68, 2.67), 3)
            for t in sides:
                B((s * 1.14, y + t * 0.352, -2.44), (0.08, 0.044, 2.23), A)
                B((s * 1.58, y + t * 0.24, -2.39), (0.43, 0.13, 0.67), 2)
                B((s * 1.58, y + t * 0.317, -2.3), (0.28, 0.04, 0.16), W)
                tag((s * 2.61, y + t * 0.22, -2.4), -t * X, Z, 1.28, 0.82, 9)
        B((0, y, 0.19), (2.11, 0.49, 2.85), 3)
        for t in sides:
            tag((0, y + t * 0.251, -0.973), -t * X, Z, 1.77, 0.39, 14 + j)
        group = "door_" + str(j)
        pivots[group] = (0, y, -2.5)
        doors[group] = dict(pos=[0, -2.5, -y], slide=[2.16, 0, 0])
        B((0, y, -2.51), (2.07, 0.22, 2.57), 2, 0.08)
        for t in sides:
            B((0, y + t * 0.11, -2.49), (1.76, 0.09, 2.3), 1, 0.04)
            B((0, y + t * 0.17, -2.12), (1.12, 0.06, 0.44), 6)
            tag((0, y + t * 0.206, -2.12), -t * X, Z, 0.91, 0.4, 13)
            tag((0, y + t * 0.16, -3.29), -t * X, Z, 1.63, 0.19, 10)
    group = "interior"
    # paired hoist carriages
    for s in sides:
        for y in (-12.7, -4.6):
            B((s * 2.45, y, 0.7), (0.68, 1.09, 0.37), 2, 0.08)
            B((s * 2.45, y, 0.5), (0.57, 0.77, 0.11), 5)
            for t in sides:
                C((s * 2.45, y + t * 0.32, 0.89), 0.17, 0.72, 7, X, 16)
    # habitation module
    B((0, 5, -0.63), (7.76, 7.6, 0.29), 4)
    for s in sides:
        B((s * 1.12, 5, -0.81), (0.32, 7.48, 0.12), W)
        for j in range(6):
            B((s * 3.66, 2 + j * 1.2, -2.35), (0.29, 1.17, 2.97), 4)
    for j in range(4):
        y = 2.22 + j * 0.95
        B((-2.99, y, -3.32), (1.16, 0.94, 0.97), 6)
        B((-2.4, y, -3.31), (0.06, 0.86, 0.82), 4)
        B((-2.33, y, -3.06), (0.06, 0.41, 0.07), 3)
        B((-3.14, y, -1.32), (0.81, 0.93, 0.96), 0)
        B((-2.72, y, -1.63), (0.08, 0.62, 0.06), 3)
    B((-2.97, 3.64, -2.8), (1.37, 3.93, 0.12), 7)
    B((-3.29, 3.64, -1.84), (0.33, 3.65, 0.08), W)
    B((-2.89, 2.72, -2.72), (0.84, 1.12, 0.06), 2)
    for y in (2.48, 2.97):
        C((-2.9, y, -2.68), 0.218, 0.048, 3)
    B((-2.9, 4.73, -2.72), (0.87, 1.1, 0.08), 6)
    tube((-3.23, 4.72, -2.7), (-3.23, 4.72, -2.27), 0.044, 7)
    tube((-3.23, 4.72, -2.27), (-2.86, 4.72, -2.27), 0.044, 7)
    B((-2.29, 7.12, -3.03), (1.59, 1.11, 0.12), 4)
    C((-2.29, 7.12, -3.46), 0.18, 0.79)
    for t in sides:
        B((-2.54, 7.12 + t * 0.92, -3.54), (1.78, 0.55, 0.52), 3, 0.11)
        B((-2.54, 7.12 + t * 1.21, -3.14), (1.78, 0.14, 1.28), 5, 0.06)
    for j in range(2):
        y = 2.78 + j * 2.34
        for z in (-3.52, -2.22):
            B((2.71, y, z), (1.72, 2.31, 0.14), 3)
            B((2.73, y, z + 0.16), (1.54, 2.17, 0.23), 4, 0.1)
            B((2.73, y + 0.78, z + 0.34), (1.26, 0.49, 0.21), 0, 0.1)
            B((2.7, y - 0.46, z + 0.29), (1.56, 1.19, 0.16), 6, 0.06)
            B((2.69, y - 0.16, z + 0.38), (1.56, 0.09, 0.04), 5)
            B((3.49, y, z + 0.86), (0.12, 1.48, 0.1), W)
        B((2.71, y - 1.16, -2.32), (1.74, 0.12, 2.87), 7)
    anchor("bed", (2.7, 2.8, -3.23))
    for y in (6.34, 8.46):
        B((2.7, y, -2.29), (1.83, 0.15, 2.97), 0)
    B((1.83, 7.4, -2.34), (0.12, 2, 2.87), 3)
    B((1.74, 7.4, -2.33), (0.09, 1.77, 2.57), 4)
    B((1.68, 6.84, -2.45), (0.08, 0.1, 0.69), 2)
    tag((1.687, 7.47, -1.78), -Y, Z, 0.7, 0.4, 13)
    # Galley restraints, clipped cups, bunk rails and utility lockers
    for j in range(4):
        y = 2.22 + j * 0.95
        for t in sides:
            B((-2.707, y + t * 0.34, -1.11), (0.045, 0.08, 0.16), 7, 0.013)
        B((-2.679, y, -1.36), (0.058, 0.31, 0.066), 2, 0.012)
        if j in (1, 2):
            B((-2.68, y, -2.52), (0.19, 0.22, 0.43), 3 if j % 2 else 5, 0.05)
    for y in (6.91, 7.36):
        C((-2.57, y, -2.874), 0.091, 0.19, 3)
        C((-2.57, y, -2.762), 0.097, 0.045, 5)
    B((-1.91, 7.13, -2.945), (0.47, 0.54, 0.048), 2, 0.016)
    tag((-1.91, 7.13, -2.917), X, Y, 0.38, 0.45, 11)
    for y in (2.78, 5.12):
        for z in (-3.52, -2.22):
            tube((1.92, y - 0.99, z + 0.45), (1.92, y + 0.07, z + 0.45), 0.034, 7)
            for t in (-0.99, 0.07):
                tube((1.92, y + t, z + 0.45), (1.92, y + t, z), 0.031, 3)
    for y in (1.97, 4.97, 7.96):
        B((0, y, -0.79), (1.22, 0.64, 0.075), 3)
        tag((0, y, -0.83), X, -Y, 1.09, 0.54, 12)
    # inclined passage
    angle = atan2(4.8, 9)
    L = hypot(4.8, 9)
    for j in range(12):
        t = (j + 0.5) / 12
        y = 9 + 9 * t
        z = -3.8 + 4.8 * t
        B((0, y, z - 0.12), (7.95, L / 12, 0.22), 3, 0.018, R(angle))
        for s in sides:
            B((s * 1.5, y, z + 0.013), (0.11, L / 12, 0.034), A, 0.01, R(angle))
            B((s * 2.18, y, z + 1.65), (0.23, L / 12, 3.48), 0, 0.05, R(angle))
        B((0, y, z + 3.31), (4.44, L / 12, 0.18), 6, 0.04, R(angle))
        B((0, y, z + 3.18), (1.82, 0.28, 0.08), W, 0.02, R(angle))
    for s in sides:
        for j in range(6):
            y = 9.63 + j * 1.52
            tube(
                (s * 1.91, y, -2.66 + (y - 9.31) * 0.534),
                (s * 2.16, y, -2.66 + (y - 9.31) * 0.534),
                0.053,
                3,
            )
        tube((s * 1.91, 9.31, -2.66), (s * 1.91, 18, 1.98), 0.07, 5)
    bridge()


def bridge():
    B((0, 20.33, 0.94), (7.6, 4.77, 0.12), 6)
    for s in sides:
        B((s * 3.12, 17.94, 3.23), (2.19, 0.22, 4.56), 0)
        B((s * 2.8, 20.76, 1.53), (1.45, 2.07, 1.05), 3, 0.16)
        B((s * 2.8, 20.63, 2.13), (1.6, 2.1, 0.27), 6, 0.09)
        B((s * 2.8, 20.69, 2.52), (1.46, 0.26, 0.82), 7, 0.083, R(-0.3))
        B((s * 2.8, 20.55, 2.54), (1.31, 0.07, 0.68), 2, 0.025, R(-0.3))
        for i in range(8):
            B(
                (s * 2.8 - 0.52 + i * 0.15, 19.99, 2.29),
                (0.1, 0.14, 0.08),
                A if i % 3 == 0 else 7,
            )
        for x in (s * 2.8,):
            C((x, 18.96, 1.28), 0.24, 0.57)
            B((x, 18.96, 1.58), (0.76, 0.74, 0.18), 2, 0.08)
            B((x, 18.64, 1.98), (0.77, 0.19, 0.99), 6, 0.08)
        B((s * 1.68, 20.39, 5.32), (0.27, 3.65, 0.12), W)
    for j in range(4):
        B((0, 18.59 + j * 1.21, 5.36), (7.98, 1.19, 0.14), 6, 0.044)
        B((0, 18.59 + j * 1.21, 5.265), (1.96, 0.82, 0.09), 3, 0.021)
        tag((0, 18.59 + j * 1.21, 5.214), X, -Y, 1.77, 0.64, 12)
    # instrumentation, seat rails, harness and service conduits
    B((0, 17.93, 4.85), (4.38, 0.26, 1.26), 3, 0.07)
    for s in sides:
        B((s * 0.27, 20.13, 1.064), (0.098, 1.55, 0.097), 7)
        B((s * 0.22, 19.621, 2.03), (0.09, 0.053, 0.94), 5, 0.015, R(0.13))
        B((s * 0.22, 19.62, 1.99), (0.14, 0.085, 0.19), 2, 0.016)
        B((s * 0.49, 21.11, 1.69), (0.34, 0.57, 0.51), 3, 0.05)
        B((s * 0.49, 21, 1.98), (0.29, 0.4, 0.058), 7, 0.025)
        C((s * 0.47, 21.04, 2.02), 0.099, 0.08, 2, Z, 16)
        B((s * 0.845, 20.99, 1.86), (0.36, 0.66, 0.36), 2, 0.045)
        for k in range(3):
            for j in range(4):
                x = s * (0.73 + j * 0.077)
                y = 20.79 + 0.116 * k
                B((x, y, 2.06), (0.059, 0.092, 0.058), [3, 7, 5, 6][(j + k) % 4], 0.013)
        B((s * 2.8, 20.386, 2.22), (1.44, 0.21, 0.22), 3)
        for j in range(5):
            C((s * 2.8 - 0.48 + 0.24 * j, 20.36, 2.35), 0.072, 0.11, 7, Z, 16)
        for j in range(3):
            B(
                (s * 2.8 - 0.42 + 0.42 * j, 20.479, 2.56),
                (0.33, 0.056, 0.46),
                6,
                0.02,
                R(-0.3),
            )
            for k in range(5):
                B(
                    (s * 2.8 - 0.42 + 0.42 * j, 20.42 - 0.014 * k, 2.54 - 0.047 * k),
                    (0.21 - 0.023 * k, 0.045, 0.022),
                    A if k == j else 7,
                    0.006,
                )
        for y in (18.24, 19.49, 20.74, 21.99):
            B((s * 1.71, y, 5.24), (0.61, 0.119, 0.21), 7)
    B((0, 21.199, 1.71), (0.46, 0.14, 0.52), 6)
    tag((0, 21.126, 1.78), X, Z, 0.308, 0.158, 13)
    for j in range(6):
        C(
            (-0.15 + j * 0.06, 21.117, 1.58),
            0.021,
            0.038,
            A if j < 2 else 7,
            Y,
            12,
            0.007,
        )
    # pilot
    C((0, 20.15, 1.23), 0.33, 0.46, 3)
    B((0, 20.15, 1.46), (0.77, 0.79, 0.18), 2, 0.08)
    B((0, 19.79, 1.95), (0.75, 0.22, 1.14), 3, 0.09, R(0.13))
    B((0, 19.74, 2.54), (0.5, 0.23, 0.32), 6, 0.08)
    for s in sides:
        B((s * 0.42, 20.25, 1.71), (0.14, 0.77, 0.15), 3)
        beam((s * 0.37, 19.94, 1.51), (s * 0.42, 20.04, 1.71), 0.09)
    anchor("seat", (0, 20.15, 1.55))
    anchor("camera", (0, 20.15, 2.7))
    anchor("seatExit", (1.15, 20, 1))
    B((0, 21.72, 1.53), (1.98, 0.69, 1.05), 3, 0.15)
    B((0, 21.61, 1.98), (2.29, 0.61, 0.27), 6, 0.075)
    for i in (-1, 0, 1):
        r = R(-0.37, 0, 0.32 * i)
        loc = V((i * 0.673, 21.46 - 0.12 * abs(i), 2.23))
        B(loc, (0.68, 0.15, 0.46), 2, 0.044, r)
        tag(
            loc - r @ Y * 0.076,
            r @ X,
            r @ Z,
            0.58,
            0.348,
            "SCREEN_" + ["LEFT", "CENTER", "RIGHT"][i + 1],
        )
        for j in range(6):
            B(
                loc + r @ V((-0.24 + j * 0.093, -0.079, -0.202)),
                (0.05, 0.018, 0.023),
                A if j == 1 else 7,
                0.005,
                r,
            )
    for s in sides:
        B((s * 0.47, 21.03, 1.91), (0.33, 0.49, 0.18), 6, 0.042)
        tube((s * 0.47, 21.04, 1.95), (s * 0.47, 20.96, 2.14), 0.046, 7)
        B(
            (s * 0.47, 20.96, 2.14),
            (0.09 if s > 0 else 0.25, 0.12, 0.21 if s > 0 else 0.1),
            2,
            0.037,
            R(0.32),
        )
        B((s * 0.47, 20.92, 2.23 if s > 0 else 2.19), (0.06, 0.06, 0.05), 5, 0.014)


def write_meta(angle):
    for i, (y, z) in enumerate(
        [(-15, 0.7), (-5, 0.7), (5, -1.31), (13, 1), (18.9, 4.4), (22, 4)]
    ):
        anchor("light_" + str(i), (0, y, z), color="#ffe6cb", intensity=1.25)
    walk = []

    def area(name, w, a, b, f, h=2.6, x=0):
        walk.append(
            dict(
                id=name,
                min=[x - w, -b],
                max=[x + w, -a],
                floor=f,
                height=h,
                **({"axis": "z"} if type(f) == list else {}),
            )
        )

    area("ramp", 2.43, -23.73, -19, [-3.8, -6.6])
    area("hold", 1.4, -19.38, 0.51, -3.8, 4.8)
    area("access", 0.66, 0.11, 1.89, -3.8, 2.4)
    area("hab", 1.14, 1.5, 8.55, -3.8)
    area("flight access", 0.66, 8.12, 9.4, -3.8, 2.4)
    area("incline", 1.49, 9, 18, [1, -3.8])
    area("bridge", 1.68, 17.61, 19.41, 1)
    for s in sides:
        area("station" + str(s), 0.396, 19.06, 20.65, 1, 3, s * 1.18)
    pts = [v + V(pivots[g]) for (g, k), (vs, *_) in data.items() for v in vs]
    axes = list(zip(*[(x, z, -y) for x, y, z in pts]))
    bounds = {f.__name__: [round(f(a), 4) for a in axes] for f in (min, max)}
    (out / "alnilam.json").write_text(
        json.dumps(
            dict(
                id="alnilam",
                name="ALNILAM",
                bounds=bounds,
                groundY=-6.6,
                anchors=anchors,
                doors=doors,
                ramp=dict(closedAngle=angle),
                walk=walk,
            ),
            indent=2,
        )
    )


def export():
    bpy.ops.export_scene.gltf(
        filepath=str(out / ("alnilam_lod.glb" if lod else "alnilam.glb")),
        export_yup=True,
        export_format="GLB",
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
    )


views = {
    "boarding": ((-2.4, -31.4, -3.15), (0, -16, -1.21), 25),
    "front": ((39, 51, 23), (0, 1, 0), 38),
    "rear": ((-38, -55, 19), (0, -1, 0), 38),
    "side": ((78, 0, 1), (0, 1, 0), 45),
    "top": ((0, 0, 86), (0, 0, 0), 32),
    "belly": ((-39, 46, -35), (0, 2, 0), 36),
    "pilot": ((0, 20.15, 2.7), (0, 22, 2.19), 15),
    "hold": ((0.43, -17.46, -2.12), (0, -3, -1.92), 17),
    "hab": ((0.22, 1.65, -2.12), (0, 7.2, -2.22), 15),
    "bridge": ((1.29, 18.37, 2.68), (0, 21.6, 2.47), 15),
    "rise": ((0, 9.48, -1.86), (0, 18, 2.55), 18),
}


def render():
    S.render.engine = "CYCLES"
    S.cycles.samples = int(os.getenv("SAMPLES", "4"))
    S.cycles.use_denoising = True
    S.cycles.max_bounces = 3
    S.render.resolution_x = 1600
    S.render.resolution_y = 960
    S.render.resolution_percentage = int(os.getenv("SCALE", "100"))
    S.render.image_settings.file_format = "JPEG"
    S.render.image_settings.quality = 92
    S.world = bpy.data.worlds.new("Orbit")
    S.world.color = (0.27, 0.33, 0.43)
    S.view_settings.view_transform = "AgX"
    S.view_settings.look = "AgX - Medium High Contrast"

    def light(name, kind, pt, power, col):
        d = bpy.data.lights.new(name, kind)
        d.energy = power
        d.color = col
        o = obj(name, d)
        o.location = pt
        o.rotation_euler = (-V(pt)).to_track_quat("-Z", "Y").to_euler()
        if kind == "SUN":
            d.angle = 0.12
        else:
            d.shadow_soft_size = 0.63
        return o

    light("bounce", "SUN", (-1, 1, -5), 1.65, (0.66, 0.78, 1))
    light("sun", "SUN", (4, 6, 8), 6, (1, 0.88, 0.72))
    light("rim", "SUN", (-4, -5, 2), 3, (0.67, 0.8, 1))
    for k, a in anchors.items():
        if k.startswith("light_"):
            x, z, y = a["pos"]
            light(k, "POINT", (x, -y, z), 285, (1, 0.89, 0.76))
    cam = obj("Review", bpy.data.cameras.new("Review"))
    S.camera = cam
    for name in os.environ["VIEWS"].split(","):
        pt, target, lens = views[name]
        cam.location = pt
        cam.rotation_euler = (V(target) - V(pt)).to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = lens
        S.render.filepath = str(
            root
            / "renders"
            / (
                ("reimport" if name == "front" else "reimport_" + name) + ".jpg"
                if os.getenv("RELOAD")
                else name + ".jpg"
            )
        )
        bpy.ops.render.render(write_still=True)


anchors = {}
doors = {}
for lod in (True, False):
    for ob in list(S.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    data = defaultdict(lambda: ([], [], [], []))
    pivots = {g: (0, 0, 0) for g in ("hull", "interior", "gear")}
    exterior()
    cab_angle = cab()
    if not lod:
        inside()
        write_meta(cab_angle)
    finish()
    export()
if os.getenv("RELOAD"):
    clear()
    bpy.ops.import_scene.gltf(filepath=str(out / "alnilam.glb"))
if os.getenv("VIEWS"):
    render()
