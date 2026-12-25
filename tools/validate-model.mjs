// Checks a model against docs/MODEL_SPEC.md. Usage: node tools/validate-model.mjs public/models/<id>
import { existsSync, readFileSync, statSync } from 'node:fs';

const base = process.argv[2]?.replace(/\.(glb|json)$/, '');
if (!base) {
  console.error('usage: node tools/validate-model.mjs public/models/<id>');
  process.exit(2);
}
const problems = [];
const check = (ok, message) => ok || problems.push(message);

function readGlb(path) {
  const buf = readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error(`${path} is not a GLB`);
  const length = buf.readUInt32LE(12);
  return JSON.parse(buf.toString('utf8', 20, 20 + length));
}

function triangles(gltf) {
  const perMesh = (gltf.meshes ?? []).map((mesh) =>
    mesh.primitives.reduce((sum, p) => {
      const accessor = gltf.accessors[p.indices ?? p.attributes.POSITION];
      return sum + accessor.count / 3;
    }, 0),
  );
  return (gltf.nodes ?? []).reduce(
    (sum, n) => sum + (n.mesh === undefined ? 0 : perMesh[n.mesh]),
    0,
  );
}

const gltf = readGlb(`${base}.glb`);
const nodes = new Set((gltf.nodes ?? []).map((n) => n.name));
const materials = (gltf.materials ?? []).map((m) => m.name);
const tris = Math.round(triangles(gltf));
const size = statSync(`${base}.glb`).size / 1e6;
console.log(
  `${base}.glb: ${tris} triangles, ${size.toFixed(1)} MB, ${materials.length} materials, ${(gltf.images ?? []).length} images`,
);
console.log(`  materials: ${materials.join(', ')}`);

if (existsSync(`${base}.json`)) {
  const meta = JSON.parse(readFileSync(`${base}.json`, 'utf8'));
  for (const name of ['hull', 'interior', 'gear', 'ramp'])
    check(nodes.has(name), `missing node "${name}"`);
  for (const name of ['GLASS', 'EMIT_ENGINE', 'EMIT_ACCENT', 'EMIT_WHITE'])
    check(
      materials.some((m) => m?.startsWith(name)),
      `missing material "${name}"`,
    );
  check(
    materials.some((m) => m?.startsWith('SCREEN_')),
    'missing a SCREEN_* material',
  );
  const a = meta.anchors ?? {};
  for (const name of [
    'seat',
    'seatExit',
    'camera',
    'rampFoot',
    'thruster_main_0',
    'thruster_vtol_0',
    'gun_0',
    'gun_1',
    'light_0',
  ])
    check(a[name]?.pos?.length === 3, `missing anchor "${name}"`);
  check(
    Object.keys(a).filter((k) => k.startsWith('light_')).length <= 6,
    'more than 6 light_* anchors',
  );
  check(typeof meta.groundY === 'number' && meta.groundY < 0, 'groundY must be a negative number');
  check(typeof meta.ramp?.closedAngle === 'number', 'ramp.closedAngle missing');
  for (const id of Object.keys(meta.doors ?? {})) check(nodes.has(id), `door "${id}" has no node`);

  const walk = meta.walk ?? [];
  const floorAt = (w, x, z) => {
    if (typeof w.floor === 'number') return w.floor;
    const i = w.axis === 'x' ? 0 : 1;
    const t = ((i ? z : x) - w.min[i]) / (w.max[i] - w.min[i]);
    return w.floor[0] + (w.floor[1] - w.floor[0]) * Math.min(1, Math.max(0, t));
  };
  const holds = (w, [x, , z]) =>
    x >= w.min[0] - 0.05 && x <= w.max[0] + 0.05 && z >= w.min[1] - 0.05 && z <= w.max[1] + 0.05;
  const link = (p, q) => {
    const x0 = Math.max(p.min[0], q.min[0]),
      x1 = Math.min(p.max[0], q.max[0]);
    const z0 = Math.max(p.min[1], q.min[1]),
      z1 = Math.min(p.max[1], q.max[1]);
    if (x1 - x0 < 0.25 || z1 - z0 < 0.25) return false;
    const pts = [
      [x0, z0],
      [x1, z1],
      [(x0 + x1) / 2, (z0 + z1) / 2],
    ];
    return pts.some(([x, z]) => Math.abs(floorAt(p, x, z) - floorAt(q, x, z)) < 0.45);
  };
  const start = walk.findIndex((w) => a.seatExit && holds(w, a.seatExit.pos));
  check(start >= 0, 'seatExit is outside every walk area');
  const seen = new Set(start >= 0 ? [start] : []);
  for (const i of seen) walk.forEach((w, j) => !seen.has(j) && link(walk[i], w) && seen.add(j));
  walk.forEach((w, i) => check(seen.has(i), `walk area "${w.id}" cannot be reached from seatExit`));
  check(
    walk.some((w, i) => seen.has(i) && a.rampFoot && holds(w, a.rampFoot.pos)),
    'rampFoot cannot be reached',
  );

  check(existsSync(`${base}_lod.glb`), 'missing the _lod.glb');
}
if (existsSync(`${base}_lod.glb`)) {
  const lod = Math.round(triangles(readGlb(`${base}_lod.glb`)));
  console.log(`${base}_lod.glb: ${lod} triangles`);
  check(lod <= 9500, `LOD has ${lod} triangles, budget is 9000`);
}
if (problems.length) {
  console.error(problems.map((p) => `  FAIL ${p}`).join('\n'));
  process.exit(1);
}
console.log('  OK');
