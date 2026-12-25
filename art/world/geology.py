from kit import *
import bmesh
from mathutils import noise
def regolith(seed,scale,center,m,tris,craters=True):
 rand=random.Random(seed)
 pits=[(Vector([rand.uniform(-1,1) for _ in range(3)]).normalized(),rand.uniform(.16,.44)) for i in range(14)]
 bm=bmesh.new();bmesh.ops.create_icosphere(bm,subdivisions=5 if craters or tris>900 else 4,radius=1)
 if craters:pits.append((Vector((rand.uniform(-.6,.6),-1,rand.uniform(.1,.75))).normalized(),rand.uniform(.34,.56)))
 offset=Vector((seed*.31,seed*.84,seed*.2))
 for v in bm.verts:
  u=v.co.normalized()
  r=1+.22*noise.noise(u*1.7+offset)+.12*noise.noise(u*4+offset)+.06*noise.noise(u*11+offset)
  if craters:
   for axis,size in pits:
    d=(axis-u).length/size
    if d<1.4:r+=size*(.155*exp(-((d-.91)/.19)**2)-.38*max(0,1-d*d))
  if craters:r+=.04*abs(noise.noise(u*18+offset))-.07*max(0,sin(u.z*13+u.x*5+seed))**6
  if not craters:r=min(r,.8/max(abs(u.z),.1),.92/max(abs(u.x),.1))
  v.co=Vector(center)+Vector([a*b*r for a,b in zip(u,scale)])
 me=bpy.data.meshes.new('raw');bm.to_mesh(me);bm.free()
 ob=bpy.data.objects.new('reduce',me);bpy.context.collection.objects.link(ob)
 mod=ob.modifiers.new('reduce','DECIMATE');mod.ratio=tris/len(me.polygons)
 obj=ob.evaluated_get(bpy.context.evaluated_depsgraph_get());out=obj.to_mesh()
 k=len(V);V.extend(v.co.copy() for v in out.vertices)
 for f in out.polygons:
  ids=[k+i for i in f.vertices]
  axis=max(range(3),key=lambda j:abs(f.normal[j]))
  face(ids,m,[(V[i][(axis+1)%3]*.92,V[i][(axis+2)%3]*.92) for i in ids],True)
 obj.to_mesh_clear();bpy.data.objects.remove(ob,do_unlink=True)
