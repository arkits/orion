# Orion model spec

The contract between the Blender build scripts in `art/` and the game engine.
`node tools/validate-model.mjs public/models/<id>` must pass for every asset.

## Look

Orion's art direction is **"space techno"**: hard-surface industrial craft
styled like late-90s record sleeves and racing liveries. Think cast armour,
extruded aluminium and exposed machinery, wearing bold flat graphic panels.

- Hull base: warm bone white `#e4dfd2`, ink black `#121116`, raw gunmetal.
- One loud signal colour per ship (below), used in large confident blocks,
  never as thin outlines everywhere.
- Markings: big condensed numerals, barcodes, registration crosses, hazard
  chevrons, tiny stencil text blocks. The Orion mark is **three dots in a
  slightly tilted row** (Orion's belt).
- Real design language: primary silhouette first, then secondary masses
  (intakes, engine nacelles, armour plates), then tertiary greebles collected
  into areas of density next to areas of rest. No random cube scatter.
- Everything bevelled. No razor-sharp 90 degree edges, no visible faceting on
  curved parts, no z-fighting, no floating pieces, no untextured primitives.
- Do not copy ships from Star Citizen, Star Wars, Elite or any other franchise.

## Units and axes (final GLB, as three.js sees it)

- Metres. `+Y` up, `-Z` forward (nose), `+X` starboard (pilot's right).
- In Blender: nose points `+Y`, up is `+Z`, starboard `+X`; the glTF exporter's
  `export_yup=True` converts that to the convention above.
- Origin at the ship's centre of mass, on the centreline.
- Apply all transforms on meshes. Animated parts keep their pivot as the node
  origin with identity rotation and scale at rest.

## Files

| File                         | What                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `art/<path>/build.py`        | Deterministic Blender script. `Blender -b --python build.py` rebuilds everything from nothing. |
| `public/models/<id>.glb`     | Game asset, textures embedded, uncompressed geometry.                                          |
| `public/models/<id>.json`    | Sidecar metadata (ships).                                                                      |
| `public/models/<id>_lod.glb` | Exterior only, at most 9k triangles, one material if possible (ships and stations).            |
| `art/<path>/renders/*.jpg`   | Review renders, 1600 px wide.                                                                  |

Run Blender as `/Applications/Blender.app/Contents/MacOS/Blender -b --python <file>`.
No downloaded assets: model and texture everything yourself.

## Materials

glTF metallic-roughness only. Each GLB carries an authored texture set
(base colour, normal, occlusion/roughness/metalness, emissive), 2048 square,
at most 2 sets for the exterior and 2 for the interior. Build them as trim
sheets or bake them from high-poly detail. They must contain real detail:
panel seams, rivets, edge wear, grime in cavities, brushed metal variation,
stencils and decals. A flat colour is not a finished material.

Reserved material names the engine drives at runtime:

| Name                                | Use                                                                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GLASS`                             | Canopy and windows. Thin tinted glass, alpha blend, seen from both sides.                                             |
| `EMIT_ENGINE`                       | Surfaces inside engine nozzles that glow with throttle.                                                               |
| `EMIT_ACCENT`                       | Accent light strips in the ship's signal colour.                                                                      |
| `EMIT_WHITE`                        | Interior light panels.                                                                                                |
| `NAV_RED`, `NAV_GREEN`, `NAV_WHITE` | Navigation lights.                                                                                                    |
| `SCREEN_*`                          | Cockpit displays. Flat quads with 0..1 UVs, upright, not mirrored, seen from the seat. The engine draws live content. |

## Ship nodes

| Node       | Notes                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hull`     | All static exterior meshes, parented here.                                                                                                         |
| `interior` | All static interior meshes, parented here. The engine hides it when far away.                                                                      |
| `gear`     | Parent of the landing gear in the **deployed** pose. Children `gear_*` have their pivot at the hinge.                                              |
| `ramp`     | Boarding ramp, modelled **open**, foot touching the ground plane. Pivot at the hinge. Closing it is a rotation about local X given in the sidecar. |
| `door_*`   | Sliding interior doors, modelled **closed**. Slide vector in the sidecar.                                                                          |

The interior must really exist: walls, floor, ceiling, trim, pipes, consoles,
seats, light panels, with thickness between the inner and outer skin. It must
fit inside the hull and the outside must not poke through. From the pilot
seat the canopy must give a wide, mostly unobstructed forward view, with a
modelled dashboard, displays, stick and throttle in view.

Standard human: 1.8 m tall, eyes at 1.68 m standing and 1.15 m above the seat
base when seated. Corridors at least 1.1 m wide, ceilings at least 2.1 m.

## Sidecar JSON

Written by `build.py`, in final glTF coordinates (Y up, -Z forward).

```json
{
  "id": "mintaka",
  "name": "MINTAKA",
  "bounds": { "min": [x, y, z], "max": [x, y, z] },
  "groundY": -2.4,
  "anchors": {
    "seat": { "pos": [x, y, z] },
    "seatExit": { "pos": [x, y, z] },
    "camera": { "pos": [x, y, z] },
    "rampFoot": { "pos": [x, y, z] },
    "thruster_main_0": { "pos": [x, y, z], "dir": [0, 0, 1], "radius": 0.9 },
    "thruster_vtol_0": { "pos": [x, y, z], "dir": [0, -1, 0], "radius": 0.3 },
    "gun_0": { "pos": [x, y, z], "dir": [0, 0, -1] },
    "missile_0": { "pos": [x, y, z], "dir": [0, 0, -1] },
    "mining": { "pos": [x, y, z], "dir": [0, 0, -1] },
    "light_0": { "pos": [x, y, z], "color": "#ffd9b0", "intensity": 1.0 },
    "headlight_0": { "pos": [x, y, z], "dir": [0, 0, -1] },
    "bed": { "pos": [x, y, z] },
    "cargo_0": { "pos": [x, y, z] }
  },
  "ramp": { "closedAngle": 1.9 },
  "doors": { "door_0": { "slide": [0.9, 0, 0], "pos": [x, y, z] } },
  "walk": [
    { "id": "cockpit", "min": [x0, z0], "max": [x1, z1], "floor": 0.4, "height": 2.2 },
    { "id": "ramp", "min": [x0, z0], "max": [x1, z1], "floor": [0.0, -2.4], "axis": "z", "height": 2.2 }
  ]
}
```

- `camera` is the seated pilot's eye. `seat` is the base of the seat.
  `seatExit` is a standing spot on the floor next to it.
- `groundY` is the lowest point of the deployed gear.
- `walk` is the walkable area: overlapping axis-aligned rectangles in XZ, each
  with a floor height. Consecutive areas must overlap by at least 0.3 m so a
  player can cross, and the rectangles must already be inset about 0.3 m from
  walls and furniture. A sloped area gives `floor` as `[heightAtMin, heightAtMax]`
  along `axis`. The whole set must connect from `seatExit` to `rampFoot`.
- At most 6 `light_*` anchors, spread through the interior.

## Budgets

|            | Triangles | GLB   |
| ---------- | --------- | ----- |
| Small ship | 180k      | 14 MB |
| Large ship | 320k      | 20 MB |

## Review loop

Render the asset with EEVEE or Cycles and **look at the images**. Do at least
three full critique-and-fix rounds: write down what looks cheap, fix it,
re-render. Required ship renders: front three-quarter, rear three-quarter,
side, top, underside with gear down, pilot's eye view, and two or more
interior views. Exterior renders need a sun-like key light and a dim fill so
that shape and panel detail read properly.
