from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from kit import *
import kit
kit.TILE=1.65
axis=(0,1,0)
box((0,0,0),(1.62,1.04,.93),O,0,.24)
for x in [-.71,.71]:
 box((x,0,0),(.19,1.14,1.04),B,0,.26)
 for s in [-1,1]:
  for z in [-.28,.28]:box((x,.56*s,z),(.13,.055,.24),A)
  box((x,.32*s,.5),(.22,.22,.07),G)
for s in [-1,1]:
 box((0,s*.51,0),(1.09,.068,.54),W)
 box((0,s*.55,.23),(1.02,.05,.084),B)
 label('FRT   /   014',(0,s*.551,-.03),.22,B,False,pi if s==1 else 0)
box((0,0,.47),(.79,.45,.09),B)
for i in range(3):cyl((i*.15-.15,i*.03-.03,.526),.052,.03,A,16)
for s in [-1,1]:
 box((s*.81,0,0),(.05,.74,.46),B)
 for j in range(5):box((s*.84,0,-.14+j*.07),(.05,.61,.035),G)
 for j in [-1,1]:
  box((s*.845,.34*j,0),(.045,.06,.39),W)
mesh('container')
for y,r,h,m,t in [(0,.147,1.52,W,.148),(.885,.147,.43,B,.021),(-.85,.168,.23,G,.14),(-1,.104,.19,B,.135),(-1.1,.082,.015,A,.082)]:
 cyl((0,y,0),r,h,m,28,axis,t)
for y in [-.68,.4,.67]:cyl((0,y,0),.151,.099,O,28,axis)
for i in range(4):
 q=Quaternion(axis,i*pi/2)
 for y,w in [(-.62,.27),(.35,.12)]:
  loft((0,0,0),[[(x,y+u,z) for u,z in [(-w,.125),(w,.125),(-.13*w,.13+w),(-w,.13+w)]] for x in [-.017,.017]],B,q)
mesh('missile')
kit.TILE=.33
# Percussion drill with concentric emitter and top cooling bridge
for y,h,r,m,t in [(.163,.426,.052,B,.052),(.385,.09,.05,G,.042),(.429,.036,.042,B,.042),(.447,.008,.033,A,.03),(.451,.012,.019,B,.019),(.458,.004,.012,L,.012)]:
 cyl((0,y,.108),r,h,m,32,axis,t)
box((0,.016,.102),(.121,.205,.132),O,0,.24)
box((0,-.082,.107),(.107,.03,.105),B,0,.28)
box((0,-.1,.11),(.079,.009,.059),G)
for j in range(6):box((j*.011-.028,-.106,.11),(.006,.004,.032),A if j<5 else B)
box((0,.171,.096),(.132,.124,.124),W,0,.32)
for i in range(8):cyl((0,.238+i*.014,.108),.063,.007,G if i%3 else B,28,axis)
for y in [.36,.399,.426]:cyl((0,y,.108),.054 if y<.4 else .048,.011,O if y!=.399 else B,32,axis)
for s in [-1,1]:
 box((s*.062,.029,.109),(.008,.142,.067),B)
 box((s*.067,.029,.117),(.005,.129,.009),A)
 for j in range(5):box((s*.067,j*.019,.093),(.01,.01,.019),G)
 beam((s*.045,.155,.144),(s*.045,.366,.147),.011,O,12)
 for y in [-.043,.101,.186]:
  cyl((s*.064,y,.14),.007,.01,G,10,(1,0,0))
box((0,.098,.174),(.076,.303,.021),G)
box((0,.086,.187),(.061,.273,.012),B)
for i in range(14):box((0,-.036+i*.018,.196),(.069,.011,.009),G)
box((0,.042,.204),(.052,.126,.016),O)
label('M  /  42',(0,.041,.213),.023,W,True,pi/2)
for s in [-1,1]:
 box((s*.066,.176,.097),(.005,.083,.044),B)
 for j in range(3):box((s*.07,.15+.025*j,.097),(.005,.011,.033),A if j==0 else G)
 for j in [-1,1]:cyl((s*.044,-.098,.107+j*.03),.004,.006,G,10,axis)
for y in [0,.208]:
 box((0,y,-.006),(.047,.055,.144),B,0,.48)
 box((0,y,-.074),(.067,.078,.02),G)
 for j in range(7):box((0,y,-.053+j*.014),(.05,.057,.006),G,0,.45)
box((0,.048,.029),(.021,.013,.043),A)
beam((0,.028,-.004),(0,.073,.006),.005,G)
beam((0,.073,.005),(0,.07,.06),.005,G)
for i in range(3):cyl((i*.013-.013,-.102,.154+i*.002),.004,.013,A,12,axis)
tool=mesh('tool');empty('tool_tip',(0,.46,.108),tool)
rubber=mat('Seal','383742');fabric=mat('Aramid','454454')
def tube(points,radii,m,n=14):
 rows=[]
 for i,p in enumerate(points):
  delta=Vector(points[min(i+1,len(points)-1)])-Vector(points[max(i-1,0)])
  z=delta.normalized();x=z.cross(Vector((0,0,1)))
  if x.length<.01:x=z.cross(Vector((1,0,0)))
  x.normalize();y=z.cross(x)
  rows.append([Vector(p)+radii[i]*(x*cos(a*tau/n)+y*sin(a*tau/n)) for a in range(n)])
 loft((0,0,0),rows,m,0,True)
for s,y in [(1,0),(-1,.208)]:
 wrist=Vector((s*.052,y-.072,-.03))
 elbow=Vector((s*.233,-.34,-.18)) if s>0 else Vector((-.31,-.077,-.23))
 d=elbow-wrist
 tube([wrist+d*t for t in (0,.14,.38,.8,1)],[.043,.049,.065,.078,.079],fabric,24)
 for t,r,length,m in [(.13,.056,.044,B),(.16,.058,.012,O),(.23,.062,.013,G),(.46,.075,.128,W),(.64,.079,.026,B),(.81,.081,.027,O)]:
  cyl(wrist+t*d,r,length,m,24,d)
 for j in range(5):cyl(wrist+(.69+j*.05)*d,.078+.001*j,.008,rubber,24,d)
 tube([(s*.045,y-.062,-.013),(s*.043,y-.032,-.007),(s*.043,y+.004,-.006),(s*.042,y+.029,-.006)],[.036,.047,.047,.035],rubber)
 for j in range(3):
  box((s*.086,y-.014,.023-j*.024),(.015,.057,.02),W if j!=1 else O,-s*.11,.33)
 for j in range(6):
  a=j*tau/6
  offset=d.normalized().to_track_quat('Z','Y')@Vector((cos(a),sin(a),0))
  cyl(wrist+.37*d+.075*offset,.006,.006,G,10,offset)
 box((s*.075,y-.013,0),(.022,.07,.078),W,-s*.21,.32)
 for j in range(4):
  z=.031-j*.024
  reach=.058 if j==0 and s==1 else .039
  path=[(s*.053,y+.001,z),(s*.044,y+reach*.74,z),(s*.022,y+reach,z),(-s*.009,y+reach,z-.002),(-s*.03,y+reach*.72,z-.004),(-s*.034,y+.01,z-.006)]
  tube(path,[.015,.014,.012,.012,.011,.007],rubber)
  box((s*.055,y+.028,z),(.019,.032,.019),W,-s*.4,.33)
 tube([(s*.039,y-.042,.009),(s*.01,y-.047,.019),(-s*.025,y-.038,.027),(-s*.04,y-.01,.019),(-s*.04,y+.014,.006)],[.025,.022,.018,.015,.011],fabric)
mesh('hands')
set1=dict(container=(-1.24,0,0),missile=(.75,0,0),hands=None,tool=None)
set2=dict(container=None,missile=None,hands=(0,0,0),tool=(0,0,0))
finish('props',[('inventory',layout(set1,(3,-4,3)),(-.45,0,0),4.75),('grip',layout(set2,(.88,.34,.31)),(0,.09,.016),1.08),('pilot',layout(set2,(-.32,-.575,.362)),(-.06,.2,.043),-34),('fingers',layout(set2,(.33,.75,-.24)),(0,.106,-.012),.55),('detail',layout(dict(set2,hands=None),(-.8,.61,.48)),(0,.18,.074),.74)])
