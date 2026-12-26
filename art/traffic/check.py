"""Check the exterior contract independently of the player-only model checks."""
import sys,json,struct,os,io
from PIL import Image
os.chdir(os.path.dirname(os.path.abspath(__file__)))
for name in sys.argv[1:]:
 base='../raw/'+name
 side=json.load(open(base+'.json'))
 assert side['id']==name
 for lod in [False,True]:
  path=base+('_lod' if lod else '')+'.glb'
  with open(path,'rb') as f:
   f.seek(12);n=struct.unpack('<I',f.read(4))[0];f.seek(20);g=json.loads(f.read(n))
   binary=f.tell()+8
   for im in g['images']:
    view=g['bufferViews'][im['bufferView']]
    f.seek(binary+view.get('byteOffset',0))
    assert Image.open(io.BytesIO(f.read(view['byteLength']))).size==((512,512) if lod else (2048,2048))
  assert g['nodes'][g['scenes'][0]['nodes'][0]]['name']=='hull'
  ps=[p for m in g['meshes'] for p in m['primitives']]
  tris=sum(g['accessors'][p['indices']]['count']//3 for p in ps)
  print(path,tris,len(ps),os.stat(path).st_size)
  assert tris<=(3000 if lod else 45000)*(2 if name=='freighter' else 1)
  assert os.stat(path).st_size<14000000 and len(ps)<=(3 if lod else 10)
  for f in (min,max):
   k=f.__name__
   values=[g['accessors'][p['attributes']['POSITION']][k] for p in ps]
   assert all(abs(f(axis)-v)<.0001 for axis,v in zip(zip(*values),side['bounds'][k]))
  required=['EMIT_ENGINE'] if lod else ['EMIT_ENGINE','EMIT_ACCENT','EMIT_WHITE','NAV_RED','NAV_GREEN','NAV_WHITE']
  assert sorted(m['name'] for m in g['materials'])==sorted(required+[name+' enamel'])
  skin=next(m for m in g['materials'] if m['name']==name+' enamel')
  assert len(g['images'])==(1 if lod else 3)
  if not lod:assert 'occlusionTexture' in skin and 'normalTexture' in skin and 'metallicRoughnessTexture' in skin['pbrMetallicRoughness']
 expected={'thruster_main_'+str(i) for i in range(4 if name=='freighter' else 2)}
 assert set(side['anchors'])==expected|{'prospector':{'mining'},'warden':{'gun_0','gun_1'}}.get(name,set())
 for key,a in side['anchors'].items():
  assert a['dir']==[0,0,1 if key.startswith('thruster') else -1]
  assert all(l-.01<=p<=h+.01 for l,p,h in zip(side['bounds']['min'],a['pos'],side['bounds']['max']))
