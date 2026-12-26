from mathutils.bvhtree import BVHTree
def check(groups):
 bodies=[]
 for pieces in groups.values():
  for pts,fs,m in pieces:
   a,b=[V([f(v[i] for v in pts) for i in range(3)]) for f in (min,max)]
   bodies.append((a,b,BVHTree.FromPolygons(pts,fs),m))
 sets=[{i} for i in range(len(bodies))]
 for i,(a,b,t,m) in enumerate(bodies):
  for j in range(i):
   if j in sets[i]:continue
   c,d,u,_=bodies[j]
   if a.x>d.x or a.y>d.y or a.z>d.z or b.x<c.x or b.y<c.y or b.z<c.z:continue
   if t.overlap(u):
    group=sets[i]|sets[j]
    for k in group:sets[k]=group
 for i,(a,b,t,m) in enumerate(bodies):
  if i!=min(sets[i]) or len(sets[i])>len(bodies)//2:continue
  print('CHECK',ship,len(sets[i]),m,[(round(v,2),round(w,2)) for v,w in zip(a,b)])
