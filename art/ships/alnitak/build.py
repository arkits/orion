"""ALNITAK / Zeta series assault ship. Run with Blender 5.2 -b -P build.py."""
import bpy,bmesh,os,sys,json,math,subprocess
from mathutils import Vector,Matrix
from math import pi,cos,sin,atan2,hypot
from pathlib import Path
root=Path(__file__).resolve().parent
os.chdir(root)
out=root.parents[2]/'public/models'
out.mkdir(exist_ok=True,parents=True)
Path('renders').mkdir(exist_ok=True)
args=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
draft='draft' in args
if not all(Path(n+'.png').exists() for n in ('paint','normal','orm','emit')) or 'repaint' in args:subprocess.run(['/usr/bin/python3','trims.py'],check=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene
def rgb(hex):
 return tuple((int(hex[j:j+2],16)/255)**2.2 for j in (0,2,4))+(1,)
materials={}
def mat(name,tint,power=0):
 m=bpy.data.materials.new(name);m.use_nodes=True
 m.use_backface_culling=False
 p=m.node_tree.nodes.get('Principled BSDF').inputs
 p['Base Color'].default_value=rgb(tint)
 if power:
  p['Emission Color'].default_value=rgb(tint);p['Emission Strength'].default_value=power
 if name=='GLASS':
  m.surface_render_method='BLENDED';p['Alpha'].default_value=.15;p['Roughness'].default_value=.16
 materials[name]=m
 return m
m=mat('Z01 ・ sintered composite','333438')
tree=m.node_tree;new=tree.nodes.new;link=tree.links.new
P=tree.nodes.get('Principled BSDF').inputs
def tex(name,data=False):
 n=new('ShaderNodeTexImage');n.image=bpy.data.images.load(str(root/(name+'.png')))
 if data:n.image.colorspace_settings.name='Non-Color'
 return n.outputs[0]
link(tex('paint'),P['Base Color']);link(tex('emit'),P['Emission Color']);P['Emission Strength'].default_value=1.8
normal=new('ShaderNodeNormalMap');link(tex('normal',True),normal.inputs['Color']);link(normal.outputs[0],P['Normal'])
sep=new('ShaderNodeSeparateColor');link(tex('orm',True),sep.inputs[0])
link(sep.outputs[1],P['Roughness']);link(sep.outputs[2],P['Metallic'])
ao=new('ShaderNodeGroup');ao.node_tree=bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree')
ao.node_tree.interface.new_socket(name='Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
link(sep.outputs[0],ao.inputs[0])
W='EMIT_WHITE';R='EMIT_ACCENT';G='GLASS';F='EMIT_ENGINE'
for name,c,p in [(G,'486272',0),(W,'ffefda',5),(R,'ff3b22',4),(F,'ff6438',7),('NAV_RED','ff1224',6),('NAV_GREEN','12ff85',6),('NAV_WHITE','ffffff',6)]:mat(name,c,p)
for n in ('LEFT','CENTER','RIGHT'):mat('SCREEN_'+n,'12242c',.45)
keys=list(materials)
def empty(n,parent=None,pos=(0,0,0)):
 o=bpy.data.objects.new(n,None);S.collection.objects.link(o);o.parent=parent;o.location=pos
 return o
hull=empty('hull');inside=empty('interior');gear=empty('gear')
group=hull
data={};lod=[];major=False
X=(1,0,0);Y=(0,1,0);Z=(0,0,1)
def add(v,f,t,b=.025):
 if major:lod.append((v,f,t))
 vv,ff,tt=data.setdefault((group,b),([],[],[]))
 base=len(vv);vv.extend(v);ff.extend([tuple(base+k for k in a) for a in f]);tt.extend([t]*len(f))
def solid(rings,t,b):
 n=len(rings[0]);k=len(rings)
 f=[tuple(range(n)),tuple(reversed(range(n*(k-1),n*k)))]
 for i in range(k-1):
  for j in range(n):
   a=i*n+j;c=i*n+(j+1)%n;f.append((a,a+n,c+n,c))
 add(sum(rings,[]),f,t,b)
def profile(x,y,z,w,h,r):
 r=min(w*.48,h*.48,r);a=x-w/2;c=x+w/2;d=z-h/2;e=z+h/2
 return [(i,y,j) for i,j in [(a+r,d),(c-r,d),(c,d+r),(c,e-r),(c-r,e),(a+r,e),(a,e-r),(a,d+r)]]
def loft(t,*rows,b=.055):solid([profile(*r) for r in rows],t,b)
def box(pos,d,t=0,b=.025,rot=None):
 rings=[]
 for j in [-1,1]:
  row=[]
  for i,k in [(-1,-1),(1,-1),(1,1),(-1,1)]:
   v=Vector((i*d[0]/2,j*d[1]/2,k*d[2]/2))
   row.append(tuple(Vector(pos)+(rot@v if rot is not None else v)))
  rings.append(row)
 solid(rings,t,min(b,min(d)*.4))
def beam(a,c,w,h,t=0,b=.018):
 u=Vector(c)-Vector(a)
 box((Vector(a)+Vector(c))/2,(w,u.length,h),t,b,u.to_track_quat('Y','Z').to_matrix())
def tube(a,c,r,t=2,n=16,r2=None,b=.008):
 u=Vector(c)-Vector(a);rot=u.to_track_quat('Y','Z').to_matrix()
 solid([[tuple(Vector(p)+rot@Vector((q*cos(i*2*pi/n),0,q*sin(i*2*pi/n)))) for i in range(n)] for p,q in [(a,r),(c,r if r2==None else r2)]],t,b)
def quad(p,u,v,t):
 add([tuple(Vector(p)+Vector(u)*i+Vector(v)*j) for i,j in [(-.5,-.5),(.5,-.5),(.5,.5),(-.5,.5)]],[(0,1,2,3)],t,0)
def badge(p,w,h,t):quad(p,(-w,0,0),(0,-h,0),t)
A={}
def anchor(n,x,y,z,**kw):A[n]=dict(pos=[x,z,-y],**kw)
front=[0,0,-1]
sides=(-1,1)
# Continuous armoured pressure vessel and hollow stern.
major=True
box((0,4.45,-1.32),(6.6,20.1,.84),1,.12)
box((0,1.2,2.27),(6.55,21.6,.6),0,.12)
box((0,-12.28,2.23),(5.55,5.65,.58),1,.12)
loft(1,(0,11.8,-.88,6.5,1.7,.4),(0,15.6,-1.24,5.65,1.05,.4),(0,16.3,-1.35,4.5,.56,.16))
for s in sides:
 box((s*2.98,2.3,.42),(.66,19.55,3.64),1,.1)
 box((s*2.03,-10.24,.13),(1.86,9.34,3.85),0,.12)
 box((s*1.95,-5.93,.46),(1.65,.5,3.1),1)
 # Long cheek armour and floating armour belts
 loft(0,(3.85*s,2.2,.15,1.55,3,.46),(5.25*s,7,.02,5.5,4.6,.88),(5.1*s,14,.04,5.4,4.05,.74),(4.35*s,17,-.27,3.28,2.62,.55))
 loft(1,(4.3*s,4,.28,2.5,3.85,.65),(5.75*s,9,.25,5.8,3.87,.68),(5.62*s,14.42,.05,5.4,3.48,.68),(5.15*s,16.5,-.24,4.12,2.19,.5))
 loft(3 if s<0 else 4,(4.44*s,4.65,2,2.16,.79,.23),(5.58*s,8.35,2.1,4.94,1.18,.36),(5.57*s,13.05,1.93,4.88,1.14,.38),(5.08*s,15.7,1.29,3.85,.7,.23))
 loft(1,(5.2*s,13.32,1.73,3.98,.86,.24),(4.42*s,16.94,.89,3.36,.72,.21))
 loft(3,(5.44*s,6,-1.73,4.25,1.16,.3),(5.63*s,13.67,-1.78,4.92,.95,.31),(4.66*s,16.64,-1.3,3.7,.64,.2))
 loft(0,(7.7*s,7.32,.06,1.8,2.88,.45),(8.08*s,11.9,.04,2.04,3.26,.45),(7.53*s,14.88,-.14,1.6,1.96,.3))
 # Anhedral gun deck
 loft(1,(6*s,-7,.1,4,1.6,.48),(8.35*s,-4,-.16,9.45,1.68,.48),(8.39*s,.35,-.28,9.24,1.42,.38),(6.2*s,3,-.21,4.6,.8,.25))
 for k in range(2):
  x=s*(10.54+2*k);z=-.48-k*.62
  loft(0,(x,-5,z,1.42,1.52,.43),(x,1.5,z,1.58,1.47,.42),(x,4.4-k,z,1.03,1.08,.28))
  tube((x,3-k,z),(x,11.8-1.7*k,z),.36,1,16,.26)
  anchor('gun_'+str(2*(s>0)+k),x,11.86-1.7*k,z,dir=front)
  # Engine booms
  x=s*(5.07+4.44*k);y=-17+3.18*k;z=.1+k*.54
  loft(1,(x,y+1,z,3.45,3.38,.9),(x,y+4,z,4.45,4.38,1.14),(x,y+9.6,z,3.86,3.84,.85),(x,y+12.9,z,2.85,2.46,.61))
  loft(0,(x,y+2.2,z,4.26,4.12,1.13),(x,y+4.35,z,4.54,4.66,1.28),(x,y+7.9,z,4.35,4.46,1.1))
  loft(3 if k==0 else 0,(x,y+8.08,z,4.26,4.32,1.18),(x,y+10,z,4.08,4.07,1.04),(x,y+12.42,z,3.38,3.17,.83))
  tube((x,y,z),(x,y+2.56,z),1.93,2,24,1.74)
  tube((x,y-.02,z),(x,y-.05,z),1.37,F,24)
  anchor('thruster_main_'+str(2*(s>0)+k),x,y-.08,z,dir=[0,0,1],radius=1.38)
major=False
# Heat sinks, exposed bypass lines, recoil buffers and missile cells
for s in sides:
 for k in range(2):
  x=s*(5.07+4.44*k);y=-17+3.18*k;z=.1+k*.54
  for d,r,l,t in [(1.62,2,.55,1),(1.31,1.96,.27,5),(.32,1.97,.36,0),(-.08,1.86,.24,1),(-.11,1.56,.03,2),(-.135,1.49,.035,1),(-.16,1.28,.035,F),(-.19,.95,.04,1),(-.22,.76,.05,F),(-.28,.46,.08,5),(-.32,.36,.04,1)]:
   tube((x,y+d,z),(x,y+d+l,z),r,t,32)
  for i in range(24):
   a=i*pi/12
   box((x+1.86*sin(a),y+.54,z+1.86*cos(a)),(.39,1.52,.24),0,.025,Matrix.Rotation(a,3,'Y'))
   box((x+1.39*sin(a),y-.16,z+1.39*cos(a)),(.09,.08,.23),2,.008,Matrix.Rotation(a,3,'Y'))
  for j in sides:
   box((x+j*2.16,y+6,z),(.29,3.53,1.88),1,.06)
   box((x+j*2.32,y+6,z),(.07,3.07,1.38),6)
   for a in range(4):box((x+j*2.38,y+5+a*.65,z),(.13,.13,1.68),2)
  box((x,y+6,z+2.31),(2.11,3.64,.24),1,.04)
  box((x,y+6,z+2.44),(1.78,3.27,.07),6)
  for i in range(8):box((x,y+4.7+i*.37,z+2.51),(1.97,.19,.17),0,.022,Matrix.Rotation(.36,3,'X'))
  box((x,y+12.46,z),(2.12,.15,1.91),6)
  for i in sides:box((x+i*.85,y+12.55,z),(.06,.04,1.6),R)
  box((x,y+8,z+1.95),(1.82,.44,.65),4 if k==0 else 3)
  if k:box((x+s*2.13,y+8.4,z),(.21,.46,.37),'NAV_GREEN' if s>0 else 'NAV_RED')
  box((x,y+7.2,z-2.17),(2.06,2.11,.45),1)
  for a,r,t in [(2.44,.99,2),(2.51,.82,1),(2.53,.65,6)]:tube((x,y+7.2,z-2.34),(x,y+7.2,z-a),r,t,24)
  anchor('thruster_vtol_'+str(2*(s>0)+k),x,y+7.2,z-2.56,dir=[0,-1,0],radius=.65)
  x=s*(10.54+2*k);z=-.48-k*.62;end=11.8-1.7*k
  for a,c,r,t in [(3.92-k,5.21-k,.56,2),(5.21-k,6.7-k,.49,0),(end-1.82,end-.48,.49,0),(end-.48,end-.32,.5,4),(end-.32,end,.51,2),(end,end+.02,.42,1),(end+.02,end+.03,.24,6)]:
   tube((x,a,z),(x,c,z),r,t)
  for j in range(7):tube((x,4.05-k+j*.15,z),(x,4.13-k+j*.15,z),.58,1)
  for j in sides:
   tube((x+j*.39,2,z),(x+j*.39,7-k,z),.1,2,10)
   box((x+j*.47,end-1.1,z),(.09,1.11,.23),6)
  box((x,1-k,z+.77),(.96,3.2,.27),3 if not k else 4)
  x=s*(8.48+k*.89)
  box((x,1,-.8),(.91,4.3,1.2),0)
  tube((x,3.1,-.79),(x,3.43,-.79),.424,2)
  tube((x,3.43,-.79),(x,3.69,-.79),.34,1,16,.14)
  anchor('missile_'+str(2*(s>0)+k),x,3.74,-.79,dir=front)
 # Face
 box((s*4.35,17.02,-.22),(2.36,.18,1.17),1,.056)
 box((s*4.35,17.12,-.35),(2.14,.06,.64),6)
 for j in range(3):box((s*(3.61+j*.44),17.13,.135),(.35,.06,.11),W)
 anchor('headlight_'+str(int(s>0)),s*4.1,17.2,.16,dir=front)
 box((s*8.99,11.55,.03),(.29,2.72,1.84),1)
 box((s*9.15,11.55,.03),(.08,2.53,1.56),6)
 for j in range(6):box((s*9.21,10.55+j*.39,.04),(.15,.14,1.67),2,.02,Matrix.Rotation(-.3,3,'X'))
 if s<0:quad((s*5.57,10.8,2.609),(-3.41,0,0),(0,-3.12,.113),9 if s<0 else 10)
 for i in range(4):
  x=s*(3.55+i*.43)
  tube((x,-4.7,1.18),(x,4.67+i*.5,1.18),.184,[5,2,0,5][i])
  for y in (-4,-1,1.7,3.2):tube((x,y,1.18),(x,y+.22,1.18),.215,1)
 for i in range(5):
  y=-3+i*1.47
  beam((s*3.1,y,1.87),(s*6.8,y-1.47,.55),.43,.48,0)
  beam((s*3.2,y,-1.23),(s*6.49,y-1.47,.08),.38,.43,2)
  box((s*3.41,y,.05),(.41,1.28,1.34),6)
 for i in range(3):
  x=s*(5.74+i*.3)
  tube((x,-4,.92),(x,3,.92),.124,2 if i else 4)
  beam((x,3,.92),(x,5,.12),.23,.23,0)
 box((s*7.95,-1,.74),(1.57,4,.59),0)
 box((s*7.95,-1,1.06),(1.28,3.53,.09),6)
 # telescopic undercarriage
 for k in range(2):
  x=s*(4.4+1.06*k);y=10-19*k;z=-1.62
  group=empty('gear_'+str(2*(s>0)+k),gear,(x,y,z))
  box((x,y,z-.54),(1.75,2.36,.6),1,.075)
  for j in sides:
   a=x+.36*j
   tube((a,y,z-.4),(a,y,-3.63),.26,0)
   tube((a,y,-3.58),(a,y,-4.59),.18,2)
   tube((a,y,-3.32),(a,y,-3.59),.29,4)
   beam((a,y+1,-2.25),(a,y,-4.4),.21,.25,2)
   tube((a-.28,y,-4.54),(a+.28,y,-4.54),.28,0)
  box((x,y,-4.84),(1.68,2.44,.32),1,.077)
  box((x,y,-4.64),(1.45,2.2,.19),2)
  badge((x,y+.86,-4.538),1.26,.35,11)
  group=hull
# Windshield
quad((0,13.75,.86),(5.48,0,0),(0,-3.5,2.42),G)
for s in sides:
 beam((2.71*s,12,2.07),(2.71*s,15.5,-.35),.21,.23,1)
 quad((2.71*s,13.75,.47),(0,3.5,-1.51),(0,0,1.06),G)
beam((-2.76,12,2.04),(2.76,12,2.04),.24,.24,1)
beam((-2.76,15.5,-.31),(2.76,15.5,-.31),.28,.28,1)
box((0,15.01,-.659),(5.53,1.27,.59),1,.06)
for s in sides:
 beam((s*2.47,12,-.33),(s*2.47,15.52,-.41),.51,.48,0)
for i in range(7):
 y=10.46-i*3.04
 box((0,y,2.6),(5.23,2.99,.19),0 if i!=2 else 3)
 for s in sides:box((s*2.81,y,2.61),(.41,2.98,.28),1)
box((0,4.38,2.73),(2.84,2.74,.14),1)
for r,z,t in [(1.22,2.87,2),(1.09,2.91,1),(.96,2.98,0)]:
 tube((0,4.38,2.76),(0,4.38,z),r,t,32)
for s in sides:
 box((s*.54,4.38,3),(.151,1.07,.08),2)
 box((s*6.48,-.51,.504),(.57,7.24,.67),0)
 for i in range(5):
  box((s*6.47,-4.44+i*1.47,.692),(.74,.61,.45),1)

box((0,-11.88,2.57),(4.66,5.76,.26),0)
badge((0,-12,2.707),3.6,3.48,15)
box((0,-15.18,2.17),(5.64,.34,.62),1)
box((0,-15.37,2.21),(.6,.08,.11),'NAV_WHITE')
# Dorsal coolant matrix and recessed sensor blister
loft(1,(0,-10,2.62,3.6,.36,.15),(0,-8.21,2.98,4.22,1.04,.37),(0,-1.1,2.96,3.86,.91,.28),(0,2.64,2.62,2.38,.31,.14),b=.009)
for s in sides:
 box((s*1.11,-4.64,3.48),(1.24,6.86,.16),6)
 for i in range(12):
  box((s*1.11,-7.69+i*.54,3.61),(1.27,.27,.17),0,.03,Matrix.Rotation(-.39,3,'X'))
 for j in range(2):
  x=s*(2.27+.34*j)
  tube((x,-9,2.72),(x,1.4,2.72),.135,5 if j else 2)
  for y in (-8,-5,-2,.3):tube((x,y,2.72),(x,y+.24,2.72),.162,1)
 loft(0,(s*2.28,5.71,2.67,.89,.23,.091),(s*2.28,8.96,2.8,1.12,.71,.182),(s*2.29,11.97,2.49,1.06,.48,.17),b=.009)
 box((s*2.29,12,2.47),(.76,.07,.21),6)
 box((s*2.29,12.05,2.49),(.53,.041,.039),R)
box((0,-4.5,3.52),(.65,7.48,.31),0)
for y in (-7.85,-7.44,-7.03):box((0,y,3.697),(.68,.19,.046),4)
box((0,-15.2,.48),(5.57,.64,2.75),0,.08)
box((0,-15.56,.48),(4.86,.14,2.13),1,.07)
for s in sides:
 box((1.71*s,-15.66,.49),(1.16,.07,1.79),6)
 box((1.71*s,-15.72,.85),(1.09,.057,.098),R)
quad((0,-15.64,.49),(1.89,0,0),(0,0,1.56),8)
for i in range(6):
 y=-3.91+3.13*i
 box((0,y,-1.817),(4.26,3.07,.22),0 if i%3 else 1,.047)
 for s in sides:
  box((2.55*s,y,-1.83),(.64,2.83,.32),2 if i==4 else 0)
  box((2.55*s,y,-2.006),(.49,2.44,.057),6)
  box((1.74*s,y,-1.98),(.29,2.86,.17),1)
for y in [-2.4,6.86]:
 for r,z,t in [(1.42,-2.051,1),(1.27,-2.11,2),(1.14,-2.18,0),(.91,-2.207,6)]:
  tube((0,y,-1.87),(0,y,z),r,t,32)
# ramp
angle=atan2(4.1,9);length=hypot(9,4.1)
group=empty('ramp',None,(0,-5.6,-.9))
def rampbox(x,d,z,w,l,h,t):
 box((x,-5.6-d*cos(angle)-z*sin(angle),-.9-d*sin(angle)+z*cos(angle)),(w,l,h),t,.013,Matrix.Rotation(angle,3,'X'))
rampbox(0,length/2-.22,-.108,2.18,length-.44,.18,1)
for i in range(20):
 d=(i+.5)*length/20
 rampbox(0,d,-.018,1.84,.479 if i<19 else .348,.036,7)
 for s in sides:rampbox(s*.984,d,-.004,.096,.453 if i<19 else .36,.04,W if i%4==0 else 2)
loft(2,(0,-14.6,-4.994,2.18,.012,.004),(0,-14.16,-4.886,2.18,.189,.021),b=.002)
anchor('rampFoot',0,-14.6,-5)
group=inside
# Pressure shell lining
for i in range(18):
 y=-5.1+i
 for x,w in [(-1.81,1.58),(0,1.98),(1.81,1.58)]:
  box((x,y,-.932),(w,.978,.082),7 if x==0 else 0,.009)
 for s in sides:
  box((1.03*s,y,-.89),(.044,.94,.018),3,.004)
  box((s*2.64,y,.55),(.13,.992,2.81),0)
  box((s*2.39,y,1.69),(.46,.982,.45),1,.04,Matrix.Rotation(.785,3,'Y'))
for i in range(14):
 y=-14+i*1.92
 box((0,y,1.948),(2.17,1.9,.1),0)
 for s in sides:
  box((.74*s,y,1.866),(.213,1.71,.099),1)
  box((.74*s,y,1.809),(.124,1.55,.028),W)
  if y>-5.6:
   for a in range(3):tube((s*(1.32+.24*a),y-.97,1.78),(s*(1.32+.24*a),min(11.87,y+.97),1.78),.093,[2,5,1][a],12)
  else:
   box((s*1.06,y,.54),(.12,.19,2.84),2)
   box((s*.99,y,.4),(.06,.13,.49),R)
doors={}
for i,y in enumerate([-.7,6.8]):
 for s in sides:
  box((1.76*s,y,.48),(1.96,.38,2.99),0)
  box((.86*s,y,.32),(.24,.53,2.5),2)
  for j in sides:
   box((s*.854,y+j*.272,.54),(.084,.03,1.46),W)
   box((s*1.18,y+j*.213,.45),(.34,.07,.55),1)
   box((s*1.18,y+j*.26,.45),(.16,.034,.21),R)
 box((0,y,1.677),(2,.48,.56),1)
 for j in sides:quad((0,y+j*.251,1.637),(-j*1.03,0,0),(0,0,.34),12+i)
 name='door_'+str(i);doors[name]=dict(slide=[1.62,0,0],pos=[0,.29,-y])
 group=empty(name,None,(0,y,.26))
 box((0,y,.249),(1.57,.151,2.284),1)
 for j in sides:
  for a in range(3):box((0,y+j*.092,-.43+.726*a),(1.33,.059,.677),0 if a!=1 else 3)
  quad((0,y+j*.126,-.51),(1.26,0,0),(0,0,.22),11)
 group=inside
# Armoury: pressure suits and long guns
for i in range(4):
 y=-4.85+i*1.04
 box((-2.14,y,.31),(.87,1.01,2.33),2,.056)
 box((-1.69,y,.29),(.084,.918,2.14),0,.042)
 for a in (-.48,1):box((-1.64,y,a),(.038,.68,.38),6)
 box((-1.626,y-.29,.31),(.085,.099,.43),2)
 box((-1.632,y+.18,.62),(.05,.23,.055),R)
 box((2.27,y,.33),(.68,1.01,2.47),1)
 for a in (-.39,.38,1.21):box((1.8,y,a),(.36,1,.12),2)
 for j in sides:
  u=y+j*.23
  box((1.69,u,-.31),(.16,.21,.64),0)
  box((1.68,u,.19),(.18,.27,.62),2)
  box((1.68,u,.61),(.14,.19,.38),1)
  box((1.66,u+.16,.16),(.16,.23,.18),1)
  beam((1.68,u-.1,.2),(1.68,u-.22,-.08),.1,.09,1)
  tube((1.68,u,.68),(1.68,u,1.26),.055,2,10)
  tube((1.68,u,1.1),(1.68,u,1.27),.077,1,10)
  box((1.577,u,.29),(.061,.162,.158),1)
  box((1.54,u,.29),(.023,.099,.036),4)
  for a in range(4):box((1.598,u,.51+a*.055),(.032,.14,.023),2)
 box((1.57,y,1.18),(.041,.87,.03),W)
 box((-1.626,y,.16),(.03,.52,.041),3)
# Berths
for y in (.27,5.81):
 for s in sides:
  box((s*1.9,y,.44),(1.4,1.45,2.74),0)
  box((s*1.18,y,.44),(.12,1.2,2.34),6)
  for a in range(3):tube((s*1.06,y-.45+.35*a,-.84),(s*1.06,y-.45+.35*a,1.75),.085,5 if a==0 else 2)
for y in (1.66,4.48):box((-1.99,y,.38),(1.27,.16,2.65),2)
for z in (-.64,.51):
 box((-1.97,3.06,z),(1.27,2.78,.16),1)
 box((-1.98,3.06,z+.147),(1.13,2.55,.17),3,.061)
 box((-1.98,4.02,z+.28),(.86,.52,.16),3,.072)
 box((-1.96,2.39,z+.27),(1.14,1.2,.112),0,.04)
 box((-1.96,2.04,z+.34),(1.154,.19,.044),4)
 box((-2.43,3.06,z+.93),(.14,2.41,.066),W)
 tube((-1.35,1.75,z+.4),(-1.35,2.8,z+.4),.031)
 tube((-1.35,2.8,z+.4),(-1.35,2.8,z),.031)
anchor('bed',-1.98,3.06,-.4)
# Containment cell
for y in (1.41,4.69):box((1.98,y,.43),(1.27,.19,2.63),1)
for z in (-.64,1.49):box((1.98,3.05,z),(1.32,3.28,.46),0)
quad((1.33,3.05,.43),(0,-3.23,0),(0,0,1.76),G)
quad((1.31,3.05,1.46),(0,-1.42,0),(0,0,.35),14)
tube((1.99,3.05,-.53),(1.99,3.05,1.39),.36,R,32)
for i in range(10):
 z=-.41+i*.18
 tube((1.99,3.05,z),(1.99,3.05,z+.098),.49,2 if i%3 else 1,24)
for y in (1.73,2.23,3.87,4.37):
 tube((1.94,y,-.6),(1.94,y,1.48),.138,5)
 for z in (-.27,1.11):tube((1.94,y,z),(1.94,y,z+.21),.183,2)
# Flight stations
for x,y in [(0,11.48),(-1.64,8.36)]:
 tube((x,y,-.9),(x,y,-.48),.28,2)
 box((x,y,-.51),(.71,.72,.16),1,.051)
 box((x,y,-.424),(.62,.61,.098),0,.04)
 box((x,y-.35,.13),(.68,.22,1.23),1,.073)
 box((x,y-.303,.762),(.46,.25,.36),0,.065)
 for s in sides:
  box((x+s*.287,y-.224,.18),(.1,.12,1.04),4)
  box((x+s*.41,y+.19,-.204),(.171,.89,.38),0)
  tube((x+s*.41,y+.44,-.04),(x+s*.41,y+.495,.144),.044,2)
  box((x+s*.41,y+.5,.152),(.111,.137,.166),1,.023)
  box((x+s*.41,y+.5,.241),(.065,.054,.022),R)
box((-1.64,9.32,-.24),(1.19,.45,1.24),1)
box((-1.64,9.084,.11),(1,.041,.42),6)
for i in range(10):
 box((-2.09+i*.099,9.04,.364),(.079,.054,.036),R if i%4==1 else 2)
for s in sides:
 box((s*2.38,11.89,.64),(.43,.24,2.66),0,.068)
 beam((s*2.43,11.87,1.06),(s*1.77,11.87,1.9),.23,.24,2)
 box((s*1.7,11.9,1.771),(1.09,.31,.34),1)
 box((s*1.7,11.72,1.762),(.71,.05,.051),W)
 box((s*2.54,10.31,.85),(.17,2.57,.41),0)
 box((s*2.43,10.31,.82),(.06,2.12,.043),R)
for z in (-.11,.15,.41):
 box((0,11.002,z),(.46,.057,.167),0)
box((0,10.97,.66),(.38,.06,.045),R)
for s in sides:
 box((s*2.25,10.94,-.28),(.76,2.82,1.34),1)
 box((s*2.25,10.94,.423),(.69,2.76,.068),6)
box((0,12.79,-.499),(3.81,1.19,.87),1,.062)
for i,n in enumerate(['LEFT','CENTER','RIGHT']):
 s=i-1;rot=Matrix.Rotation(s*.404,3,'Z')@Matrix.Rotation(-.47,3,'X')
 pos=Vector((s*.656,12.63-.149*abs(s),.083))
 def panel(x,y,z,w,l,h,t,b=.008):box(pos+rot@Vector((x,y,z)),(w,l,h),t,b,rot)
 panel(0,0,0,.706,.179,.534,0,.033)
 panel(0,-.096,0,.641,.047,.424,1)
 quad(pos+rot@Vector((0,-.123,0)),rot@Vector((.593,0,0)),rot@Vector((0,0,.361)),'SCREEN_'+n)
 for j in range(9):
  panel(-.248+j*.062,-.137,.231,.045,.04,.031,2 if j%3 else R)
 for j in sides:panel(j*.323,-.104,.14,.029,.037,.089,W)
for s in sides:
 box((s*1.43,12.76,-.016),(.724,.96,.154),0)
 box((s*1.43,12.7,.069),(.609,.72,.059),1)
 for i in range(5):
  for j in range(3):
   box((s*(1.22+j*.186),12.43+i*.13,.117),(.145,.078,.061),2 if i else (R if j==1 else 3),.009)
 for j in range(4):
  box((s*(1.34+.12*j),13.25,.013),(.066,.2,.066),6)
 box((s*.356,12.44,-.086),(.11,.43,.37),2)
for i in range(11):
 box((-.31+i*.062,12.315,-.021),(.05,.124,.051),2 if i%4 else R,.006)
tube((-.553,11.99,.159),(-.312,11.99,.159),.068,0)
for x in (-.53,-.335):tube((x,11.99,.159),(x+.021,11.99,.159),.071,2)
anchor('seat',0,11.48,-.375);anchor('seatExit',.97,11.39,-.9);anchor('camera',0,11.48,.775)
for i,(x,y) in enumerate([(0,-7.5),(0,-3.4),(0,1.1),(.54,3.5),(0,8.52),(0,11.43)]):
 anchor('light_'+str(i),x,y,1.55,color='#ff5633' if i==3 else '#ffe6d7',intensity=1.1)
def mesh(n,v,f):
 me=bpy.data.meshes.new(n);me.from_pydata(v,[],f);me.update()
 o=bpy.data.objects.new(n,me);S.collection.objects.link(o)
 return o,me
def apply(o,mod):
 bpy.context.view_layer.objects.active=o
 bpy.ops.object.modifier_apply(modifier=mod.name)
for (par,b),(vv,ff,tt) in data.items():
 o,me=mesh(par.name+' plating',vv,ff);o.parent=par
 me.transform(Matrix.Translation(-par.location))
 for i in range(16):me.materials.append(m)
 for k in keys:me.materials.append(materials[k])
 for p,t in zip(me.polygons,tt):p.material_index=t if isinstance(t,int) else 16+keys.index(t)
 if b:
  mod=o.modifiers.new('Edge breaks','BEVEL');mod.width=b;mod.segments=1;mod.use_clamp_overlap=False
  mod.limit_method='ANGLE';mod.angle_limit=.54
  apply(o,mod)
 uv=me.uv_layers.new()
 indices=[]
 for p in me.polygons:
  t=p.material_index;indices.append(max(0,t-16))
  verts=[me.vertices[j].co for j in p.vertices]
  if b==0:coords=[(0,0),(1,0),(1,1),(0,1)]
  else:
   axis=max(range(3),key=lambda i:abs(p.normal[i]))
   u,v=[(1,2),(0,2),(0,1)][axis]
   a=min(q[u] for q in verts);c=min(q[v] for q in verts)
   w=max(.00001,max(q[u] for q in verts)-a);h=max(.00001,max(q[v] for q in verts)-c)
   coords=[((q[u]-a)/w,(q[v]-c)/h) for q in verts]
   if (min(w,h)<.26 or max(w,h)/min(w,h)>6) and t<6:
    coords=[(.21+x*.58,.21+y*.58) for x,y in coords]
  for l,(u,v) in zip(p.loop_indices,coords):
   uv.data[l].uv=((t%4+.004+.992*u)/4,(3-t//4+.004+.992*v)/4) if t<16 else (u,v)
 me.materials.clear()
 for k in keys:me.materials.append(materials[k])
 for p,i in zip(me.polygons,indices):p.material_index=i
 if b:
  me.set_sharp_from_angle(angle=1.05)
  for p in me.polygons:p.use_smooth=True
  mod=o.modifiers.new('Cast','WEIGHTED_NORMAL');mod.keep_sharp=True;apply(o,mod)
# Merge only geometry with a common animation pivot.
for par in dict.fromkeys(p for p,b in data):
 pieces=list(par.children)
 bpy.ops.object.select_all(action='DESELECT')
 for piece in pieces:piece.select_set(True)
 bpy.context.view_layer.objects.active=pieces[0]
 if len(pieces)>1:bpy.ops.object.join()
 pieces[0].name='Shell '+par.name
bpy.context.view_layer.update()
def export(name,sel=False):
 bpy.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_format='GLB',use_selection=sel,export_yup=True,export_cameras=False,export_lights=False)
def walk(n,x,u,y,v):
 return dict(id=n,min=[x,-v],max=[u,-y],floor=-.9,height=2.54)
areas=[walk('bridge',.76,1.51,9.96,11.74),walk('flight',-.64,1.51,7.26,10.58),walk('door1',-.43,.43,5.88,7.93),walk('passage',-.7,.7,-.17,6.31),walk('door0',-.43,.43,-1.51,.42),walk('ready',-1.26,1.21,-5.23,-1.14),walk('lip',-.72,.72,-5.6,-4.71),dict(id='ramp',min=[-.72,5.27],max=[.72,14.6],floor=[-.75,-5],axis='z',height=2.48)]
points=[o.matrix_world@Vector(p) for o in S.objects if o.type=='MESH' for p in o.bound_box]
pts=[(x,z,-y) for x,y,z in points]
bounds={f.__name__:[round(f(p),4) for p in zip(*pts)] for f in [min,max]}
print('Bounds',bounds,flush=True)
if not draft or 'test' in args:
 export('alnitak')
 (out/'alnitak.json').write_text(json.dumps(dict(id='alnitak',name='ALNITAK',bounds=bounds,groundY=-5,anchors=A,ramp=dict(closedAngle=-angle),doors=doors,walk=areas),indent=2)+'\n')
 v=[];f=[];colors=[]
 lod.append(([(-2.76,15.5,-.36),(2.76,15.5,-.36),(2.76,12,2.1),(-2.76,12,2.1)],[(0,1,2,3)],0))
 for vs,fs,t in lod:
  f.extend([tuple(len(v)+i for i in face) for face in fs]);v.extend(vs)
  colors.extend([rgb(['34363e','17171d','74777a','e4dfd2','ff3b22'][t] if isinstance(t,int) else 'ff6438')]*len(vs))
 o,me=mesh('ALNITAK',v,f);attr=me.color_attributes.new(name='Livery',type='BYTE_COLOR',domain='POINT')
 for a,c in zip(attr.data,colors):a.color=c
 bpy.ops.object.select_all(action='DESELECT');o.select_set(True)
 export('alnitak_lod',True);bpy.data.objects.remove(o,do_unlink=True)
def light(kind,p,energy,color,target=(0,0,0),size=1):
 d=bpy.data.lights.new(kind,kind);d.energy=energy;d.color=color
 o=bpy.data.objects.new(kind,d);S.collection.objects.link(o);o.location=p
 if kind=='POINT':d.shadow_soft_size=size
 else:o.rotation_euler=(Vector(target)-Vector(p)).to_track_quat('-Z','Y').to_euler()
 return o
S.world=bpy.data.worlds.new('Studio');S.world.use_nodes=True
bg=S.world.node_tree.nodes.get('Background');bg.inputs[0].default_value=(.41,.49,.64,1);bg.inputs[1].default_value=.49
S.render.engine='CYCLES';S.cycles.samples=3 if draft else 7;S.cycles.use_denoising=True;S.cycles.max_bounces=3
S.render.resolution_x=800 if draft else 1600;S.render.resolution_y=500 if draft else 1000;S.render.resolution_percentage=100
S.render.image_settings.file_format='JPEG';S.render.image_settings.quality=94
S.view_settings.view_transform='AgX';S.view_settings.look='AgX - Medium High Contrast'
cam=bpy.data.cameras.new('review');C=bpy.data.objects.new('review',cam);S.collection.objects.link(C);S.camera=C
light('SUN',(-6,5,9),4.6,(1,.9,.79))
light('SUN',(2,-6,3),3.4,(.63,.79,1))
light('SUN',(3,2,-6),1.6,(.74,.84,1))
for a in [a for n,a in A.items() if n.startswith('light_')]:
 x,z,y=a['pos'];light('POINT',(x,-y,z),96,(1,.84,.74),size=.46)
def review(name,p,t,lens=48,ortho=0):
 C.location=p;C.rotation_euler=(Vector(t)-Vector(p)).to_track_quat('-Z','Y').to_euler()
 cam.type='ORTHO' if ortho else 'PERSP';cam.ortho_scale=ortho or 10;cam.lens=lens;cam.clip_start=.027
 S.render.filepath=str(root/'renders'/(name+'.jpg'));bpy.ops.render.render(write_still=True)
views=[('front',(33,46,24),(0,1,0),43),('rear',(-31,-46,20),(0,-1,0),43),('pilot',(0,11.48,.775),(0,12.48,.435),14),('armoury',(0,-6.14,.74),(0,-1,.14),15),('crew',(-.44,.02,.76),(.25,3.78,.19),14),('bridge',(.79,7.19,.91),(-.86,10.71,.19),14),('side',(60,0,0),(0,0,-1),48,39),('top',(0,-.001,60),(0,0,0),48,60),('belly',(-29,40,-31),(0,1,-1),41),('boarding',(0,-16.45,-3.14),(0,-6,.39),22)]
for v in views:
 if not args or v[0] in args or 'all' in args:review(*v)
if not draft and ('import' in args or not args or 'all' in args):
 for o in list(S.objects):
  if o.type in ('EMPTY','MESH'):bpy.data.objects.remove(o,do_unlink=True)
 bpy.data.orphans_purge(do_recursive=True)
 bpy.ops.import_scene.gltf(filepath=str(out/'alnitak.glb'))
 review('reimport',(-27,43,18),(0,1,.1),41)
