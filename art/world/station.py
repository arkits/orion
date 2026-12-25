import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from kit import *
import kit
kit.TILE=62
cyan=mat('Transit','38eaff',4,False)
gold=mat('Amber','ffad21',3,False)
for z,r,h,m,t in [(-68,106,26,B,154),(-50,165,18,G,210),(-34,241,16,B,248),(35,250,18,B,249),(52,235,17,G,214),(65,114,16,B,107),(78,82,12,W,75),(89,43,12,O,42),(100,26,16,G,21)]:
 cyl((0,0,z),r,h,m,128,top=t)
# horseshoe core behind the arrival hall
ring((0,0,0),207,139,54,C,96 if not lod else 24,-1.03,pi+1.03)
box((0,0,0),(160,170,54),B)
box((0,-175,-29),(166,160,12),G)
box((0,-175,31),(166,160,10),B)
box((0,-102,0),(156,12,48),G)
for s in (-1,1):
 box((s*91,-163,0),(38,168,54),B)
 box((s*80,-245,0),(28,12,60),O)
 box((s*66,-252,0),(3,3,46),cyan)
for z,r,h,m in [(44,259,9,W),(-39,256,9,W),(31,254,3,gold),(-29,253,2,cyan),(54,233,7,B),(-54,198,6,O),(63,191,4,B),(65,173,3,G)]:
 ring((0,0,z),r,16,h,m,144 if not lod else 36)
for i in range(24):
 a=i*tau/24;v=Vector((cos(a),sin(a),0))
 def radial(r,z):return v*r+Vector((0,0,z))
 box(radial(228,50),(23,48,9),O if i in [1,2,3,11,12,13,19] else W,a)
 if not lod:
  for z in [-43,38]:
   box(radial(252,z),(14,26,12),B,a)
   for j in range(-3,4):
    box(radial(259,z)+Vector((-v.y,v.x,0))*j*3,(2,1.5,8),G,a,0)
   box(radial(260,z),(1,15,1.3),gold if i%4 else cyan,a,0)
  for j in range(4):
   ring((0,0,61),203-j*19,16,2,W if (i+j)%7==0 else B,6,a+.006,a+tau/24-.006)
  for j in range(3):box(radial(216,-45)+Vector((-v.y,v.x,0))*(j-1)*9,(32,7,8),G,a)
  if i not in range(16,21):
   box(radial(210,0),(19,13,58),W,a)
   box(radial(220,0),(3,7,30),B,a)
   box(radial(222,0),(1,2,22),A,a)
# skyline
for i in range(16):
 a=.42+i*.155;r=119+(i%3)*27;h=[50,73,37,93,64,112,55][i%7]
 x,y=r*cos(a),r*sin(a)
 box((x,y,62+h/2),(25,16,h),C,a,.26)
 box((x,y,62+h),(28,20,5),W,a)
 if not lod:
  for s in (-1,1):
   box((x+s*12*cos(a),y+s*12*sin(a),62+h/2),(3,19,h),G,a)
  for j in range(1,int(h/17)+1):box((x,y,60+j*17),(27,19,1.3),B,a)
  box((x,y,67+h),(16,10,7),B,a)
  for j in range(3):
   t=10+(i*13+j*5)%33
   cyl((x+j*3-3,y,69+h+t/2),.58,t,G,6)
   cyl((x+j*3-3,y,69+h+t),.8,1.6,A,6)
# actuator
for x,y,r,z in [(163,-72,32,90),(-25,-105,18,91)]:
 cyl((x,y,z),r,63,B,48);cyl((x,y,122),r+2,7,O,48)
 cyl((x,y,128),r*.76,6,G,40)
box((80,-87,117),(238,21,12),W,.17)
box((196,-67,119),(56,41,26),O,.17)
if not lod:
 for j in range(3):
  x=-155+j*32;y=-95+j*5
  cyl((x,y,65),15,6,B,40)
  cyl((x,y,69),10,3,cyan,40)
 for j in range(3):box((80,-87+j*5,124),(170,3,3),B,.17)
 for i in range(8):ring((0,0,63),186-i*8,1.1,1,B,144)
 for i in range(3):cyl(((i-1)*23,-52+4*i,86),8,3,cyan,40)
 for i in range(12):
  a=i*tau/12
  box((126*cos(a),126*sin(a),-70),(44,23,14),G,a)
  cyl((126*cos(a),126*sin(a),-79),8,5,B,20)
  cyl((126*cos(a),126*sin(a),-82),5,1,gold,20)
# fascia
box((0,-250,36),(136,14,23),B)
for i in range(3):cyl((-47+i*12,-258,34+i*2),4.6,2,cyan,24,(0,-1,0))
label('ORION   /   07',(17,-257.2,36),17,L)
pads=[(-31,-202),(31,-202),(0,-135)]
if not lod:
 for s in [-1,1]:
  for j in range(7):
   y=-118-20*j
   box((s*69,y,0),(7,8,46),W)
   for z in [-14,8,18]:
    box((s*68,y,z),(14,20,2),G)
    box((s*63,y,z+3),(4,18,4),C)
    box((s*61,y,z),(1,17,.5),gold)
   box((s*58,y,25),(21,9,3),G)
   box((s*54,y,23.5),(12,6,.65),L)
   beam((s*64,y,-12),(s*71,y-14,6),.8,O)
   box((s*57,y,-22.96),(1,12,.06),cyan,0,0)
  for j in range(15):box((s*63,-217+j*7,-22.95),(6,3,.08),O,s*.45,0)
 for j in range(6):
  box((0,-120-22*j,25),(132,5,3),G)
  for x in [-28,0,28]:box((x,-120-22*j,23.42),(18,3,.48),L)
 box((0,-108.4,5),(110,1,19),B)
 label('07    /    ARRIVALS',(0,-109,5),13,cyan)
 for j,(x,y) in enumerate(pads):
  for r,w,m in [(24,1,W),(21,.4,gold),(16,.4,W)]:ring((x,y,-22.96),r,w,.055,m)
  label('0'+str(j+1),(x,y,-22.91),16,L,True)
  for i in range(12):
   a=tau*i/12;box((x+22*cos(a),y+22*sin(a),-22.9),(1,3,.07),L,a,0)
 for i in range(8):box((0,-249+i*10,-22.95),(.7,6,.06),cyan,0,0)
 for s in [-1,1]:
  box((s*89,-252,0),(14,3,47),B)
  for i in range(5):box((s*89,-254,i*8-16),(9,1,3),gold,Quaternion((0,1,0),s*.45))
for i in range(12):
 a=tau*i/12
 box((224*cos(a),224*sin(a),-34),(54,19,18),B,a)
 if not lod:
  box((224*cos(a),224*sin(a),-44),(45,12,4),O,a)
  ring((0,0,-50),209,16,7,G,10,a+.012,a+tau/12-.012)
  if i%3==0:
   box((247*cos(a),247*sin(a),44),(19,66,13),O,a)
cyl((0,0,-83),68,10,G,72,top=80)
cyl((0,0,-90),52,8,B,72)
ring((0,0,-94),43,3,2,cyan,72 if not lod else 32)
if not lod:
 cyl((0,0,-97),27,10,O,56)
 for j in range(24):
  a=tau*j/24
  box((58*cos(a),58*sin(a),-88),(16,7,6),W,a)
 for j in range(3):cyl(((j-1)*13,j*2,-102),4,2,L,20)
else:
 for j in range(3):cyl((-155+j*32,-95+j*5,67),10,5,cyan,12)
# The assembly was drawn facing Blender -Y. Bake a half-turn so the bay faces glTF -Z.
for i,(x,y,z) in enumerate(V):
 # Keep the top of painted deck markings flush with the nominal landing surface.
 if -23.001<=z<-22.8:z=-23.016+(z+23)*.115
 V[i]=(-x,-y,z)
mesh('station')
if not lod:
 boxes=[(-173,-44,-181,173,-23,181),(-174,23,-181,174,61,181),(-83,-42,-255,83,-23,-181),(-83,23,-255,83,47,-181),(-72,-23,-110,72,23,90),(-122,-23,90,122,23,174),(-98,60,-99,98,93,99),(-134,-101,-124,134,-44,124),(-168,61,58,166,135,170),(-42,85,-124,223,132,-54)]
 for s in [-1,1]:
  for x,X,y,Y,z,Z in [(61,105,-23,23,-249,-82),(105,177,-27,27,-164,81),(174,238,-42,50,-104,104),(84,161,-42,-23,-207,-180),(84,161,23,49,-207,-180)]:boxes.append((x if s>0 else -X,y,z,X if s>0 else -x,Y,Z))
 (OUT/'station.json').write_text(json.dumps(dict(hangar=dict(min=[-60,-23,-250],max=[60,23,-110]),pads=[dict(pos=[-x,-23,y],radius=24) for x,y in pads],approach=dict(pos=[0,0,-850]),collision=[dict(min=[-b[3],*b[1:3]],max=[-b[0],*b[4:]]) for b in boxes]),indent=2))
finish('station_lod' if lod else 'station',[('arrival',(-320,850,390),(0,0,38),735)]+([] if lod else [('bay',(0,292,10),(0,160,-11),-20),('keel',(380,560,-340),(0,0,0),670)]))
