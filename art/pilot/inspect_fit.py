from mathutils.bvhtree import BVHTree
import bmesh


def inspect_fit(ship, objects, name, cut=False):
    def verts(o):
        return [o.matrix_world @ v.co for v in o.data.vertices]

    def tree(o):
        return BVHTree.FromPolygons(verts(o), [f.vertices[:] for f in o.data.polygons])

    if not cut:
        body = {n: tree(o) for n, o in objects.items() if o.data}
    for o in ship:
        if o.hide_render or o.type != "MESH":
            continue
        if cut:
            bm = bmesh.new()
            bm.from_mesh(o.data)

            # Remove near-side console and armrest, leaving the controls and floor.
            def hide(v):
                x, y, z = o.matrix_world @ v.co - objects["pelvis"].location
                return x > 0.58 or (x > 0.285 and -0.61 < z < (0.28 if name == "alnitak" else 0.21))

            bmesh.ops.delete(bm, geom=[v for v in bm.verts if hide(v)], context="VERTS")
            bm.to_mesh(o.data)
            bm.free()
            continue
        t = tree(o)
        for n, b in body.items():
            hits = t.overlap(b)
            if hits:
                points = [
                    o.matrix_world @ o.data.vertices[v].co
                    for i, j in hits
                    for v in o.data.polygons[i].vertices
                ]
                print(
                    "FIT",
                    name,
                    n,
                    len(hits),
                    [tuple(round(fn(q[k] for q in points), 3) for k in range(3)) for fn in (min, max)],
                    flush=True,
                )
