import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read=(name)=>readFileSync(new URL('../../public/models/'+name,import.meta.url))
const sidecar=name=>JSON.parse(read(name+'.json'))
function model(name){
 const b=read(name+'.glb'),end=20+b.readUInt32LE(12),g=JSON.parse(b.subarray(20,end))
 function data(id){
  const a=g.accessors[id],v=g.bufferViews[a.bufferView],n={VEC2:2,VEC3:3,SCALAR:1}[a.type],T={5126:Float32Array,5123:Uint16Array,5125:Uint32Array}[a.componentType]
  assert(!v.byteStride)
  return new T(b.buffer,b.byteOffset+end+8+(v.byteOffset||0)+(a.byteOffset||0),n*a.count)
 }
 const roots=g.scenes[g.scene].nodes.map(i=>g.nodes[i].name)
 return {g,data,roots}
}
const station=sidecar('station')
assert.equal(station.pads.length,3)
assert.equal(station.approach.pos[2],station.hangar.min[2]-600)
for(const {min,max} of station.collision)assert(!min.every((v,i)=>v<station.hangar.max[i]&&max[i]>[-60,-23,-850][i]))
for(const id of ['station','station_lod']){
 const {g,data}=model(id)
 let hits=0
 for(const p of g.meshes[0].primitives){
  const xyz=data(p.attributes.POSITION),ix=data(p.indices)
  for(let i=0;i<ix.length;i+=3){
   const points=[0,1,2].map(j=>xyz.slice(ix[i+j]*3,ix[i+j]*3+3))
   // Clip to all six planes. A triangle's broad bounds can overlap a doorway at its corners.
   let poly=points
   for(const [axis,limit,sign] of [[0,-59.999,1],[0,59.999,-1],[1,-22.999,1],[1,22.999,-1],[2,-850,1],[2,-110.001,-1]]){
    const next=[]
    poly.forEach((a,j)=>{
     const b=poly[(j+1)%poly.length],u=(a[axis]-limit)*sign,v=(b[axis]-limit)*sign
     if(u>=0)next.push(a)
     if((u<0)!=(v<0))next.push(a.map((x,k)=>x+(b[k]-x)*u/(u-v)))
    })
    poly=next
    if(!poly.length)break
   }
   if(poly.length)hits++
  }
 }
 assert.equal(hits,0,id+' approach obstructions')
}
const out=model('outpost')
assert.deepEqual(out.roots.sort(),'pad hab refinery tower silo solar sign terminal crates lamp'.split(' ').sort())
for(const m of out.g.meshes){
 assert.equal(Math.min(...m.primitives.map(p=>out.g.accessors[p.attributes.POSITION].min[1])),-6)
 for(const p of m.primitives)if(out.g.materials[p.material].name.startsWith('SCREEN_')){
  assert.deepEqual([...out.data(p.attributes.TEXCOORD_0)].sort(),[0,0,0,0,1,1,1,1])
  assert.equal(out.data(p.indices).length,6)
 }
}
const pirate=model('raider'),meta=sidecar('raider')
assert.deepEqual(pirate.roots,['hull'])
for(const key of ['min','max'])meta.bounds[key].forEach((x,i)=>assert(Math.abs(x-Math[key](...pirate.g.meshes[0].primitives.map(p=>pirate.g.accessors[p.attributes.POSITION][key][i])))<.0001))
assert.deepEqual(model('props').roots.sort(),['container','hands','missile','tool'])
assert.equal(model('rocks').roots.length,17)
assert.equal(model('minerals').roots.length,4)
console.log('World asset contract checks passed')
