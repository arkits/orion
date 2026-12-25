import bpy, os, sys,json,subprocess,random,tempfile
from math import *
from mathutils import Vector,Quaternion
from pathlib import Path
D=Path(__file__).resolve().parent
OUT=D.parents[1]/'public/models'
tmp=tempfile.TemporaryDirectory()
cache=Path(tmp.name)
lod='lod' in Path(sys.argv[sys.argv.index('--python')+1]).stem
stone=any('rocks.py' in s or 'minerals.py' in s for s in sys.argv)
random.seed(149)
bpy.ops.wm.read_factory_settings(use_empty=True)
if not lod:subprocess.run(['python3',str(D/'sheets.py'),str(cache),'stone' if stone else 'skin'],check=True)
mats={};colors={}
def rgb(s):return tuple((int(s[i:i+2],16)/255)**2.2 for i in (0,2,4))+(1,)
def mat(name,c,glow=0,tex=True):
 m=bpy.data.materials.new(name);m.use_nodes=True
 t=m.node_tree;n=t.nodes;link=t.links.new
 bs=n.get('Principled BSDF');inp=bs.inputs
 inp['Base Color'].default_value=rgb(c);inp['Metallic'].default_value=.5;inp['Roughness'].default_value=.43
 if glow:
  inp['Emission Color'].default_value=rgb(c);inp['Emission Strength'].default_value=glow
 def img(f,raw=False):
  q=n.new('ShaderNodeTexImage');q.image=bpy.data.images.load(str(cache/(f+'.png')),check_existing=True)
  if raw:q.image.colorspace_settings.name='Non-Color'
  return q.outputs[0]
 if tex and not lod:
  pre='stone' if stone else 'skin'
  colors[name]=rgb(c)
  mix=n.new('ShaderNodeMixRGB');mix.blend_type='MULTIPLY';mix.inputs[0].default_value=1;mix.inputs[2].default_value=rgb(c)
  link(img(pre+'B'),mix.inputs[1]);link(mix.outputs[0],inp['Base Color'])
  normal=n.new('ShaderNodeNormalMap');link(img(pre+'N',True),normal.inputs[1]);link(normal.outputs[0],inp['Normal'])
  sep=n.new('ShaderNodeSeparateColor');link(img(pre+'O',True),sep.inputs[0]);link(sep.outputs[1],inp['Roughness']);link(sep.outputs[2],inp['Metallic'])
  if not bpy.data.node_groups.get('glTF Material Output'):
   group=bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree');group.interface.new_socket(name='Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
  g=n.new('ShaderNodeGroup');g.node_tree=bpy.data.node_groups['glTF Material Output'];link(sep.outputs[0],g.inputs[0])
  if name=='City' and not stone:link(img('lights'),inp['Emission Color'])
 mats[name]=m
 return name
W=mat('Ceramic','f5edda');B=mat('Carbon','252733');G=mat('Steel','818798');O=mat('Rescue','ff5722')
L=mat('EMIT_WHITE','dbfaff',4,False);A=mat('EMIT_ACCENT','ff581c',3,False);C=mat('City','263544',2)
V=[];F=[];M=[];U=[];S=[]
def face(ids,m,uv=None,smooth=False):
 F.append(ids);M.append(m);S.append(smooth)
 if uv is None:
  a,b,c=[Vector(V[i]) for i in ids[:3]]
  x=(b-a).normalized();y=x.cross(c-a).normalized().cross(x)
  scale=64 if m==C else TILE
  uv=[((Vector(V[i])-a).dot(x)/scale,(Vector(V[i])-a).dot(y)/scale) for i in ids]
 U.extend(uv)
TILE=36
def mesh(name,parent=None):
 me=bpy.data.meshes.new(name);me.from_pydata(V,[],F);me.update()
 keys=list(dict.fromkeys(M))
 for k in keys:me.materials.append(mats[k])
 for f,m,s in zip(me.polygons,M,S):f.material_index=keys.index(m);f.use_smooth=s
 me.uv_layers.new().data.foreach_set('uv',[v for pair in U for v in pair])
 ob=bpy.data.objects.new(name,me);bpy.context.collection.objects.link(ob);ob.parent=parent
 for a in [V,F,M,U,S]:a.clear()
 return ob
def empty(name,p=(0,0,0),parent=None):
 o=bpy.data.objects.new(name,None);bpy.context.collection.objects.link(o);o.location=p;o.parent=parent;return o
def loft(p,loops,m,rot=0,smooth=False,cap=True):
 q=Quaternion((0,0,1),rot) if isinstance(rot,(float,int)) else rot
 n=len(loops[0]);k=len(V)
 for row in loops:V.extend(Vector(p)+q@Vector(v) for v in row)
 if cap:face(list(range(k,k+n))[::-1],m)
 u=0
 for j in range(len(loops)-1):
  for i in range(n):
   a=k+i;b=k+(i+1)%n
   w=(V[b]-V[a]).length/(64 if m==C else TILE);h=(V[a+n]-V[a]).length/(64 if m==C else TILE)
   face([a,b,b+n,a+n],m,[(u,0),(u+w,0),(u+w,h),(u,h)],smooth);u+=w
  k+=n
 if cap:face(list(range(k,k+n)),m)
def box(p,d,m=G,r=0,b=.09):
 x,y,z=[a/2 for a in d];t=0 if lod else min(x,y)*b
 def row(z,s):
  X=x-s;Y=y-s
  return [(a,c,z) for a,c in ([(-X,-Y),(X,-Y),(X,Y),(-X,Y)] if not t else [(-X+t,-Y),(X-t,-Y),(X,-Y+t),(X,Y-t),(X-t,Y),(-X+t,Y),(-X,Y-t),(-X,-Y+t)])]
 s=min(t*.6,z*.22)
 loft(p,[row(-z,s),row(-z+s,0),row(z-s,0),row(z,s)] if s else [row(-z,0),row(z,0)],m,r)
def cyl(p,r,h,m=G,n=24,axis=(0,0,1),top=None):
 if lod:n=min(n,32)
 t=r if top is None else top
 b=0 if lod or n<8 else min(r*.06,h*.13,t*.1)
 rows=[(r-b,-h/2),(r,-h/2+b),(t,h/2-b),(t-b,h/2)] if b else [(r,-h/2),(t,h/2)]
 loft(p,[[(a*cos(i*tau/n),a*sin(i*tau/n),z) for i in range(n)] for a,z in rows],m,Vector((0,0,1)).rotation_difference(Vector(axis).normalized()),n>=12)
def beam(a,b,r,m=G,n=8):
 a=Vector(a);b=Vector(b);cyl((a+b)/2,r,(b-a).length,m,n,b-a)
def ring(p,r,w,h,m,n=64,start=0,end=tau):
 k=len(V)
 for i in range(n+1):
  a=start+(end-start)*i/n
  for R,z in [(r,-h/2),(r,h/2),(r-w,h/2),(r-w,-h/2)]:V.append(Vector(p)+Vector((R*cos(a),R*sin(a),z)))
  if i:
   for j in range(4):
    u=k+j;v=k+(j+1)%4;face([u,u+4,v+4,v],m,smooth=j%2==0)
   k+=4
 if end-start<tau:
  face(list(range(k-4*n,k-4*n+4)),m);face(list(range(k,k+4))[::-1],m)
def label(s,p,size,m,flat=False,angle=0):
 if lod:return
 cu=bpy.data.curves.new('mark','FONT');cu.body=s;cu.align_x='CENTER';cu.align_y='CENTER';cu.size=size;cu.resolution_u=3
 cu.font=bpy.data.fonts.get('Arial Bold') or bpy.data.fonts.load('/System/Library/Fonts/Supplemental/Arial Bold.ttf')
 ob=bpy.data.objects.new('mark',cu);bpy.context.collection.objects.link(ob)
 bpy.context.view_layer.update();me=ob.to_mesh()
 q=Quaternion((0,0,1),angle)@Quaternion((1,0,0),0 if flat else pi/2)
 k=len(V);V.extend(Vector(p)+q@v.co for v in me.vertices)
 for f in me.polygons:face([k+i for i in f.vertices],m)
 ob.to_mesh_clear();bpy.data.objects.remove(ob,do_unlink=True)
def finish(name,views):
 path=str(OUT/(name+'.glb'))
 bpy.ops.export_scene.gltf(filepath=path,export_yup=True,export_image_format='AUTO',export_cameras=False,export_lights=False)
 # Explicit glTF factors preserve paint tint across Blender exporter versions.
 import struct
 raw=Path(path).read_bytes();end=20+struct.unpack_from('<I',raw,12)[0]
 doc=json.loads(raw[20:end])
 for m in doc['materials']:
  if m['name'] in colors:m['pbrMetallicRoughness']['baseColorFactor']=colors[m['name']]
 data=json.dumps(doc,separators=(',',':')).encode();data+=b' '*(-len(data)%4)
 Path(path).write_bytes(raw[:8]+struct.pack('<II',20+len(data)+len(raw)-end,len(data))+b'JSON'+data+raw[end:])
 bpy.ops.wm.read_factory_settings(use_empty=True)
 bpy.ops.import_scene.gltf(filepath=path)
 if name=="outpost":
  bpy.ops.mesh.primitive_plane_add(size=400,location=(0,0,-.005));floor=bpy.context.object;fm=bpy.data.materials.new("Studio");fm.use_nodes=True;fm.node_tree.nodes.get("Principled BSDF").inputs[0].default_value=(.057,.06,.07,1);floor.data.materials.append(fm)
 scene=bpy.context.scene;scene.render.engine='CYCLES';scene.cycles.samples=int(os.getenv('SAMPLES','3'));scene.cycles.use_denoising=True;scene.cycles.max_bounces=2
 scene.render.resolution_x=int(os.getenv('WIDTH','1600'));scene.render.resolution_y=int(scene.render.resolution_x*.625);scene.render.resolution_percentage=100
 scene.render.image_settings.file_format='JPEG';scene.render.image_settings.quality=92
 scene.world=bpy.data.worlds.new('Void');scene.world.color=(.14,.18,.26)
 for direction,energy,col in [((.4,-.6,1),6,(1,.9,.78)),((-.5,.9,.4),4,(.48,.7,1)),((-.6,-.4,-1),1.6,(.55,.7,1))]:
  bpy.ops.object.light_add(type='SUN');o=bpy.context.object;o.rotation_euler=Vector(direction).to_track_quat('Z','Y').to_euler();o.data.energy=energy;o.data.color=col;o.data.angle=.14
 bpy.ops.object.camera_add();cam=scene.camera=bpy.context.object
 for tag,eye,target,width in views:
  if callable(eye):eye=eye()
  cam.location=eye;cam.rotation_euler=(Vector(target)-Vector(eye)).to_track_quat('-Z','Y').to_euler()
  cam.data.type='ORTHO' if width>0 else 'PERSP';cam.data.ortho_scale=abs(width);cam.data.lens=abs(width);cam.data.clip_end=5000;cam.data.clip_start=.005
  scene.render.filepath=str((D.parent/('raider' if name.startswith('raider') else 'world')/'renders')/(name+'_'+tag+'.jpg'));bpy.ops.render.render(write_still=True)

def layout(positions,eye):
 def arrange():
  for name,pos in positions.items():
   obj=bpy.data.objects[name];obj.hide_render=pos is None
   if pos is not None:obj.location=pos
  return eye
 return arrange
def screen(p,w,h,name,c='1c9cac'):
 x,y,z=p;k=len(V)
 V.extend([(x-w/2,y,z-h/2),(x+w/2,y,z-h/2),(x+w/2,y,z+h/2),(x-w/2,y,z+h/2)])
 face([k,k+1,k+2,k+3],mat(name,c,1,False),[(0,0),(1,0),(1,1),(0,1)])
