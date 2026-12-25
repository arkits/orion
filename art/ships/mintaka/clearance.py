"""Check vertical clearance at the centre and edges of each walk strip in the exported GLB."""
import json, struct
from pathlib import Path
import numpy as np
base=Path(__file__).resolve().parents[3]/'public/models/mintaka'
raw=base.with_suffix('.glb').read_bytes()
meta=json.loads(base.with_suffix('.json').read_text())
n=struct.unpack_from('<I',raw,12)[0]
doc=json.loads(raw[20:20+n])
def read(i):
    a=doc['accessors'][i]
    v=doc['bufferViews'][a['bufferView']]
    size=3 if a['type']=='VEC3' else 1
    return np.frombuffer(raw,{5123:'<u2',5125:'<u4',5126:'<f4'}[a['componentType']],size*a['count'],28+n+v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,3)
faces=[]
def visit(i,origin):
    node=doc['nodes'][i]
    if node['name']=='door_0':return
    origin=origin+np.array(node.get('translation',[0,0,0]))
    if 'mesh' in node:
        for p in doc['meshes'][node['mesh']]['primitives']:
            faces.append(read(p['attributes']['POSITION'])[read(p['indices'])]+origin)
    for child in node.get('children',[]):visit(child,origin)
for i in doc['scenes'][0]['nodes']:visit(i,np.zeros(3))
a,b,c=np.concatenate(faces).transpose((1,0,2))
bx,by,bz=(b-a).T;cx,cy,cz=(c-a).T
det=bx*cz-bz*cx;det[abs(det)<1e-10]=np.nan
for w in meta['walk']:
    low=100
    for x in np.linspace(w['min'][0],w['max'][0],5):
        for z in np.linspace(w['min'][1],w['max'][1],13):
            u=((x-a[:,0])*cz-(z-a[:,2])*cx)/det;v=((z-a[:,2])*bx-(x-a[:,0])*bz)/det
            h=a[:,1]+by*u+cy*v
            floor=-.92-1.56*max(0,z-5.5)/2.1
            ok=(u>=0)&(v>=0)&(u+v<=1)&(h>floor+.055)
            if ok.any() and min(h[ok])-floor<low:low=min(h[ok])-floor;where=(x,z)
    print(w['id'],round(low,3),where if low<100 else 'open')
    assert low>=2.1, 'Insufficient headroom in '+w['id']
