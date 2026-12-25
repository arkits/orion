"""Blender -b -P art/pilot/joints.py to check re-imported rigid joints."""

import bpy
import json
import os
from mathutils import Matrix as M
from mathutils.bvhtree import BVHTree
from math import pi

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../raw"))
data = json.load(open("pilot.json"))
poses = data["poses"]
C = M.Rotation(pi / 2, 3, "X")
# Sample beyond the authored poses, including deep knee and elbow flexion.
tests = []
for j in range(9):
    t = j / 8
    pose = dict(poses["stand"], spine=[-0.53 * t, 0.37 * t, 0], head=[0.65 * t, 1.1 * t, 0])
    for side, s in [("l", -1), ("r", 1)]:
        pose["upperarm_" + side] = [2.7 * t, 0, s * t * 0.73]
        pose["forearm_" + side] = [2.45 * t, 0, 0]
        pose["hand_" + side] = [0.72 * t, 0.95 * t, 0]
        pose["thigh_" + side] = [1.97 * t, 0, s * 0.5 * t]
        pose["shin_" + side] = [-2.33 * t, 0, 0]
        pose["foot_" + side] = [0.52 * t, 0, 0]
    tests.append(pose)
for file in ["pilot", "pilot_lod"]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(file + ".glb"))
    bones = {n: bpy.data.objects[n] for n in data["bones"]}

    def tree(o):
        return BVHTree.FromPolygons(
            [o.matrix_world @ v.co for v in o.data.vertices], [f.vertices[:] for f in o.data.polygons]
        )

    for i, pose in enumerate(
        [
            poses["stand"],
            poses["wave"],
            poses["stand_tablet"],
            *poses["walk"],
            *tests,
            *[s["euler"] for s in data["seats"].values()],
        ]
    ):
        for n, o in bones.items():
            x, y, z = pose[n]
            o.rotation_euler = (
                C @ M.Rotation(x, 3, "X") @ M.Rotation(y, 3, "Y") @ M.Rotation(z, 3, "Z") @ C.transposed()
            ).to_euler()
        bpy.context.view_layer.update()

        def collect(o):
            if o.type == "MESH":
                return [tree(o)]
            return [tree(c) for c in o.children if c.name not in bones and c.type == "MESH"]

        meshes = {o: collect(o) for o in bones.values()}
        for o in bones.values():
            if o.parent and o.parent.name != "pilot":
                if not any(a.overlap(b) for a in meshes[o] for b in meshes[o.parent]):
                    print("CHECK GAP", file, i, o.name)
    print("CHECKED", file)
