import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from geology import *
m=[mat('Carbonaceous','706769'),mat('Basalt','646776'),mat('Olivine','827567')]
pos={};low={}
for i in range(6):
 scale=[(1,.87,.8),(.84,.85,1.07),(1.18,.62,.78),(.9,1,.67),(1.05,.86,.95),(.78,.67,1.1)][i]
 for suffix,n in [('',2500),('_lod',250)]:
  name='asteroid_'+str(i)+suffix
  regolith(i+12,scale,(0,0,0),m[i%3],n)
  mesh(name)
  p=((i%3-1)*2.64,0,1.65-i//3*2.5)
  pos[name]=None if suffix else p;low[name]=p if suffix else None
for i in range(5):
 name='boulder_'+str(i)
 regolith(33+i,(.59,.42,.34+.05*i),(0,0,.18),m[i%3],700,False)
 mesh(name);pos[name]=low[name]=((i-2)*1.45,0,-3.13)
finish('rocks',[(tag,layout(table,(0,-12,2)),(0,0,-.45),11.2) for tag,table in [('field',pos),('lod',low)]])
