import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from geology import *
rock=mat('Host','665967')
pos={}
for i,(name,color,shine) in enumerate([('metal','c5782d','ffae32'),('crystal','264ada','44aaff'),('ice','9de7fb','aeffff'),('exotic','361451','ff25ee')]):
 key='ore_'+name
 facet=mat(name+"_cleavage",shine,.13,False)
 body=mat(name,color,0,False);hot=mat(name+'_vein',shine,2,False)
 regolith(72+i,(.64,.52,.32),(0,0,.12),rock,600,False)
 for j in range(14):
  a=j*2.4;r=.41*sqrt(j/14);h=1.09-r*1.2+random.uniform(-.12,.09);w=random.uniform(.09,.17)
  if i==0:h*=1-.9*r;w*=1.52
  if i==2:w*=1.32;a=j*2.4
  if i==3:h*=1.12-.66*r
  x,y=r*cos(a),r*sin(a)
  q=Quaternion((0,0,1),a)@Quaternion((0,1,0),r*1.65)@Quaternion((0,0,1),.8 if i==2 else .1*j)
  p=Vector((x,y,.16))
  n=[4,6,5,4][i]
  def prism(start,end,b,t,m):
   loft(p,[[(w*f*cos(k*tau/n),w*f*sin(k*tau/n)*(.34 if i==2 else 1),h*z) for k in range(n)] for z,f in [(start,b),(end,t)]],m,q)
   if m==body:M[-2-j%(n-1)]=facet
  if i==0:
   split=random.uniform(.4,.89);prism(0,split,.81,1,body);prism(split,split+.03,1,1,hot);prism(split+.03,.98,1,1.08,body);prism(.98,1,1.08,.88,facet)
  elif i==3:
   prism(0,.5,.27,1.2,body);prism(.5,.58,1.2,1.13,hot);prism(.58,.89,1.13,.4,body);prism(.89,1,.4,.01,hot)
  else:
   split=random.uniform(.24,.69);prism(0,split,.72,.98,body);prism(split,split+.025,.98,1,hot);prism(split+.025,.83,1,.9,body);prism(.83,1,.9,.04,hot if j%3==0 else body)
 for j in range(6):
  a=j*1.047; p=Vector((.42*cos(a),.39*sin(a),.17));w=.092;h=.22+j*.029;q=Quaternion((0,0,1),a)@Quaternion((0,1,0),.83);prism(0,1,1,.3,body)
 mesh(key);pos[key]=((i%2-.5)*2.45,0,1.02-(i//2)*1.98)
finish('minerals',[('veins',layout(pos,(2,-14,4)),(0,0,.63),6.15)])
