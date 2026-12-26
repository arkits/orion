import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng.ts';
import { makeTerrain } from '../src/galaxy/bodies.ts';
import { latLon } from '../src/galaxy/latlon.ts';
import { N, buildChunk, chunkIndices, dirToFace, faceToDir } from '../src/planet/chunk.ts';
import { Heightmap } from '../src/planet/heightmap.ts';
import { Terrain } from '../src/planet/terrain.ts';

const load = (name: string) => {
  const b = gunzipSync(readFileSync(`public/planets/${name}.height.bin`));
  return new Heightmap(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer);
};
const out = { height: 0, slope: 0 };

describe('real elevation', () => {
  it('has Everest, the Mariana Trench and Olympus Mons in the right places', () => {
    const earth = load('earth');
    earth.sample(...latLon(27.95, 86.9), out, 6.371e6);
    expect(out.height).toBeGreaterThan(4500);
    earth.sample(...latLon(11.35, 142.2), out, 6.371e6);
    expect(out.height).toBeLessThan(-6500);
    const mars = load('mars');
    mars.sample(...latLon(18.4, -133.5), out, 3.39e6);
    expect(out.height).toBeGreaterThan(18000);
  });
});

describe('cube sphere', () => {
  it('round-trips directions', () => {
    const rng = new Rng(5);
    const d = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 500; i++) {
      const [x, y, z] = rng.unitVector();
      const f = dirToFace(x, y, z);
      faceToDir(f.face, f.u, f.v, d);
      expect(Math.hypot(d.x - x, d.y - y, d.z - z)).toBeLessThan(1e-9);
    }
  });

  it('winds every chunk triangle outward', () => {
    const terrain = new Terrain({ ...makeTerrain('barren', 1e6, 200, new Rng(1)), relief: 0 });
    const index = chunkIndices().slice(0, N * N * 6);
    for (let face = 0; face < 6; face++) {
      const c = buildChunk(terrain, face, 1, 0, 1);
      const p = (i: number) => [0, 1, 2].map((a) => c.position[index[i]! * 3 + a]! + c.center[a]!);
      const [a, b, d] = [p(0), p(1), p(2)];
      const u = b!.map((v, i) => v - a![i]!);
      const w = d!.map((v, i) => v - a![i]!);
      const n = [
        u[1]! * w[2]! - u[2]! * w[1]!,
        u[2]! * w[0]! - u[0]! * w[2]!,
        u[0]! * w[1]! - u[1]! * w[0]!,
      ];
      expect(n[0]! * a![0]! + n[1]! * a![1]! + n[2]! * a![2]!).toBeGreaterThan(0);
      expect(c.normal[0]! * a![0]! + c.normal[1]! * a![1]! + c.normal[2]! * a![2]!).toBeGreaterThan(
        0,
      );
    }
  });
});

describe('procedural terrain', () => {
  it('stays within plausible relief and is smooth at walking scale', () => {
    for (const kind of ['terran', 'desert', 'barren', 'lava', 'ice', 'toxic'] as const) {
      const terrain = new Terrain(makeTerrain(kind, 4e6, 240, new Rng(9)));
      const rng = new Rng(3);
      for (let i = 0; i < 300; i++) {
        const [x, y, z] = rng.unitVector();
        const h = terrain.height(x, y, z);
        expect(Math.abs(h)).toBeLessThan(26000);
        const near = terrain.height(x, y + 0.25 / 4e6, z);
        expect(Math.abs(near - h)).toBeLessThan(1.5);
      }
    }
  });

  it('levels the ground around a settlement', () => {
    const params = makeTerrain('desert', 4e6, 240, new Rng(9));
    params.sites.push({ dir: [1, 0, 0], radius: 200, height: 1234 });
    expect(new Terrain(params).height(1, 20 / 4e6, 0)).toBeCloseTo(1234, 5);
  });
});
