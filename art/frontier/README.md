# Frontier

Run `/Applications/Blender.app/Contents/MacOS/Blender -b --python art/frontier/build.py` from the project root with Pillow and NumPy available to python3. The build writes art/raw/frontier.glb, clears Blender, imports the GLB and renders seven views. Set WIDTH=900 for faster review. CHECK messages flag disconnected surface groups. RESULT lines count exported triangles and primitives.

## Review log

1. The first pass showed buried mineral tips, four nearly identical flat shards and diamond-shaped gate arrows. Lowered the rock cap, varied the clipping planes and proportions, exposed the prisms, slimmed the arrows and reduced ice and crystal counts. Corrected review rotations on the imported objects.
2. The freighter roof looked bare and the burst container read like an intact crate. Added restrained conduit bundles and clamps, bridge registration and engine reinforcement. Split the container lid into less uniform strips, marked the ends, hung a cable from the damaged truss and turned it for a clearer profile. Rebuilt each chevron as a continuous bent shape.
3. The forward bulkhead was a blank dark slab and the ring segments needed mechanical links. Added a two-leaf cargo hatch with a central lock, collar joints on both gate meshes, dark thruster mouths and backing plates for the freighter vents. Adjusted sheet spacing to leave space around the truss.

EMIT_ACCENT is shared. Flicker requires the runtime to animate the material on a wreck instance. The pod visor is opaque tinted reflective material on the shared atlas.
