# Orion flight suit 07

| Export | Triangles | Materials | Maps |
| --- | ---: | --- | --- |
| pilot.glb | 23,604 | SUIT, VISOR, EMIT_ACCENT | 2048² base colour, ORM, tangent normal |
| pilot_lod.glb | 2,300 | SUIT, VISOR | 256² base colour |

Both exports have the same 17 rigid nodes, 1.780 m standing height, identity rest rotations and a floor origin. Poses use intrinsic XYZ in radians, as in Three.js. Apply the seat hip to the pelvis in ship space with the pilot root at identity. Walk hipY is absolute. The grip axis is local −Z on either hand. The throttle bars run horizontally across X. The boots sit toe-down on these high chairs, so foot_l and foot_r locate the centre of the contacting tread on the deck. The ankle-to-sole distance in the flat stance is 96 mm.

## Review passes

1. Standing turnaround and glove and helmet details revealed a visor break through the brow, leg pockets occluding the hands and a shin strap cutting through the shell. Reshaped the brow and pockets, adjusted arm spacing and layered the leg straps behind the shin plate.
2. Checked wave, wrist display, walk contact and passing poses, the canopy views and all three 35° downward camera views. Moved the neck cover onto the head node to hide it with the helmet. Added a palm-side detail view with the near leg and pelvis hidden.
3. Checked the chair cutaways and tested triangle intersections against each imported ship interior before cutting away the near console. Raised the elbows over Alnitak's armrests, tucked the toes behind its lower dash, and adjusted hip and ankle positions to clear the cushions.
4. Refined the knuckle curl, shoulder and arm markings, chest unit and collar. Checked ground contact against exported vertices at each walk key and adjusted hip height and the distant boot shape.

## Fit limits

- The nominal hand opening is for a 40 mm grip. Actual box grips span 90–137 mm across the grasp and the Alnitak throttle is 136 mm in diameter. With the requested exact centres and axes, the control housings overlap the gloves and wrist cuffs. The final interior intersection checks only reported those contacts. The dashboard, armrests, cushions and seat backs cleared. No ship was changed.
- The ship cameras are 1.15 m above the cushions. The anatomical eyes sit 31 cm lower and 20 cm, 18 cm and 34 cm farther forward for Mintaka, Alnitak and Alnilam respectively. First-person renders use the specified ship anchors and hide the head. The collar is visible low in frame.
- The side views hide the exterior and cut away near-side console geometry, including some floor and control supports. Canopy views keep the ship intact. The glove fingers are rigid in every pose, including the wave.

## Rebuild

Run `/Applications/Blender.app/Contents/MacOS/Blender -b -P art/pilot/build.py -- review` from the repository. Omit `-- review` for exports only. The paint and pose helpers use macOS system Python with Pillow, NumPy and SciPy, and DIN Condensed Bold. Run `python3 art/pilot/verify.py` to check the exported buffers, maps, rest transforms, grip targets and deck contact. Run `/Applications/Blender.app/Contents/MacOS/Blender -b -P art/pilot/joints.py` to re-import both GLBs. Every adjacent joint pair overlapped in all 14 authored poses and nine additional flexion samples. The generated raw assets are under the repository's ignored art/raw directory.
