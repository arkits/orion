"""Solve two-link chains in glTF coordinates. Euler convention is Three.js XYZ."""

import json, math
import numpy as np
from scipy.spatial.transform import Rotation
from math import sin, cos, pi

A = np.array


def rot(x=0, y=0, z=0):
    return Rotation.from_euler("XYZ", [x, y, z]).as_matrix()


def angles(m):
    return Rotation.from_matrix(m).as_euler("XYZ").round(7).tolist()


def unit(v):
    return v / np.linalg.norm(v)


def aim(v, ref):
    y = -unit(v)
    z = unit(np.cross(ref, y))
    return np.column_stack((np.cross(y, z), y, z))


def chain(v, a, b, pole, ref):
    d = np.linalg.norm(v)
    u = unit(v)
    k = (d * d + a * a - b * b) / (2 * d)
    h = math.sqrt(max(0, a * a - k * k))
    if d > a + b + 0.00001:
        print("Out of reach", d - a - b)
    mid = u * k + h * unit(pole - u * np.dot(u, pole))
    return aim(mid, ref), aim(v - mid, ref)


def make(rig):
    stand = {n: [0, 0, 0] for n in rig}
    out = dict(
        bones={n: dict(length=p["length"]) for n, p in rig.items()},
        sole=0.096,
        eye=[0, 0.147, -0.085],
        grip={"l": [0.037, -0.089, 0], "r": [-0.037, -0.089, 0]},
        seats={},
        poses={"stand": stand},
    )
    for name, fwd, lean, floor, grip, tilt in [
        ("mintaka", 0.125, 0.069, -0.92, [0.405, 0.084, -3.31], -0.26),
        ("alnitak", 0.087, 0.025, -0.8905, [0.41, 0.152, -11.98], 0),
        ("alnilam", 0.248, 0.035, 1, [0.47, 2.14, -20.96], 0.32),
    ]:
        anchor = json.load(open("../../public/models/" + name + ".json"))["anchors"]["seat"]["pos"]
        hip = A(anchor) + [0, 0.145 if name == "alnilam" else 0.141, -fwd]
        e = stand.copy()
        seat = dict(hip=hip.round(6).tolist(), lean=lean, euler=e)
        out["seats"][name] = seat
        spine = rot(lean)
        e["spine"] = angles(spine)
        e["head"] = [-0.13 - lean, 0, 0]
        for side, s in [("l", -1), ("r", 1)]:
            shoulder = hip + [0, 0.107, 0] + spine @ [s * 0.266, 0.357, 0]
            g = A(grip) * [s, 1, 1]
            if side == "l" and name == "alnitak":
                g = A([-0.4125, 0.159, -11.99])
            hand = rot(-tilt) @ rot(pi / 2) if s == 1 else A([[0, 0, -1], [-1, 0, 0], [0, 1, 0]])
            seat["grip_dir_" + side] = (-hand[:, 2]).round(7).tolist()
            seat["hand_" + side] = g.tolist()
            wrist = g - hand @ out["grip"][side]
            upper, fore = chain(
                wrist - shoulder,
                0.315,
                0.268,
                A([s * (1.58 if name == "alnitak" else 0.21), -1, 0.15]),
                [1, 0, 0],
            )
            e["upperarm_" + side] = angles(spine.T @ upper)
            e["forearm_" + side] = angles(upper.T @ fore)
            e["hand_" + side] = angles(fore.T @ hand)
            # toe on deck, heel raised to accommodate the high seat
            foot = rot(-0.616 if name == "alnilam" else -0.485)
            toe = A([s * 0.145, floor, hip[2] - (0.53 if name == "alnitak" else 0.65)])
            ankle = toe - foot @ [0, -0.096, -0.1975]
            seat["foot_" + side] = toe.round(6).tolist()
            thigh, shin = chain(
                ankle - hip - [s * 0.101, 0, 0], 0.426, 0.422, A([s * 0.04, 1, -1]), [1, 0, 0]
            )
            e["thigh_" + side] = angles(thigh)
            e["shin_" + side] = angles(thigh.T @ shin)
            e["foot_" + side] = angles(shin.T @ foot)
    poses = out["poses"]
    poses["wave"] = dict(
        stand,
        upperarm_r=[0.27, 0, 1.27],
        forearm_r=[0.33, 0, 1.71],
        hand_r=[0, 0.3, 0.23],
        head=[0.06, -0.27, 0.07],
        upperarm_l=[0, 0, -0.08],
    )
    poses["stand_tablet"] = dict(
        stand,
        head=[-0.48, 0.22, 0.05],
        upperarm_l=[0.72, -0.14, -0.15],
        forearm_l=[1.63, -0.95, 0.58],
        hand_l=[0.09, 0, 0],
        upperarm_r=[0, 0, 0.08],
    )
    frames = []
    for j in range(8):
        t = j * pi / 4
        p = dict(
            stand,
            hipY=0.94456 - 0.04036 * cos(t) ** 2,
            spine=[-0.075, -0.105 * cos(t), 0],
            head=[0.06, 0.08 * cos(t), 0],
            pelvis=[0, 0.075 * cos(t), 0],
        )
        for side, s in [("l", -1), ("r", 1)]:
            a = s * cos(t)
            bend = 0.085 + 0.55 * max(0, -s * sin(t))
            p["thigh_" + side] = [0.31 * a + bend * 0.5, 0, s * 0.025]
            p["shin_" + side] = [-bend, 0, 0]
            p["foot_" + side] = [-0.31 * a + bend * 0.5, 0, 0]
            p["upperarm_" + side] = [-0.29 * a - 0.11, 0, s * 0.125]
            p["forearm_" + side] = [0.26 - 0.12 * a, 0, 0]
        frames.append(p)
    poses["walk"] = frames
    json.dump(out, open("../raw/pilot.json", "w"), indent=2)
