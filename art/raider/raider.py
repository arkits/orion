import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'world'))
from kit import *
import kit
kit.TILE=4
mats.pop(A);bpy.data.materials.remove(bpy.data.materials[A])
A=mat('EMIT_ACCENT','ff2e88',3,False);E=mat('EMIT_ENGINE','ff699d',5,False)
R=mat('Oxide','963e2a');P=mat('Vandal','ff2e88');Dk=mat('Forge','45383e')
anchors={}
def shard(m,*sections):
 rows=[]
 for x,y,z,w,h in sections:
  rows.append([(x+a*w,y,z+b*h) for a,b in [(-.68,1),(.68,1),(1,.42),(1,-.55),(.67,-1),(-.67,-1),(-1,-.55),(-1,.42)]])
 loft((0,0,0),rows,m)
shard(B,(0,-6,0,1.7,.82),(0,-3,0,2.45,1.23),(0,1,0,1.85,1.1),(-.4,5,0,1.2,.67),(-.76,7.4,-.25,.45,.34))
shard(Dk,(-.1,-2,.47,1.6,.75),(-.25,1,.92,1.27,1),(-.68,5.3,.35,.92,.49),(-.83,6.9,0,.54,.3))
shard(R,(-.3,.2,1.4,1.26,.53),(-.46,2.3,1.29,1.07,.48),(-.75,4.7,.77,.99,.14))
shard(A,(-.55,2.5,1.38,1.07,.13),(-.72,4.74,.82,.92,.095))
shard(P,(-.63,4.8,.51,.97,.21),(-.8,6.32,.22,.79,.21),(-.88,7.7,-.13,.37,.1))
# Reclaimed turbine rack
for i,(x,r,y) in enumerate([(-1.53,1.17,-7.85),(1.28,.91,-7.1),(3.06,.57,-6.1)]):
 axis=(0,1,0)
 for d,h,rad,m in [(2.65,4.9,1.08,B),(2.9,2.7,1.17,R if not i else Dk),(.48,.49,1.12,G),(.23,.4,.96,B),(.04,.08,.72,E)]:
  cyl((x,y+d,0),r*rad,h,m,24,axis)
 anchors['thruster_main_'+str(i)]=dict(pos=[x,0,.16-y],dir=[0,0,1],radius=r*.72)
 if not lod:
  cyl((x,y-.045,0),r*.47,.14,B,24,axis)
  cyl((x,y-.13,0),r*.26,.06,E,24,axis)
  for j in range(10):
   a=tau*j/10
   box((x+r*.66*cos(a),y-.045,r*.66*sin(a)),(r*.45,.16,.07),Dk,Quaternion((0,1,0),-a))
  for j in range(16):
   a=tau*j/16
   box((x+r*1.07*cos(a),y+.72,r*1.07*sin(a)),(.22,1.23,.15),Dk if j%3 else R,Quaternion((0,1,0),-a))
  for j in range(5):cyl((x,y+1+j*.15,0),r*1.11,.08,G,24,axis)
for i,s in enumerate([-1,1]):
 if not lod:
  for j in range(4):
   shard(R if j%2 else Dk,(s*(2.9+.52*j),-5.5+.53*j,.04,.085,.08),(s*(3.14+.52*j),-3.1+.42*j,.17,.39,.33),(s*(3.32+.52*j),-1.6,.3,.29,.17))
  for j in range(3):box((s*2.67,3.75+j*.36,.26),(.51,.18,.16),Dk)
 # swept spars and hooked wingtips
 X=7.3 if i else 5.9
 shard(R if i else Dk,(s*2.6,-5,0,1.1,.37),(s*3.7,-2,0,3.1,.66),(s*3.3,1,0,2.1,.41),(s*2.3,3.9,-.38,.36,.23))
 shard(B,(s*5.2,-3,0,.49,.29),(s*(X-.8),-.8,.17,1.46,.54),(s*X,2,.41,.76,.38),(s*(X-.63),6 if i else 3.6,.78,.09,.08))
 shard(P if i else R,(s*(X-.84),-1,.55,1.42,.21),(s*X,1.74,.76,.73,.17),(s*(X-.51),5 if i else 3.24,.86,.15,.06))
 shard(R if not i else B,(s*3,-5.8,2.95 if not i else 1.42,.12,.11),(s*2.6,-3,1.12,.38,1.16),(s*2.4,-.5,.32,.21,.36))
 x=s*2.67
 for y,h,r,m in [(3.23,4,.42,B),(4.32,1.68,.49,R),(6.04,2.34,.22,G),(7.03,.72,.32,B),(7.41,.08,.17,A)]:
  cyl((x,y,-.21),r,h,m,16,(0,1,0))
 anchors['gun_'+str(i)]=dict(pos=[x,-.21,-7.45],dir=[0,0,-1])
 if not lod:
  for j in range(7):
   box((s*(3.15+j*.32),-.84,.61),(.23,1.76,.2),G if j%4 else R,-s*.35)
   cyl((x,5.28+j*.19,-.21),.27,.08,B,12,(0,1,0))
  for j in range(4):
   beam((s*1.24,-.4-j*.27,.96),(s*4.6,-2.8-j*.27,.25),.095,R if j%2 else G)
   box((s*(X-.28),.5+j*.29,.93),(.93,.13,.085),B,s*.27)
  for j in range(3):
   shard(Dk,(s*(3.9+j*.57),-3.6+j*.34,.1,.32,.15),(s*(4.25+j*.57),-1,.25,.37,.4),(s*(4.65+j*.57),2.5-j*.47,.12,.08,.1))
# shieldless reactor
for z,r,h,m in [(1.02,1.65,.74,Dk),(1.52,1.28,.49,A),(1.84,1.37,.22,G),(1.99,1.14,.21,B),(2.1,.87,.14,A),(2.19,.54,.17,B)]:cyl((0,-2.27,z),r,h,m,32)
if not lod:
 for j in range(16):
  a=j*tau/16
  box((1.32*cos(a),-2.27+1.32*sin(a),1.57),(.23,.21,.89),B,a)
  box((.92*cos(a),-2.27+.92*sin(a),2.14),(.56,.19,.17),R if j%3 else G,a)
 for i in range(9):box((.45,2+i*.29,-.78),(.95,.17,.36),Dk,-.14)
 for i in range(5):
  box((-.75,-2+i*.46,-1.17),(1.34,.27,.25),R)
  beam((.6+i*.19,-4,-.76),(.6+i*.19,.34,-1.11),.082,G)
 box((-1.33,-4.6,1.34),(1.2,1,.16),R)
 label('X-9',(-1.33,-4.6,1.43),.67,W,True)
 for s in [-1,1]:
  for j in range(3):
   beam((s*1.4,-3+j*.32,-.87),(s*4.7,-1+j*.4,-.39),.115,G if j else R)
  box((s*3.75,-.5,-.57),(1.05,2,.27),Dk,s*.42)
  for j in range(4):box((s*3.7,-1+j*.25,-.718),(.56,.1,.1),P if j==2 else B,s*.42)
shard(B,(-.6,3.5,1.19,1.11,.22),(-.71,4.75,.93,1.04,.22),(-.8,5.5,.6,.87,.11))
shard(A,(-.71,4.48,1.19,1.04,.06),(-.71,4.83,1.12,1.01,.065))
if not lod:
 for j in range(3):
  box((-.37,1.05+j*.33,1.89-j*.025),(1.84,.16,.08),P,-.16)
 for j in range(4):
  beam((1.33+j*.18,-3.83,.89),(1.33+j*.18,-1.61,.84),.074,G if j!=2 else P)
 for s in [-1,1]:
  for j in range(3):
   box((s*2.67,6.85+j*.16,.11),(.25,.06,.055),P)
 coords=[(x,z,-y) for x,y,z in V]
 bounds={f.__name__:[round(f(v),4) for v in zip(*coords)] for f in (min,max)}
 (OUT/'raider.json').write_text(json.dumps(dict(id='raider',bounds=bounds,anchors=anchors),indent=2))
mesh('hull')
finish('raider_lod' if lod else 'raider',[('hunt',(13,23,15),(0,0,0),24)]+([] if lod else [('aft',(-12,-24,9),(0,0,0),23),('profile',(25,0,0),(0,0,0),20),('plan',(0,0,32),(0,0,0),28),('belly',(11,17,-16),(0,0,0),24)]))
