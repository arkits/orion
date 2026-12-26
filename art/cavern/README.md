# Cavern

Run from the project root with Blender, Pillow and NumPy available. The texture script uses macOS Arial Narrow Bold for the survey plate. Set `WIDTH=900` on the Blender command for faster reviews.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --python-exit-code 1 --python art/cavern/build.py
mkdir -p art/raw/cavern-kit
cp art/raw/cavern.glb art/raw/cavern-kit/
node tools/optimize-models.mjs art/raw/cavern-kit public/models
node tools/validate-model.mjs public/models/cavern
```

The build writes `art/raw/cavern.glb`, clears Blender, imports the exported file and renders six Cycles views. CHECK messages count connected surface groups. Only the broken arch has two. RESULT lines give triangle counts, primitive counts and bounds in glTF metres. The isolated input directory keeps the optimizer from rebuilding other kits.

Place the origin on the rock and align local +Y with the surface normal. For a rib, place the origin midway between the feet at floor level, with the passage along Z. Both feet extend 12 m below the floor. The lamp looks toward −Z and slightly upward.

Cavern uses a seamless rock tile. Its UVs wrap around each cross section and advance with the local ratio of length to circumference. Leave repeat wrapping enabled. Survey uses a separate trim sheet. EMIT_CRYSTAL and EMIT_MARK take runtime tint. EMIT_LAMP gets its warm colour from the lens cells.

## Review log

1. The first contact sheets cropped the arches and outer crystals. The chisel caps picked up yellow paint, the marker repeated its stripes on every face and it exceeded budget by 16 triangles. Reframed the sheets, kept the tips in the mineral swatch, wrapped the hazard pattern around the post and reduced the post to 14 sides.
2. A close view showed a thin folded edge at the broken shoulder. Gave the fracture faces inset centres and carried their rake into the next ring. Varied the crystal fans, broke up the repeated shelves on the spikes with secondary growths and added individual reflector cells to the blank lens.
3. The secondary growths ended in straight cuts and the lamp faced backward. Bent and eroded the small spires, cut the tips obliquely, turned the lamp toward −Z and added a carry handle above the heat sink. Rotated the largest cluster on the sheet to expose the low front prism. Checked both sides of the light and the shoulder again at full resolution.
