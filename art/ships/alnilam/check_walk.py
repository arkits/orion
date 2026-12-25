"""Check exported geometry along the boarding route with doors slid open."""

from pathlib import Path
import numpy as np
import json, struct

path = Path(__file__).resolve().parents[3] / "public/models/alnilam.glb"
meta = json.loads(path.with_suffix(".json").read_text())
raw = path.read_bytes()
length = struct.unpack_from("<I", raw, 12)[0]
model = json.loads(raw[20 : 20 + length])


def read(index):
    a = model["accessors"][index]
    v = model["bufferViews"][a["bufferView"]]
    k = {"SCALAR": 1, "VEC3": 3, "VEC2": 2}[a["type"]]
    return np.frombuffer(
        raw,
        {5126: "<f4", 5125: "<u4", 5123: "<u2"}[a["componentType"]],
        a["count"] * k,
        28 + length + v.get("byteOffset", 0) + a.get("byteOffset", 0),
    ).reshape(-1, k)


sets = []


def visit(index, offset):
    n = model["nodes"][index]
    assert "rotation" not in n and "scale" not in n
    offset = offset + n.get("translation", [0, 0, 0])
    if n["name"] in meta["doors"]:
        offset += meta["doors"][n["name"]]["slide"]
    if "mesh" in n:
        for p in model["meshes"][n["mesh"]]["primitives"]:
            verts = read(p["attributes"]["POSITION"]) + offset
            if model["materials"][p["material"]]["name"].startswith("SCREEN"):
                uv = read(p["attributes"]["TEXCOORD_0"])
                assert set(map(tuple, uv)) == {(0, 0), (1, 0), (0, 1), (1, 1)}
                assert (
                    np.corrcoef(verts[:, 0], uv[:, 0])[0, 1] > 0.95
                    and np.corrcoef(verts[:, 1], uv[:, 1])[0, 1] < -0.95
                )
            sets.append(verts[read(p["indices"]).reshape(-1, 3)])
    for child in n.get("children", []):
        visit(child, offset)


for index in model["scenes"][0]["nodes"]:
    visit(index, np.zeros(3))
tris = np.concatenate(sets)
lower = tris.min(axis=1)
upper = tris.max(axis=1)


def hits(x, z):
    t = tris[
        (lower[:, 0] <= x)
        & (upper[:, 0] >= x)
        & (lower[:, 2] <= z)
        & (upper[:, 2] >= z)
    ]
    a = t[:, 0]
    u = t[:, 1] - a
    v = t[:, 2] - a
    dx = x - a[:, 0]
    dz = z - a[:, 2]
    det = u[:, 0] * v[:, 2] - u[:, 2] * v[:, 0]
    with np.errstate(invalid="ignore", divide="ignore"):
        i = (dx * v[:, 2] - dz * v[:, 0]) / det
        j = (u[:, 0] * dz - u[:, 2] * dx) / det
        y = a[:, 1] + i * u[:, 1] + j * v[:, 1]
        return y[(i >= -1e-6) & (j >= -1e-6) & (i + j <= 1.000001)]


errors = []
for w in meta["walk"]:
    low, high = w["min"], w["max"]
    f = w["floor"]
    for z in np.linspace(low[1] + 0.035, high[1] - 0.035, 17):
        floor = np.interp(z, [low[1], high[1]], f) if isinstance(f, list) else f
        for x in np.linspace(low[0] + 0.05, high[0] - 0.05, 3):
            h = hits(x, z)
            if not np.any(abs(h - floor) < 0.27) or np.any(
                (h > floor + 0.27) & (h < floor + 2.1)
            ):
                errors.append((w["id"], x, z, floor, h.round(3)))
assert not errors, errors
print("459 floor and headroom samples passed, screen UVs upright")
