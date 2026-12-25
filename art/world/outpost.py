from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from kit import *
import kit
kit.TILE=8
blue=mat('Photovoltaic','233668');neon=mat('Plasma','ff3086',5,False);ice=mat('Ice','67ebff',2,False)
def foot(x,y):box((0,0,-2.9),(x,y,6.2),B)
def drum(x,y,r,h):
 cyl((x,y,h*.5),r,h,W,36)
 for z,m,t in [(.6,B,1),(h*.7,O,1.1),(h-.3,B,.5),(h*.3,G,.25)]:cyl((x,y,z),r+.08,t,m,36)
 cyl((x,y,h+.3),r,.7,G,36,top=r*.65)
 cyl((x,y,h+.8),r*.5,.4,B,28)
 for i in range(12):
  a=i*tau/12
  box((x+r*cos(a),y+r*sin(a),h*.45),(.19,.16,h*.78),G,a)
cyl((0,0,-2.5),20,7,B,64)
cyl((0,0,.82),22,.76,G,96)
for r,w,m in [(21.8,1,B),(20,.65,O),(18,.17,L),(11,.35,W)]:ring((0,0,1.211),r,w,.018,m,96)
label('09',(0,0,1.23),12,W,True)
for i in range(32):
 a=tau*i/32
 def spot(r,z):return (r*cos(a),r*sin(a),z)
 box(spot(21.36,1.27),(.56,1.8,.22),L if i%4 else A,a)
 box(spot(20,-2.3),(2,2,7),G,a)
 box(spot(16,1.22),(2,.24,.03),W,a,0)
for j in range(4):
 a=j*pi/2
 for i in range(9):
  box(Quaternion((0,0,1),a)@Vector((13,i*.47-1.88,1.24)),(1.7,.24,.025),O,a+.4,0)
mesh('pad')
foot(15,9);box((0,0,.28),(15.7,9.5,.54),B)
box((0,0,3.4),(15.8,9.5,6.3),W,0,.34)
for x in [-6,-2.6,2.6,6]:
 box((x,0,3.4),(.46,9.8,6.7),G)
for s in (-1,1):
 box((4.5*s,-4.8,4),(4.6,.32,1.8),B)
 for j in range(4):box((s*(2.9+j*1.04),-4.98,4),(.87,.12,1.1),ice)
 box((s*5,-4.81,1.5),(4.5,.24,.76),O)
box((0,-4.65,2.4),(4,1.7,4.8),O)
box((0,-5.54,2.03),(3,.25,4),B)
for s in (-1,1):box((s*.66,-5.7,1.89),(1.27,.17,3.6),G)
box((0,-5.6,4.35),(2.7,.25,.16),L)
label('AIR LOCK',(0,-5.81,2.8),.45,W)
for i in range(3):box((i*3-3,1,6.66),(2.7,5,.77),B)
mesh('hab')
foot(21,15)
for x in [-6,1]:drum(x,2,3.26,11 if x<0 else 8)
box((-2,-4.6,2),(16,4,4),G)
for i in range(4):
 x=-7+i*3
 beam((x,-5,3),(x,-5,5+i*.6),.39,O,16)
 beam((x,-5.35,5+i*.6),(x,.3,5+i*.6),.4,O,16)
 for y in [-4,-3]:cyl((x,y,5+i*.6),.51,.2,B,16,(0,1,0))
cyl((8,0,8),1.62,16,B,32,top=.85)
for i in range(5):cyl((8,0,3+i*3),1.63-i*.14,.9,O,24)
cyl((8,0,16.4),1.18,1.8,A,24,top=.35)
for i in range(5):
 x=i*3-8
 box((x,-6.67,2),(2.8,.25,3.7),B)
 for j in range(9):box((x,-6.85,1+j*.28),(2.45,.22,.12),G)
 box((x,-6.85,3.62),(1.9,.11,.11),L)
for z in [6,11,14]:
 cyl((8,0,z),2.25,.27,G,28)
 ring((8,0,z+1),2.23,.08,.1,O,28)
 for j in range(8):beam((8+2.17*cos(j*pi/4),2.17*sin(j*pi/4),z),(8+2.17*cos(j*pi/4),2.17*sin(j*pi/4),z+1),.055,B,6)
mesh('refinery')
foot(5,5)
cyl((0,0,11),3,22,W,12,top=1.85)
for z,r,h,m,t in [(3,3.2,3,O,3),(20,2.4,2,B,3),(22,3,2,G,6),(23,6,.5,O,6),(25,5,3.5,C,6),(27,6.4,.9,W,6),(28,3,.99,G,2)]:
 cyl((0,0,z),r,h,m,24,top=t)
for i in range(12):
 a=tau*i/12
 beam((5*cos(a),5*sin(a),23),(6*cos(a),6*sin(a),27),.15,B)
for i in range(4):
 x=i-2;beam((x,0,28),(x,0,34-i),.11,G);cyl((x,0,34-i),.16,.4,A,10)
for s in [-1,1]:
 beam((s*.45,-3.22,0),(s*.45,-3.22,22),.085,G)
for i in range(44):beam((-.45,-3.22,i*.5),(.45,-3.22,i*.5),.06,O,6)
for z in [5,12,18]:
 cyl((0,0,z),3.4,.36,B,32)
 cyl((0,0,z+.23),3.26,.1,L,32)
mesh('tower')
foot(5.6,5.6);drum(0,0,3.91,13)
mesh('silo')
foot(2,2);cyl((0,0,2),.66,4,G)
cyl((0,.32,3.78),.45,8,O,20,(1,0,0))
q=Quaternion((1,0,0),.67)
for j in range(6):
 x=-5+j*2
 box((x,0,4.4),(1.97,6,.24),W,q)
 for i in range(10):box(Vector((x,0,4.4))+q@Vector((0,i*.58-2.6,.14)),(1.82,.55,.06),blue,q,0)
mesh('solar')
foot(2,1.5)
box((0,0,6),(3,1.2,12),B)
screen((0,-.62,6.5),2.44,9.5,'SCREEN_SIGN','762554')
for x in [-1.42,1.42]:box((x,-.61,6.5),(.1,.17,10),neon)
for i in range(3):cyl((i*.55-.55,-.64,11.51+i*.08),.18,.15,ice,16,(0,-1,0))
mesh('sign')
kit.TILE=1.4
foot(.64,.52)
box((0,0,.65),(.7,.6,1.3),G)
box((0,-.08,1.06),(.94,.66,.66),O)
screen((0,-.414,1.08),.8,.46,'SCREEN_TERMINAL')
box((0,-.4,.72),(.82,.46,.08),B)
for i in range(7):box((i*.1-.3,-.51,.77),(.08,.11,.03),L if i==6 else G)
box((0,-.403,1.08),(.88,.02,.54),B)
box((0,-.305,.45),(.5,.05,.12),B)
box((0,-.333,.45),(.36,.02,.023),ice)
for i in range(6):box((.35,0,.18+i*.063),(.03,.37,.03),B)
box((0,0,.09),(.79,.7,.18),B)
mesh('terminal')
foot(2.5,1)
for x,z in [(-.69,.54),(.69,.54),(0,1.61)]:
 box((x,0,z),(1.36,1.13,1.05),O if x else W)
 for s in [-1,1]:box((x+.48*s,0,z),(.12,1.18,1.07),B)
 label('X  34',(x,-.572,z),.23,B)
 for s in [-1,1]:
  box((x+.48*s,-.607,z+.18),(.17,.07,.32),G)
  box((x+.48*s,-.651,z+.21),(.11,.03,.12),B)
  for j in range(3):box((x+s*.686,.12*j-.12,z),(.03,.06,.55),B)
 box((x,-.578,z-.28),(.55,.047,.09),B)
mesh('crates')
foot(.48,.48)
cyl((0,0,3),.13,6,G,16)
box((0,0,5.72),(1.66,.48,.57),B)
for i in range(4):box((i*.39-.58,-.26,5.72),(.33,.12,.4),L)
mesh('lamp')
pos=dict(pad=(-14,-10,0),hab=(14,2,0),refinery=(-15,24,0),tower=(3,21,0),silo=(14,18,0),solar=(24,14,0),sign=(23,-9,0),terminal=(14,-6,0),crates=(11,-6,0),lamp=(11,-11,0))
small={k:None for k in pos};small.update(terminal=(0,0,0),crates=(-2.3,.8,0))
finish('outpost',[('site',layout(pos,(46,-110,64)),(0,0,9),109),('trade',layout(small,(1,-7,3)),(-1,0,1.06),6.4)])
