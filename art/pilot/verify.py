"""Check exported GLB buffers, rest transforms, FK targets and ground contact."""

from pathlib import Path
import struct, json
import numpy as np
from scipy.spatial.transform import Rotation

root = Path(__file__).resolve().parent.parent / "raw"
data = json.loads((root / "pilot.json").read_text())
for file, limit in [("pilot", 28000), ("pilot_lod", 2500)]:
    buf = (root / (file + ".glb")).read_bytes()
    end = 20 + struct.unpack_from("<I", buf, 12)[0]
    gltf = json.loads(buf[20:end])
    binstart = end + 8
    nodes = gltf["nodes"]
    meshes = gltf["meshes"]
    parents = {nodes[j]["name"]: o["name"] for o in nodes for j in o.get("children", [])}
    expected = {"head": "spine", "spine": "pelvis", "pelvis": "pilot"}
    for suffix in ("_l", "_r"):
        for base, chain in [
            ("spine", ["upperarm", "forearm", "hand"]),
            ("pelvis", ["thigh", "shin", "foot"]),
        ]:
            for part in chain:
                child = part + suffix
                expected[child] = base
                base = child
    assert parents == expected
    assert len(data["poses"]["walk"]) == 8
    assert {o["name"] for o in nodes} == set(data["bones"])
    assert all("rotation" not in o and "scale" not in o and "matrix" not in o for o in nodes)
    tris = sum(gltf["accessors"][p["indices"]]["count"] // 3 for m in meshes for p in m["primitives"])
    assert tris <= limit
    materials = {m["name"] for m in gltf["materials"]}
    assert materials == ({"SUIT", "VISOR", "EMIT_ACCENT"} if file == "pilot" else {"SUIT", "VISOR"})
    assert len(gltf["images"]) == (3 if file == "pilot" else 1)
    assert not gltf.get("skins")
    print(file, tris, [m["name"] for m in gltf["materials"]])
    for im in gltf["images"]:
        view = gltf["bufferViews"][im["bufferView"]]
        size = struct.unpack_from(">II", buf, binstart + view.get("byteOffset", 0) + 16)
        assert size == ((2048, 2048) if file == "pilot" else (256, 256))

    def points(o):
        for prim in meshes[o["mesh"]]["primitives"]:
            a = gltf["accessors"][prim["attributes"]["POSITION"]]
            v = gltf["bufferViews"][a["bufferView"]]
            yield np.ndarray(
                (a["count"], 3),
                "<f4",
                buf,
                binstart + v.get("byteOffset", 0) + a.get("byteOffset", 0),
                strides=(v.get("byteStride", 12), 4),
            )

    def fk(e, hip=None):
        xforms = {}
        cloud = {}

        def visit(i, R, t):
            node = nodes[i]
            n = node["name"]
            t = t + R @ node.get("translation", [0, 0, 0])
            if n == "pelvis":
                if hip is not None:
                    t = np.array(hip)
                if "hipY" in e:
                    t[1] = e["hipY"]
            R = R @ Rotation.from_euler("XYZ", e[n]).as_matrix()
            xforms[n] = (R, t)
            if "mesh" in node:
                cloud[n] = np.vstack(list(points(node))) @ R.T + t
            for c in node.get("children", []):
                visit(c, R, t)

        visit(gltf["scenes"][0]["nodes"][0], np.eye(3), np.zeros(3))
        return xforms, cloud

    _, c = fk(data["poses"]["stand"])
    y = np.vstack(list(c.values()))[:, 1]
    assert abs(y.min()) < 1e-5 and abs(y.max() - 1.78) < 1e-5
    for ship, s in data["seats"].items():
        xf, c = fk(s["euler"], s["hip"])
        R, t = xf["head"]
        cam = json.loads((root / (ship + ".json")).read_text())["anchors"]["camera"]["pos"]
        print(ship, "eye minus camera", np.round(R @ data["eye"] + t - cam, 3))
        for side in "lr":
            n = "hand_" + side
            R, t = xf[n]
            assert np.linalg.norm(R @ data["grip"][side] + t - s[n]) < 1e-5
            assert np.linalg.norm(-R[:, 2] - s["grip_dir_" + side]) < 1e-5
            f = "foot_" + side
            assert abs(c[f][:, 1].min() - s[f][1]) < 0.001
            assert np.linalg.norm(xf[f][0] @ [0, -data["sole"], -0.1975] + xf[f][1] - s[f]) < 1e-5
            print(f, "deck clearance mm", round(1000 * (c[f][:, 1].min() - s[f][1]), 2))
    if file == "pilot":
        for p in data["poses"]["walk"]:
            _, c = fk(p)
            assert abs(min(c["foot_" + s][:, 1].min() for s in "lr")) < 0.001
            print("step clearance", round(1000 * min(c["foot_" + s][:, 1].min() for s in "lr"), 2))
