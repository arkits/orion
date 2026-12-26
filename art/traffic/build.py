"""Blender -b --python build.py -- warden [final]"""
import bpy,bmesh,os,sys,json,subprocess,struct,random
from mathutils import Vector as V,Euler
from math import *
from collections import defaultdict
os.chdir(os.path.dirname(os.path.abspath(__file__)))
ship=sys.argv[sys.argv.index('--')+1];final='final' in sys.argv
out=os.path.abspath('../raw/'+ship)
subprocess.run(['/usr/bin/python3','paint.py',ship],check=True)
A='EMIT_ACCENT';W='EMIT_WHITE';E='EMIT_ENGINE';R='NAV_RED';G='NAV_GREEN';T='NAV_WHITE'
signal=dict(warden='4aa8ff',shuttle='ff8a3a',prospector='ffd23a',freighter='ff3b22')[ship]
def material(name,color='ffffff',strength=0):
 m=bpy.data.materials.new(name);m.use_nodes=True
 bs=m.node_tree.nodes.get('Principled BSDF');c=[(v/255)**2.2 for v in bytes.fromhex(color)]+[1]
 bs.inputs['Base Color'].default_value=c
 if strength:bs.inputs['Emission Color'].default_value=c;bs.inputs['Emission Strength'].default_value=strength
 return m
def skin():
 m=material(ship+' enamel');nt=m.node_tree;bs=nt.nodes.get('Principled BSDF');link=nt.links.new
 def tex(f):
  n=nt.nodes.new('ShaderNodeTexImage');n.image=bpy.data.images.load(os.path.abspath(f))
  if f.startswith(('orm','normal')):n.image.colorspace_settings.name='Non-Color'
  return n.outputs[0]
 link(tex('far.jpg' if lod else 'base.jpg'),bs.inputs['Base Color'])
 if not lod:
  n=nt.nodes.new('ShaderNodeNormalMap');link(tex('normal.png'),n.inputs[1]);link(n.outputs[0],bs.inputs['Normal'])
  n=nt.nodes.new('ShaderNodeSeparateColor');link(tex('orm.jpg'),n.inputs[0])
  link(n.outputs[1],bs.inputs['Roughness']);link(n.outputs[2],bs.inputs['Metallic'])
  group=bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree')
  group.interface.new_socket(name='Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
  node=nt.nodes.new('ShaderNodeGroup');node.node_tree=group;link(n.outputs[0],node.inputs[0])
 return m
def loft(rows,m,b=.035):
 n=len(rows[0]);l=n*(len(rows)-1)
 fs=[list(range(n)),list(range(l,l+n))]
 for k in range(0,l,n):
  for i in range(n):
   a=k+i;c=k+(i+1)%n;fs.append([a,c,c+n,a+n])
 groups[0 if lod else round(b,4)].append((sum(rows,[]),fs,m))
def pod(m,*sections,b=.045,r=.38):
 rows=[]
 for x,y,z,w,h in sections:
  d=min(w,h)*r
  rows.append([(x+i,y,z+j) for i,j in [(-w+d,h),(w-d,h),(w,h-d),(w,d-h),(w-d,-h),(d-w,-h),(-w,d-h),(-w,h-d)]])
 loft(rows,m,b)
def box(p,d,m,b=.025,rot=(0,0,0)):
 q=Euler(rot).to_matrix();x,y,z=[a*.5 for a in d]
 loft([[V(p)+q@V((i,j,k)) for i,j in [(-x,-y),(x,-y),(x,y),(-x,y)]] for k in [-z,z]],m,min(b,min(d)*.28))
def rod(a,c,r,m,n=16):
 q=(V(c)-V(a)).to_track_quat('Z','Y')
 if lod:n=min(n,8)
 loft([[V(p)+q@V((r*cos(t*tau/n),r*sin(t*tau/n),0)) for t in range(n)] for p in (a,c)],m,min(.045,r*.13,(V(a)-V(c)).length*.22))
def tube(x,y,z,r,h,m,n=24):rod((x,y-h/2,z),(x,y+h/2,z),r,m,n)
def drive(x,y,z,r,i):
 anchors['thruster_main_'+str(i)]=dict(pos=[x,z,-y],dir=[0,0,1],radius=round(r*.73,4))
 for d,h,w,m in [(1.45,2.28,1,3),(.29,.58,.96,4),(.19,.30,.8,3),(.035,.075,.73,E)]:
  tube(x,y+r*d,z,r*w,r*h,m,32)
 if lod:return
 for d,w in [(.5,1.02),(.74,1.055),(1.06,1.04),(1.26,1.04)]:tube(x,y+r*d,z,r*w,r*.105,5,32)
 for j in range(16):
  t=tau*j/16
  box((x+r*.965*cos(t),y+r*.3,z+r*.965*sin(t)),(r*.12,r*.59,r*.29),4 if j%4 else 5,r*.025,(0,-t,0))
  box((x+r*.59*cos(t),y+r*.045,z+r*.59*sin(t)),(r*.44,r*.08,r*.065),3,r*.013,(0,-t,0))
 tube(x,y+r*.05,z,r*.41,r*.12,3);tube(x,y+r*.001,z,r*.26,r*.05,E)
def assemble():
 mats={0:skin(),**{k:material(k,c,v) for k,c,v in [(A,signal,2),(W,'fff2d8',3),(E,'86cdff',5),(R,'ff1122',5),(G,'11ff77',5),(T,'ffffff',6)]}}
 for b,pieces in groups.items():
  vs=[];fs=[];tiles=[]
  for verts,faces,m in pieces:
   fs.extend([[len(vs)+i for i in f] for f in faces]);vs.extend(verts);tiles.extend([m]*len(faces))
  me=bpy.data.meshes.new('skin');me.from_pydata(vs,[],fs)
  obj=bpy.data.objects.new('body',me);bpy.context.collection.objects.link(obj)
  bm=bmesh.new();bm.from_mesh(me);bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces));bm.to_mesh(me);bm.free();me.update()
  uv=me.uv_layers.new().data;used=[]
  for f,t in zip(me.polygons,tiles):
   a=max(range(3),key=lambda i:abs(f.normal[i]));u,v=[(1,2),(0,2),(0,1)][a]
   if isinstance(t,tuple):t=t[a]
   if lod:t={A:2,R:1,G:8,W:0,T:0}.get(t,t)
   key=t if isinstance(t,str) else 0
   if key not in used:used.append(key);me.materials.append(mats[key])
   f.material_index=used.index(key)
   if key:continue
   pts=[vs[k] for k in f.vertices]
   l,h=[min(p[i] for p in pts) for i in [u,v]];w,d=max(p[u] for p in pts)-l,max(p[v] for p in pts)-h
   for k,p in zip(f.loop_indices,pts):
    x=(p[u]-l)/max(.00001,w);y=(p[v]-h)/max(.00001,d)
    if t in (10,11,13,14) and len(pts)==4:
     # Assign one UV corner per vertex on swept panels
     first=sorted(pts,key=lambda a:a[v])[:2]
     row=first if p in first else [a for a in pts if a not in first]
     y=float(p not in first);x=float(p[u]==max(a[u] for a in row))
    if f.normal[a]*[1,-1,1][a]<0:x=1-x
    if min(w,d)<.32 and t<10:x=.22+.56*x;y=.22+.56*y
    uv[k].uv=((t%4+.008+.984*x)/4,(3-t//4+.008+.984*y)/4)
  bpy.context.view_layer.objects.active=obj
  if b:
   mod=obj.modifiers.new('radius','BEVEL');mod.width=b;mod.segments=1;mod.limit_method='ANGLE';mod.angle_limit=.48;mod.harden_normals=True
   bpy.ops.object.modifier_apply(modifier=mod.name)
  obj.select_set(True)
 bpy.ops.object.join();obj=bpy.context.object;obj.name='hull'
 return obj
def bounds(obj):
 return [[f(p.co[i] for p in obj.data.vertices) for i in range(3)] for f in [min,max]]
for lod in [False,True]:
 bpy.ops.wm.read_factory_settings(use_empty=True);groups=defaultdict(list);anchors={};random.seed(73)
 exec(open(ship+'.py').read())
 if not lod:exec(open("contacts.py").read());check(groups)
 obj=assemble()
 lo,hi=bounds(obj)
 if not lod:
  ref=(lo,hi)
  with open(out+'.json','w') as f:json.dump(dict(id=ship,bounds=dict(min=[lo[0],lo[2],-hi[1]],max=[hi[0],hi[2],-lo[1]]),anchors=anchors),f,indent=2)
 else:
  for p in obj.data.vertices:
   for i in range(3):p.co[i]=ref[0][i]+(p.co[i]-lo[i])*(ref[1][i]-ref[0][i])/(hi[i]-lo[i])
 path=out+('_lod' if lod else '')+'.glb'
 bpy.ops.export_scene.gltf(filepath=path,export_yup=True,export_format='GLB',export_image_format='AUTO')
 with open(path,'rb') as f:
  f.seek(12);n=struct.unpack('<I',f.read(4))[0];f.seek(20);g=json.loads(f.read(n))
 ps=[p for m in g['meshes'] for p in m['primitives']]
 print('STATS',path,sum(g['accessors'][p['indices']]['count']//3 for p in ps),len(ps),os.stat(path).st_size,len(g['images']),flush=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene;sc.render.engine='CYCLES';sc.cycles.samples=4 if final else 2;sc.cycles.max_bounces=2;sc.cycles.use_denoising=True;sc.render.threads_mode='FIXED';sc.render.threads=5
sc.render.image_settings.file_format='JPEG';sc.render.image_settings.quality=94
sc.world=bpy.data.worlds.new('Sky');sc.world.use_nodes=True;sc.world.node_tree.nodes.get('Background').inputs[0].default_value=(.058,.076,.115,1)
def add(d,p):
 o=bpy.data.objects.new(d.name,d);sc.collection.objects.link(o);o.location=p;o.rotation_euler=(-V(p)).to_track_quat('-Z','Y').to_euler();return o
for p,e,c in [((-5,4,8),4.6,(1,.94,.87)),((3,-5,2),3,(.62,.78,1)),((2,1,-4),2,(.66,.79,1))]:
 d=bpy.data.lights.new('Sun','SUN');d.energy=e;d.color=c;d.angle=.16;add(d,p)
cam=bpy.data.cameras.new('inspection');cam.type='ORTHO';cam.clip_end=2000;sc.camera=o=add(cam,(1,2,1))
bpy.ops.import_scene.gltf(filepath=out+'.glb');full=bpy.context.object
def review(label,p,pair=False):
 q=V(p).to_track_quat('Z','Y');o.rotation_euler=q.to_euler()
 pts=[q.inverted()@v.co for v in full.data.vertices]
 l,h=[V([f(a[i] for a in pts) for i in range(3)]) for f in (min,max)]
 w=max((h.x-l.x)*1.11,(h.y-l.y)*1.22*(.74 if pair else 1.68))
 o.location=q@((l+h)/2+V((0,0,440)));cam.ortho_scale=w*(2 if pair else 1)
 if pair:
  bpy.ops.import_scene.gltf(filepath=out+'_lod.glb');far=bpy.context.object
  far.location=q@V((w/2,0,0));full.location=-far.location
 sc.render.resolution_x=1600 if final else 640;sc.render.resolution_y=900 if final else 360
 sc.render.filepath=os.path.abspath('renders/'+ship+'_'+label+'.jpg');bpy.ops.render.render(write_still=True)
for label,p in [('front',(-.81,1,.63)),('rear',(.72,-1,.45)),('side',(-1,0,.04)),('underside',(.53,1,-1)),('lod',(-.81,1,.63))]:review(label,p,label=='lod')
