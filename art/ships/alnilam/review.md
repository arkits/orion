# ALNILAM review

1. The initial front framing cropped the cutter, the engine rings read as painted targets, and the row of pods hid the bottom of the registration. The pilot could barely see the handles. Hab lighting washed out the overhead sign. Raise the boards, recess the turbines, pull back the cameras, move the console, lower the sign and reduce interior fill. Match the ramp length to the jambs and bevel the foot clear of the landing plane.

2. Second pass revealed empty pilot pedestals and an unsupported pair of arm controls. The top registration looks vertically stretched, the cab roof is slab-like, and the bottom camera cuts the tool off. Add a mechanical sun visor with optical pods and a rooftop service hatch, dress the deck with control banks, and fit a lower bounce light. Move the foot plate further back from the ramp tip.

3. The third underside showed a collision between forward lift jets and struts, bland skid soles and a bare keel. The dashboard warning was oversized, the hab still felt like a showroom and the rails lacked mounts. Shift the forward jets, add sole tread, plumbing, handrail brackets, access covers, galley provisions and a restrained instrument badge. Finish with full-size views and a clean glTF import.

4. Checked the exported mesh against the sidecar by casting vertical rays through the walk rectangles. The central tread ended a few centimetres short of the declared ramp foot. Extend the threshold and add a hinge plate. The check treats the door nodes as open and also verifies the UV orientation of the three displays.

## Reproduction

Run from this folder on the build Mac with Blender, system Python with Pillow and NumPy, and the installed DIN Condensed Bold typeface. The atlas generator overwrites the four PNG intermediates on each build. Display content is supplied by the game.

```sh
VIEWS=front,rear,side,top,belly,pilot,hold,hab,bridge,rise SAMPLES=5 /Applications/Blender.app/Contents/MacOS/Blender -b -t 5 --python-exit-code 1 --python build.py
RELOAD=1 VIEWS=front,boarding /Applications/Blender.app/Contents/MacOS/Blender -b -t 5 --python-exit-code 1 --python build.py
python3 check_walk.py
node ../../../tools/validate-model.mjs ../../../public/models/alnilam
```
