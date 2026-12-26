"""Build with Blender -b --python art/frontier/build.py. Python3 needs Pillow and numpy."""
import bpy,bmesh,random,os,subprocess,tempfile,struct,json
from mathutils import Vector as V,Quaternion as Q
from math import *
from pathlib import Path
D=Path(__file__).resolve().parent
path=D.parent/'raw/frontier.glb'
bpy.ops.wm.read_factory_settings(use_empty=True)
tmp=tempfile.TemporaryDirectory(dir=D)
subprocess.run(['python3',str(D/'atlas.py'),tmp.name],check=True)
def material(name,c=None,power=1):
 m=bpy.data.materials.new(name);m.use_nodes=True
 t=m.node_tree;new=t.nodes.new;link=t.links.new
 bs=t.nodes.get('Principled BSDF').inputs
 if c:
  color=tuple((int(c[i:i+2],16)/255)**2.2 for i in (0,2,4))+(1,)
  bs[0].default_value=color;bs['Emission Color'].default_value=color;bs['Emission Strength'].default_value=power
 else:
  def img(f):
   a=new('ShaderNodeTexImage');a.image=bpy.data.images.load(str(Path(tmp.name)/(f+'.jpg')))
   if f!='B':a.image.colorspace_settings.name='Non-Color'
   return a.outputs[0]
  link(img('B'),bs[0])
  n=new('ShaderNodeNormalMap');link(img('N'),n.inputs[1]);link(n.outputs[0],bs['Normal'])
  s=new('ShaderNodeSeparateColor');link(img('O'),s.inputs[0]);link(s.outputs[1],bs['Roughness']);link(s.outputs[2],bs['Metallic'])
  group=bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree');group.interface.new_socket(name='Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
  g=new('ShaderNodeGroup');g.node_tree=group;link(s.outputs[0],g.inputs[0])
 return m
skin=material('Frontier')
A=material('EMIT_ACCENT','ff2418',.85)
E=material('EMIT_GATE','43e7ff',3)
W,B,G,O,H,T,S,L,R,F,C,U=range(12)
X,Y,Z=(1,0,0),(0,1,0),(0,0,1)
verts=[];faces=[];materials=[];uv=[];smooth=[]
rot=Q();offset=V()
def face(ids,m,st=None,soft=False):
 faces.append(ids);smooth.append(soft)
 if type(m)!=int:
  materials.append(m);m=0
 else:materials.append(skin)
 if st is None:
  a,b,c=[verts[j] for j in ids[:3]]
  u=(b-a).normalized();v=u.cross(c-a).cross(u).normalized()
  axes=[[verts[j].dot(d) for j in ids] for d in (u,v)]
  st=zip(*[[(x-min(row))/max(.000001,max(row)-min(row)) for x in row] for row in axes])
 for u,v in st:uv.extend(((m%4+.032+.936*u)/4,1-(m//4+.968-.936*v)/4))
def connectivity(name):
 from mathutils.bvhtree import BVHTree
 tree=BVHTree.FromPolygons(verts,faces,epsilon=.0001)
 links=list(range(len(verts)))
 def root(a):
  while a!=links[a]:a=links[a]
  return a
 for f in faces:
  for a in f:links[root(a)]=root(f[0])
 for i,j in tree.overlap(tree):links[root(faces[i][0])]=root(faces[j][0])
 groups={}
 for i,v in enumerate(verts):groups.setdefault(root(i),[]).append(v)
 if len(groups)>1:
  print('CHECK',name,len(groups),[(len(g),tuple(round(x,2) for x in sum(g,V())/len(g))) for g in sorted(groups.values(),key=len)[:15]])
def finish(name):
 connectivity(name)
 me=bpy.data.meshes.new(name)
 mid=(V(tuple(map(min,zip(*verts))))+V(tuple(map(max,zip(*verts)))))*.5
 me.from_pydata([v-mid for v in verts],[],faces);me.update()
 keys=list(dict.fromkeys(materials))
 for m in keys:me.materials.append(m)
 for f,m,s in zip(me.polygons,materials,smooth):f.material_index=keys.index(m);f.use_smooth=s
 me.uv_layers.new().data.foreach_set('uv',uv)
 ob=bpy.data.objects.new(name,me);bpy.context.collection.objects.link(ob)
 print('BUDGET',name,sum(len(f)-2 for f in faces),len(keys),tuple(round(v,2) for v in ob.dimensions),flush=True)
 for arr in (verts,faces,materials,smooth,uv):arr.clear()
def loft(rows,m,p=(0,0,0),q=Q(),soft=False,caps=True,capmat=None):
 k=len(verts);n=len(rows[0])
 for row in rows:verts.extend(offset+rot@(V(p)+q@V(v)) for v in row)
 def mat(i):return m[i] if type(m)==list else m
 if caps:face(list(range(k,k+n))[::-1],capmat if capmat is not None else mat(0))
 for j in range(len(rows)-1):
  for i in range(n):
   a=k+i;b=k+(i+1)%n
   face([a,b,b+n,a+n],mat(j),[(0,0),(1,0),(1,1),(0,1)],soft)
  k+=n
 if caps:face(list(range(k,k+n)),capmat if capmat is not None else mat(-1))
def rect(x,y,z,t):
 return [(u,v,z) for u,v in ([(-x,-y),(x,-y),(x,y),(-x,y)] if not t else [(-x+t,-y),(x-t,-y),(x,-y+t),(x,y-t),(x-t,y),(-x+t,y),(-x,y-t),(-x,-y+t)])]
def box(p,d,m,q=Q(),cut=.19):
 x,y,z=[a*.5 for a in d];t=min(x,y)*cut;b=min(t*.45,z*.32)
 loft([rect(x-s,y-s,h,t) for h,s in ([(-z,b),(-z+b,0),(z-b,0),(z,b)] if b else [(-z,0),(z,0)])],m,p,q)
def turn(p,profile,m,n=16,axis=Z,caps=True,capmat=None):
 loft([[(r*cos(i*tau/n),r*sin(i*tau/n),z) for i in range(n)] for z,r in profile],m,p,V(Z).rotation_difference(V(axis).normalized()),True,caps,capmat)
def rod(a,b,r,m=G,n=6):
 a=V(a);b=V(b);h=(b-a).length
 turn(a,[(0,r),(h,r)],m,n,b-a)
def wire(points,r,m,n=5):
 rows=[]
 for i,p in enumerate(points):
  q=(V(points[min(i+1,len(points)-1)])-V(points[max(i-1,0)])).to_track_quat('Z','Y')
  rows.append([V(p)+q@V((r*cos(a*tau/n),r*sin(a*tau/n),0)) for a in range(n)])
 loft(rows,m,soft=True)
random.seed(753)
rand=random.uniform
sign=(-1,1)
# Sixteen keystones. Work in tangential, longitudinal, radial coordinates.
for low in (False,True):
 for i in range(16):
  rot=Q(Y,i*pi/8)
  def sector(lo,hi,y,w,gap,m,b=0):
   rows=[]
   for z,s in ([(lo,b),(lo+b,0),(hi-b,0),(hi,b)] if b else [(lo,0),(hi,0)]):
    rows.append([(x,a+y,z) for x,a,z in rect(z*tan(pi/16)-gap-s,w-s,z,0)])
   loft(rows,m)
  joint=Q(Y,pi/16)
  loft([rect(.51-d,2.74-d,z,0) for z,d in ([(33.62,0),(38.32,0)] if low else [(33.62,.19),(33.81,0),(38.13,0),(38.32,.19)])],B,q=joint)
  sector(32.36,37.8,0,2.53,.018,G,0 if low else .29)
  sector(32,33.72,0,2.66,.74,E,0 if low else .16)
  if not low:
   sector(34,37.25,0,2.81,.63,B,.23)
   for s in sign:
    box((0,s*2.82,35.59),(8.3,2.42,.45),W,Q(X,pi/2),.42)
    for j in sign:
     # directional arrows on both approaches
     arrow=[(-1.64,.56),(0,-.91),(1.64,.56),(1.23,.97),(0,-.12),(-1.23,.97)]
     loft([[(x*r,y*r,z) for x,y in arrow] for r,z in [(1,-.22),(1,.13),(.9,.22)]],O,(j*5.1,s*2.85,35.61),Q(X,-s*pi/2)@Q(Z,pi if s==1 else 0))
    wire([(-7.3,s*1.7,37.48),(-4,s*1.7,38.21),(4,s*1.7,38.21),(7.3,s*1.7,37.48)],.19,B,4)
   box((0,0,38),(4.3,4.75,.99),O if i%4==0 else W)
  if i%4==0:
   box((0,0,38.5),(9,6.7,2.98),B,cut=0 if low else .42)
   if not low:
    for j in sign:
     turn((j*3.05,0,38.89),[(-3.5,1.08),(-3.38,1.22),(-2.8,1.03),(2.8,1.03),(3.38,1.22),(3.5,1.08)],[G,O,B,O,G],9,Y,capmat=B)
    box((0,0,39.4),(4.15,7,1.86),H)
 rot=Q();finish('gate_lod' if low else 'gate')
def nozzle(p,r,n=16,axis=(0,-1,0)):
 turn(p,[(a*r,b*r) for a,b in [(-.5,.69),(-.42,.8),(-.17,.8),(-.09,.69),(.8,.99),(.93,1),(1,.94),(1,.83),(.17,.44),(.11,.33)]],[G,B,G,C,G,W,G,B,C],n,axis)
def tear(p,w,length,m,q=Q(),bend=1):
 # Narrowing, folded strips with a shredded trailing edge
 rows=[]
 for z,t,y in [(0,1,0),(.38,1,.04),(.73,.83,.45),(1,rand(.22,.82),1)]:
  x=w*.5*t
  rows.append([(a+z*z*w*.15,b+y*bend,-z*length+(rand(-.22,.08)*length if z==1 else 0)) for a,b in [(-x,-.085),(-x,.085),(x,.085),(x,-.085)]])
 loft(rows,[m,C,G],p,q)
def burst():
 box((0,0,-1),(4,5,.24),B)
 for s in sign:
  box((s*1.91,0,0),(.21,5,2.15),O)
  box((0,s*2.36,0),(3.85,.32,2.25),C)
  box((0,s*2.53,0),(2.93,1.29,.14),H if s<0 else W,Q(X,pi/2))
  for t in sign:box((s*1.9,t*2.32,0),(.36,.47,2.4),W)
 for j in range(5):
  tear((-1.54+j*.77,-2.34,1.08),.75,rand(.69,4.12),O,Q(X,pi/2),rand(.5,1.64))
def girder(rows,r=.14):
 for a,b in zip(rows,rows[1:]):
  for i in range(3):
   rod(a[i],b[i],r,G,5);rod(a[i],a[i-1],r*.62,B,4);rod(a[i],b[i-1],r*.66,O,4)
def spine(y0,y1,x,z,rad,steps):
 girder([[(x+rad*cos(i*tau/3+.08*j)+.036*j*j,y0+(y1-y0)*j/steps,z+rad*sin(i*tau/3+.08*j)-.084*j*j) for i in range(3)] for j in range(steps+1)])
for aft in (False,True):
 rot=Q(Z,pi if aft else 0)
 # Box keel, inset angular bridge, broad thrust block
 def hull(rows,m):
  loft([rect(x,h,-y,t) for y,x,h,t in rows[::-1]],m[::-1],q=Q(X,pi/2))
 hull([(-12,8.4,5.7,2),(-11.6,8.9,6,2),(6,8.9,6,2),(7,9.8,6.7,2.6),(12,9.8,6.7,2.6),(16,8.6,5.7,2),(16.4,8.1,5.2,2)],[C,B,G,W,O,G])
 for y in (-11,-4,3,7.4,11.55):
  hull([(y-.51,8.98 if y<6 else 9.82,6.12 if y<6 else 6.78,2.12 if y<6 else 2.6),(y-.37,9.38 if y<6 else 10,6.51 if y<6 else 7,2.25),(y+.37,9.38 if y<6 else 10,6.51 if y<6 else 7,2.25),(y+.51,8.98 if y<6 else 9.82,6.12 if y<6 else 6.78,2.12)],[G,C if y<0 else B,G])
 for s in sign:
  for j,y in enumerate((-7.5,-.5,5.15,9.5)):
   w=[5.97,5.97,3.21,3.15][j]
   box((s*9.19,y,0),(w,7,1.48),[U,O,W,W][j],Q(Z,s*pi/2)@Q(X,pi/2))
   for k in sign:
    box((s*9.95,y+k*w*.39,0),(.21,.31,6.92),B)
    rod((s*8.08,y-w*.53,k*5.26),(s*8.08,y+w*.53,k*5.26),.38,G,10)
   for k in range(4):box((s*9.96,y,-2.48+.26*k),(.25,w*.61,.17),G)
  box((s*10,0,.7),(3.88,4.45,.2),T,Q(Z,s*pi/2)@Q(X,pi/2))
  for z in sign:
   for y in (-7.5,-.5):
    box((s*3.48,y,z*6.02),(6.39,5.83,.79),U if y< -5 else W,cut=.32)
    for k in sign:box((s*3.48+k*2.72,y,z*6.45),(.29,5.85,.32),G)
   rod((s*5.65,-13,z*6.13),(s*5.65,13,z*6.13),.41,O,10)
  box((s*8.38,10.18,5.39),(2.84,7.92,.97),G,Q(Y,s*.72))
  for j in range(8):
   y=6.8+j*.98
   box((s*8.76,y,5.83),(2.55,.65,.75),B,Q(Y,s*.72))
  for k in range(3):
   x=s*(1.3+k*2.45)
   for t in sign:tear((x,-11.64,t*5.76),2.4,rand(3.5,10),U,Q(X,-pi/2),-t*rand(1.2,5))
   tear((s*8.64,-11.74,k*2.48-2.46),2.38,rand(4,10),C,Q(Y,pi/2)@Q(X,-pi/2),-s*rand(1,4))
  # Armoured dorsal line and its attachment shoes
  for j in range(3):
   y=-8+j*5.65
   box((s*1.57,y,6.56),(2.52,5.54,.63),C if j==0 else G,cut=.31)
   box((s*1.57,y,6.91),(1.96,4.92,.26),B)
   for t in sign:
    rod((s*1.57+t*.5,y-2.72,7.09),(s*1.57+t*.5,y+2.72,7.09),.235,O if j==1 else G,10)
    box((s*1.57,y+t*2.09,7.08),(2.24,.43,.68),W if j else C)
  # Cable raceway with broken status luminaires at the collar
  for t in sign:
   box((s*8.2,-9.4,t*5.27),(1.63,4.12,.71),B,Q(Y,s*t*.81))
   box((s*8.46,-10.46,t*5.58),(.73,1.47,.22),A,Q(Y,s*t*.81))
  spine(-10,-21+s*1.5,s*5.4,3.7,.75,5)
  for j in range(8):
   x=s*rand(.5,7);z=rand(-4,4);l=rand(5,12)
   wire([(x+sin(k*.73+j)*k*.23,-11-l*k/10,z-.065*k*k+.6*sin(k*.68)) for k in range(11)],rand(.045,.16),O if j%4==0 else B)
 for j in range(4):
  z=-4.54+j*2.87
  for i in range(5):
   x=(i-2)*3.04;l=rand(1.8,6.9)
   box((x,-11.41-l/2,z),(3,l,.29),C,Q(X,rand(-.12,.12)))
   box((x,-12.12,z+1.21),(2.62,.5,2.21),B)
   if (i+j)%4==1:box((x,-12.4,z+1.97),(1.48,.12,.27),A)
   rod((x-1.48,-13.07,z),(x-1.48,-13.07,z+2.87),.17,G)
  for s in sign:rod((0,-13,z),(s*7.6,-13,z),.21,G)
 offset=rot@V((2,-14,-3.35));burst();offset=V()
 if aft:
  for s in sign:
   box((s*7.55,14,0),(8.8,7,12.4),B,cut=.45)
   for z in sign:
    box((s*7.55,14,z*5.8),(8.25,6,1.34),O)
    nozzle((s*7.55,18,z*2.94),2.86,24,Y)
   box((s*11.72,14,0),(5.65,8.74,.86),W,Q(Z,s*pi/2)@Q(X,pi/2))
  nozzle((0,17,0),3.61,28,Y)
  for x,z,r,y in [(0,0,3.61,17)]+[(s*7.55,t*2.94,2.86,18) for s in sign for t in sign]:
   for j in range(16):
    a=j*tau/16
    rod((x+.73*r*cos(a),y-.16*r,z+.73*r*sin(a)),(x+.99*r*cos(a),y+.87*r,z+.99*r*sin(a)),.115,G,6)
   turn((x,y,z),[(r*.52,r*.89),(r*.54,r*.96),(r*.63,r*.96),(r*.65,r*.94)],[G,O,G],24,Y,False)
 else:
  hull([(15,8.5,5.62,2),(17,8.17,5.47,2),(20.9,6.24,4.01,1.2),(21.24,5.78,3.62,1)],[G,W,B])
  # Recessed freight lift, flanked by shutter guides.
  for s in sign:
   box((s*2.33,21.24,0),(4.57,5.31,.38),G,Q(X,-pi/2),.28)
   box((s*2.31,21.43,0),(4.21,4.84,.21),W,Q(X,-pi/2),.21)
   box((s*4.49,21.61,0),(.62,4.82,.41),H,Q(X,-pi/2))
   for z in sign:
    box((s*2.35,21.58,z*1.82),(3.23,.21,.21),B)
    box((s*.66,21.57,z*.63),(.56,.37,.84),G)
  turn((0,21.45,0),[(0,1.31),(.21,1.41),(.37,1.33),(.42,1.04),(.43,.94),(.29,.83)],[B,G,O,G,B],24,Y)
  box((0,11,6.7),(13.4,9,3.85),B,cut=.54)
  box((0,12,8.53),(14.6,8.59,1.15),W,cut=.5)
  box((0,10.9,9.1),(7.9,6.12,.36),O,cut=.46)
  box((0,10.9,9.32),(4.44,4.65,.3),T,cut=.14)
  for i in range(-4,5):box((i*1.27,15.44,7.34),(1.17,.43,1.22),L,Q(X,-.17))
  for s in sign:
   for j in range(3):
    box((s*6.59,10.39+j*1.54,7.32),(.33,1.33,1.23),L)
   box((s*6.95,17.8,0),(3.84,7.9,6.92),O,cut=.6)
   for j in range(5):box((s*6.9,21.68,j*.75-1.5),(2.2,.39,.36),B)
   for j in range(3):
    x=s*(3+j*.64)
    rod((x,10,8.7),(x,10,11+j*1.36),.12,G)
    rod((x,10,10.89+j*1.36),(x,10,11.21+j*1.36),.17,A if j==2 else B)
 rot=Q();finish('wreck_aft' if aft else 'wreck_fore')
for i in range(6):
 tear((i*.83,0,0),.84,rand(2,5),U,bend=rand(-1,1))
box((2,0,-.48),(5.36,.39,.33),G)
finish('debris_0')
spine(-4,3,0,0,.98,6)
wire([(0,-4,-.81),(.5,-3,-1.45),(.82,-1,-2.59),(.52,.5,-2.63),(-.31,1.8,-3.84)],.087,B)
rod((0,-4,-.81),(-.5,-4,-.85),.16,G)
finish('debris_1')
burst();finish('debris_2')
nozzle((0,0,0),2.1,22)
for j in range(8):
 q=Q(Y,j*tau/8)
 rod(q@V((0,-1.67,2)),q@V((0,.48,1.44)),.085,G)
finish('debris_3')
box((0,0,0),(3.6,4.3,.23),T)
for s in sign:
 box((s*1.74,0,.04),(.18,4.4,.34),O)
 box((0,s*2.74,-.44),(3.47,1.74,.22),U,Q(X,-s*.59))
 for j in range(3):tear((j-1,s*3.22,-.84),1,rand(.45,.87),G,Q(X,s*pi/2),-.6)
finish('debris_4')
# Buoy
turn((0,0,0),[(-2.22,.32),(-2.12,.47),(-1.6,.5),(-1.5,.77),(-1.37,.84),(-.9,.84),(-.8,.77),(.91,.77),(1,.88),(1.38,.88),(1.54,.65),(1.74,.46),(1.8,.44)],[G,B,G,G,O,G,W,G,H,G,B,G],16)
turn((0,0,1.72),[(0,.34),(.55,.34),(.78,.16),(.8,.09)],A,16)
for s in sign:
 rod((0,0,.31),(3.34*s,0,.31),.143,G,10)
 for j in range(2):
  x=s*(1.6+1.29*j)
  box((x,.1,.31),(1.29,2.36,.19),G,Q(X,pi/2))
  box((x,.1,.31),(1.2,2.23,.23),S,Q(X,pi/2))
 rod((s*.43,0,-1.35),(s*.18,0,-3.56),.086,B)
 rod((s*.18,0,-3.53),(s*.18,0,-3.81),.105,O)
 rod((s*.45,0,1.51),(s*.83,0,3.19),.05,G)
for s in sign:
 for j in range(2):
  for t in sign:box((s*(1.6+1.29*j),-.036,.31+t*1.13),(1.21,.12,.092),W)
for i in range(6):
 rot=Q(Z,tau*i/6)
 box((0,-.75,0),(.35,.23,1.89),B)
 box((0,-.89,.31),(.17,.09,.81),A)
rot=Q();finish('beacon')
# Blunt return capsule with a recessed visor and four retrojets
turn((0,0,0),[(-1.6,.69),(-1.55,.92),(-1.45,1.02),(-1.17,1.09),(-1.1,1.08),(-.98,1.01),(-.78,1.01),(-.7,1.02),(.44,.91),(.6,.84),(1.28,.62),(1.51,.49),(1.6,.37)],[C,B,G,G,B,H,G,W,B,O,W,B],32,Y)
for s in sign:
 for t in sign:
  nozzle((s*.8,-1.18,t*.56),.256,12)
  rod((s*.89,-.99,t*.56),(s*.74,.36,t*.48),.113,G,8)
 box((s*.91,-.14,0),(.95,.82,.19),O,Q(Z,s*pi/2)@Q(X,pi/2),.49)
 box((s*.993,-.14,0),(.59,.29,.085),B,Q(Z,s*pi/2)@Q(X,pi/2))
 box((s*1.035,-.14,0),(.43,.115,.056),A,Q(Z,s*pi/2)@Q(X,pi/2))
for x,y,z,m in [(1.41,1.18,.811,B),(1.26,1,.886,G),(1.15,.91,.927,L)]:
 box((0,.27,z),(x,y,.16),m,Q(X,-.19),.57)
box((0,-.54,1.01),(.57,.15,.09),A)
for j in range(12):
 rot=Q(Y,j*pi/6)
 box((0,.99,.73),(.172,.45,.087),B,Q(X,-.315))
rot=Q()
turn((0,1.59,0),[(-.04,.3),(.02,.27),(.023,.21),(.028,.19)],[G,B,G],20,Y)
finish('pod')
# Fracture planes cut across irregular triangulated crust
for i,name in enumerate(['metal','ice','crystal','exotic',None,None,None,None]):
 glow=material('EMIT_ORE_'+name.upper(),['ffb45c','9fe7ff','d4ff3a','ff4fd8'][i],1.65) if name else None
 bm=bmesh.new();bmesh.ops.create_icosphere(bm,subdivisions=2,radius=1)
 bm.verts.index_update()
 if not name:
  # Split only a selection of edges, retaining sharp planes.
  bmesh.ops.subdivide_edges(bm,edges=random.sample(list(bm.edges),61),cuts=1)
  bmesh.ops.triangulate(bm,faces=list(bm.faces))
  bm.verts.index_update()
 for v in bm.verts:
  x,y,z=v.co*rand(.83,1.14)
  if name:
   z=min(z,.25+x*.23+rand(-.1,.09))
   verts.append(V((x+.16*y,y*.79,z*1.14))*.74)
  else:
   x,y,z=V((x,y,z)).normalized()*rand(.87,1.13)
   a=i-4
   x=min(x,[.55,1,.32,.83][a]+.23*y)
   y=max(y,[-.66,-.36,-1,-.54][a]-.4*z)
   z=min(z,[.17,.52,.64,.27][a]+x*[.63,-.45,.29,-.7][a]+.12*y)
   verts.append(V((x+.26*y,y*[.85,.68,1,.95][a],z*[.87,1.25,1.1,.75][a])))
 for f in bm.faces:
  ids=[v.index for v in f.verts];a,b,c=[verts[j] for j in ids]
  normal=(b-a).cross(c-a).normalized()
  fresh=normal.z>.61 if name else (normal.z>.52 or normal.x>.86 or normal.y<-.82)
  face(ids,(12+i if name else F) if fresh else R)
 bm.free()
 if name:
  count=[10,9,7,10][i]
  for j in range(count):
   a=j*2.4;r=.44*sqrt(j/count);h=rand(.64,.94)-r*.61;w=rand(.15,.25)
   q=Q(Z,a)@Q(Y,r*1.4)@Q(Z,j*.35)
   n=[4,5,6,4][i]
   loft([[(cos(k*tau/n)*w*b,sin(k*tau/n)*w*b*(.48 if i==1 else .85),z*h) for k in range(n)] for z,b in [(0,.75),(.51,1),(.6,1.02),(.81,.91),(1,[.78,.34,.12,.04][i])]], [12+i,glow,12+i,glow if j%3 else 12+i],(r*cos(a),r*sin(a),-.06+r*cos(a)*.19),q)
 finish('chunk_'+name if name else 'shard_'+str(i-4))
bpy.ops.export_scene.gltf(filepath=str(path),export_yup=True,export_image_format='AUTO',export_cameras=False,export_lights=False)
raw=path.read_bytes()
doc=json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
assert len(raw)<16000000 and len(doc['nodes'])==19
print('FILE',len(raw),[m['name'] for m in doc['materials']])
for node in doc['nodes']:
 ps=doc['meshes'][node['mesh']]['primitives']
 print('RESULT',node['name'],sum(doc['accessors'][p['indices']]['count']//3 for p in ps),len(ps))
 assert set(node)<= {'mesh','name'}
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(path))
objects=list(bpy.context.scene.objects)
scene=bpy.context.scene;scene.render.engine='CYCLES';scene.cycles.samples=3;scene.cycles.use_denoising=True;scene.cycles.max_bounces=2
scene.render.resolution_x=int(os.getenv('WIDTH','1600'));scene.render.resolution_y=int(scene.render.resolution_x*.625);scene.render.resolution_percentage=100
scene.render.image_settings.file_format='JPEG';scene.render.image_settings.quality=92
scene.world=bpy.data.worlds.new('Void');scene.world.color=(.069,.09,.14)
for direction,energy,col in [((.4,-.6,1),6,(1,.9,.78)),((-.5,.9,.4),4,(.48,.7,1)),((-.6,-.4,-1),1.6,(.55,.7,1))]:
 bpy.ops.object.light_add(type='SUN');o=bpy.context.object;o.rotation_euler=V(direction).to_track_quat('Z','Y').to_euler();o.data.energy=energy;o.data.color=col;o.data.angle=.14
bpy.ops.object.camera_add();cam=scene.camera=bpy.context.object
def review(tag,eye,items):
 q=V(eye).to_track_quat('Z','Y');cam.rotation_euler=q.to_euler();cam.location=q@V((0,0,300))
 cam.data.type='ORTHO';cam.data.ortho_scale=16;cam.data.clip_end=1000
 for o in objects:
  o.hide_render=o.name not in items
  if not o.hide_render:
   x,y,size,angle=items[o.name];o.location=q@V((x,y,0));o.scale=(size,)*3;o.rotation_mode='XYZ';o.rotation_euler=(0,0,angle)
 scene.render.filepath=str(D/'renders'/(tag+'.jpg'));bpy.ops.render.render(write_still=True)
review('approach',(0,-1,.03),dict(gate=(-3.95,0,.094,0),gate_lod=(3.95,0,.094,0)))
review('transit',(.33,-1,.29),dict(gate=(-3.05,0,.114,0),beacon=(4.52,2.2,.726,0),pod=(4.49,-2.75,1.52,2.82)))
review('salvage',(1,-1,.64),dict(wreck_fore=(-3.79,0,.176,0),wreck_aft=(3.71,0,.176,pi)))
review('drive',(.62,1,.45),dict(wreck_fore=(3.78,0,.17,0),wreck_aft=(-3.82,0,.17,pi)))
review('profile',(1,-.4,.48),dict(wreck_fore=(3.76,0,.145,0),wreck_aft=(-3.76,0,.145,-.14)))
review('drift',(.44,-1,.89),{'debris_'+str(i):p for i,p in enumerate([(-5.4,2.4,.83,0),(0,2.4,.62,-.69),(5,2.4,.81,0),(-3.62,-2.23,0.92,0),(3.42,-2.28,.74,1.19)])})
review('fracture',(.35,-1,1.14),{k:((i%4-1.5)*3.92,2.2-i//4*4.52,2.13 if i<4 else 1.53,.41*i) for i,k in enumerate(['chunk_metal','chunk_ice','chunk_crystal','chunk_exotic']+['shard_'+str(i) for i in range(4)])})
