"""Check exported triangle orientation, display UVs, and material bindings."""
import struct,json,numpy as np
from pathlib import Path
b=(Path(__file__).resolve().parents[3]/'public/models/alnitak.glb').read_bytes()
n=struct.unpack_from('I',b,12)[0]
g=json.loads(b[20:20+n])
def acc(i):
 a=g['accessors'][i]
 v=g['bufferViews'][a['bufferView']]
 d={5126:'f',5123:'H',5125:'I'}[a['componentType']]
 size={'VEC3':3,'VEC2':2,'SCALAR':1}[a['type']]
 return np.frombuffer(b,d,a['count']*size,28+n+v['byteOffset']+a.get('byteOffset',0)).reshape(-1,size)
screens=set()
bad=0
for m in g['meshes']:
 for p in m['primitives']:
  t=acc(p['indices']).reshape(-1,3)
  a=acc(p['attributes']['POSITION'])[t]
  v=acc(p['attributes']['NORMAL'])[t]
  assert np.all(np.isfinite(a)) and np.all(np.isfinite(v))
  normal=np.cross(a[:,1]-a[:,0],a[:,2]-a[:,0])
  misaligned=(v.mean(1)*normal).sum(1)<-1e-8
  if misaligned.any():print(m['name'],a[misaligned].mean(1))
  bad+=misaligned.sum()
  name=g['materials'][p['material']]['name']
  if name.startswith('SCREEN_'):
   screens.add(name)
   uv=acc(p['attributes']['TEXCOORD_0'])
   assert np.array_equal(uv,[[0,1],[1,1],[1,0],[0,0]])
   assert np.all(normal[:,2]>0)
assert screens=={'SCREEN_LEFT','SCREEN_CENTER','SCREEN_RIGHT'}
assert len(g['images'])==4
assert not bad,bad
print('Normals, display UVs, embedded image count OK')
