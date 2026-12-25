Round 1 — reversed registration, visible sky under the sill, overly flat dorsal armour, cramped console and indistinct weapons. Correct graphic orientation and sill closure, sculpt a heat exchanger spine, move displays forward and add rack lighting and weapon fittings.

Round 2 — the ramp channel needs an aft pressure wall and a grounded toe. Belly is a blank rectangle. Pilot sees smooth empty shelves around the screens and both controls look identical. Add a stern closure, toe wedge, belly articulation, breaker banks, instrument supports and split throttle.

Round 3 — top view repeats the registration three times, cockpit ceiling pipes run out into the glass, gunner console lacks instrumentation, and the gun deck does not meet the outer end of every truss. Keep the signal block clear, replace the centre sticker with a service hatch, terminate pipes at an armoured arch, attach braces to longerons, and add illuminated controls. Combine batches by pivot to reduce draw calls.

Export check — reduced the bevel on two thin dorsal profiles after identifying 16 triangles with conflicting normals. The revised binary passed check.py and the project validator. Inspected renders/reimport.jpg after clearing the source geometry and orphaned data, then loading the exported binary. The visor, paint wear, registration, cockpit lamps and ribbed engine covers survived export.

Rebuild with Blender 5.2 in background mode using build.py. Pass -- repaint all to regenerate the trim sheet with system Python, NumPy, Pillow and macOS Arial Narrow Bold. The default build uses the included trim images. Run python3 check.py to inspect the exported buffers.
