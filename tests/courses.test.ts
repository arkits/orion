import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Catalog, SOL_ID } from '../src/galaxy/catalog.ts';
import { buildSystem } from '../src/galaxy/system.ts';
import type { Body, CourseSpec } from '../src/galaxy/types.ts';
import { SHIPS } from '../src/game/data.ts';
import { courseBest, keepCourse, medalFor, medalTime, parTime } from '../src/game/records.ts';
import { carveCourse, type Cut } from '../src/planet/course.ts';
import { Heightmap } from '../src/planet/heightmap.ts';
import { Terrain } from '../src/planet/terrain.ts';

const buffer = (path: string) => {
  const b = gunzipSync(readFileSync(path));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
};
const extra = JSON.parse(gunzipSync(readFileSync('public/data/stars.json.gz.bin')).toString());
const catalog = new Catalog(buffer('public/data/stars.bin'), extra);
const system = buildSystem(catalog.byId(SOL_ID)!, []);

/** The same steps a world goes through when it loads. */
function carve(body: Body, spec: CourseSpec, map: Heightmap | null): { land: Terrain; cut: Cut } {
  const raw = new Terrain(body.terrain, map);
  const p = carveCourse(spec, body.radius, (x, y, z) => raw.raw(x, y, z, 40), raw.hasSea);
  const land = new Terrain({ ...body.terrain, cuts: [p] }, map);
  return { land, cut: land.cuts[0]! };
}

const mars = system.bodies.find((b) => b.id === 'sol/mars')!;
const moon = system.bodies.find((b) => b.id === 'sol/moon')!;
const runs = [
  carve(mars, mars.courses[0]!, new Heightmap(buffer('public/planets/mars.height.bin'))),
  carve(moon, moon.courses[0]!, new Heightmap(buffer('public/planets/moon.height.bin'))),
];

describe('canyons and caves', () => {
  it('are found in the home system, one kind at a time', () => {
    const all = system.bodies.flatMap((b) => b.courses);
    expect(all.length).toBe(6);
    expect(new Set(all.map((c) => c.id)).size).toBe(6);
    expect(new Set(all.map((c) => c.kind)).size).toBe(2);
  });

  it('are cut to the depth they claim, between walls', () => {
    const d = { x: 0, y: 0, z: 0 };
    for (const { land, cut } of runs)
      for (let u = 12; u < cut.count - 12; u += 5) {
        cut.place(u, 0, d);
        const floor = cut.floorAt(u);
        expect(Math.abs(land.height(d.x, d.y, d.z) - floor)).toBeLessThan(12);
        for (const side of [-1, 1]) {
          cut.place(u, side * (cut.p.half + cut.p.wall * 1.5), d);
          expect(land.height(d.x, d.y, d.z) - floor).toBeGreaterThan(cut.depthAt(u) * 0.6);
        }
      }
  });

  it('say where a ship is along them', () => {
    const d = { x: 0, y: 0, z: 0 };
    for (const { cut } of runs)
      for (const [u, side] of [
        [20.5, 30],
        [60.25, -45],
      ] as const) {
        cut.place(u, side, d);
        const at = cut.near(d.x, d.y, d.z)!;
        expect(Math.abs(at.u - u)).toBeLessThan(0.3);
        expect(Math.abs(at.side - side)).toBeLessThan(6);
      }
  });

  it('hang every gate in open air', () => {
    const d = { x: 0, y: 0, z: 0 };
    const up = 30;
    for (const { land, cut } of runs) {
      expect(cut.gates.length).toBeGreaterThan(15);
      for (const g of cut.gates) {
        cut.place(g.u, g.side, d);
        const at = { ...cut.near(d.x, d.y, d.z)! };
        const height = cut.floorAt(g.u) + g.rise;
        expect(height - land.height(d.x, d.y, d.z)).toBeGreaterThan(up);
        if (cut.under(g.u, g.side) > 0)
          expect(cut.vault(d.x, d.y, d.z, at.side, at.depth)).toBeGreaterThan(g.rise + up);
      }
    }
  });

  it('ask for times a ship can fly, and more of a slower one', () => {
    for (const { cut } of runs) {
      const [from, to] = [cut.gates[0]!.u, cut.gates.at(-1)!.u];
      const metres = (to - from) * cut.p.step;
      const par = parTime(cut.p, from, to, SHIPS.mintaka);
      expect(par).toBeGreaterThan(metres / SHIPS.mintaka.boost);
      expect(par).toBeLessThan(120);
      expect(parTime(cut.p, from, to, SHIPS.alnilam)).toBeGreaterThan(par);
    }
  });
});

describe('course records', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });

  it('give the medal the clock earned', () => {
    expect([50, 60, 75, 90].map((t) => medalFor(t, 50))).toEqual([3, 2, 1, 0]);
    for (const m of [1, 2, 3] as const) expect(medalFor(medalTime(m, 50), 50)).toBe(m);
  });

  it('keep only the fastest run, for each ship', () => {
    const run = (time: number) => ({ time, splits: [1], ghost: [2] });
    expect(keepCourse('a', 'mintaka', run(40))).toBe(true);
    expect(keepCourse('a', 'mintaka', run(41))).toBe(false);
    expect(keepCourse('a', 'alnitak', run(44))).toBe(true);
    expect(keepCourse('a', 'mintaka', run(39))).toBe(true);
    expect(courseBest('a', 'mintaka')!.time).toBe(39);
    expect(courseBest('a', 'alnitak')!.time).toBe(44);
    expect(courseBest('b', 'mintaka')).toBeNull();
  });

  it('survive a damaged store', () => {
    store.set('orion.courses.1', '{"a":');
    expect(courseBest('a', 'mintaka')).toBeNull();
  });
});
