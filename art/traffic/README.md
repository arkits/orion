# Orion traffic

Run `bash run.sh warden final` here, substituting the ship id. Omit `final` for quicker 640px reviews. Build one ship at a time because the Blender script uses shared intermediate maps. Blender creates both GLBs, then resets the scene and imports the exports for the five views. In the comparison view the LOD is on the right. The origin is an estimate based on the hull and drive distribution.

Run `python3 check.py warden shuttle prospector freighter` here. The repository validator also checks player equipment and walk areas that these exterior-only ships omit.

## Review notes

- Warden. The initial rear view showed little more than the drive centres, and the swept tail cropped the number. Moved the engine faces outward and remapped the graphic. Tail distortion persisted, so the number moved onto the wing and unit stripes replaced it. Corrected underside UV handedness and angled the vent slats with the sweep.
- Shuttle. The pressure vessel occluded the glazing and the side drives obscured the cabin band. Expanded the visor, lowered the engines and inset boarding doors into dark surrounds. The second roof read as a blank strip and the cockpit lacked framing. Added the fleet ID, cooling slots, window sills and side pillars.
- Prospector. Repeated registrations dominated the profile, and ore shared the armour finish. Substituted aft radiators and gave the load three granular mineral surfaces. Added exposed ram pairs and jaw teeth. The second belly and aft views still had broad empty stretches. Added supply lines, access ribs, exhaust louvers and a central lens to the mining head.
- Freighter. The first pass had a bare bow, solid roof and duplicate oversized aft number. Added a lit docking ring, spine catwalks, service ladder and grilled aft armour. The second pass lacked lower-deck lights and access, and some foredeck slats were buried. Raised the vent assembly, added gantry lights, service doors and underside supports. Checked surface intersections on all four source assemblies and repositioned disconnected details including four Shuttle roof slats.

The contact test in `contacts.py` uses Blender BVHs on the source parts before bevelling. It flags isolated groups for inspection, including completely buried parts. It cannot establish clearance or absence of coplanar faces after export.
