import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Catalog, SOL_ID } from '../src/galaxy/catalog.ts';
import { buildSystem } from '../src/galaxy/system.ts';
import { COMMODITIES } from '../src/game/data.ts';
import { CREW_MAX, WING_MAX, candidates } from '../src/game/crew.ts';
import { market, missionBoard, portsOf, pushMarket, type Pressure } from '../src/game/economy.ts';

const bin = gunzipSync(readFileSync('public/data/stars.bin'));
const extra = JSON.parse(gunzipSync(readFileSync('public/data/stars.json.gz.bin')).toString());
const catalog = new Catalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), extra);
const system = buildSystem(catalog.byId(SOL_ID)!, []);
const ports = portsOf(system);
const NOW = 1_800_000_000;

describe('markets', () => {
  it('never pays more for goods than the same port charges', () => {
    for (const port of ports)
      for (let i = 0; i < 40; i++)
        for (const q of market(port, NOW + i * 700, {}))
          if (q.buy) expect(q.sell).toBeLessThanOrEqual(q.buy);
  });

  it('has a profitable run between two ports of the home system', () => {
    const all = ports.map((p) => market(p, NOW, {}));
    const best = Math.max(
      ...all.flatMap((from) =>
        from.flatMap((q, i) => (q.buy && q.stock ? all.map((to) => to[i]!.sell / q.buy) : [])),
      ),
    );
    expect(best).toBeGreaterThan(1.2);
  });

  it('drops the price as a player sells, then recovers', () => {
    const port = ports[0]!;
    const price = (p: Pressure, now: number) =>
      market(port, now, p).find((q) => q.id === 'ferrite')!.sell;
    const pressure: Pressure = {};
    const before = price(pressure, NOW);
    pushMarket(pressure, port.id, 'ferrite', 200, NOW);
    expect(price(pressure, NOW)).toBeLessThan(before);
    const later = NOW + 12 * 3600;
    expect(Math.abs(price(pressure, later) - price({}, later))).toBeLessThanOrEqual(1);
  });
});

describe('contracts', () => {
  it('only offers work that can be finished in the system', () => {
    const places = new Set([
      ...ports.map((p) => p.id),
      ...system.bodies.map((b) => b.id),
      ...system.fields.map((f) => f.id),
    ]);
    for (const port of ports) {
      const jobs = missionBoard(system, port, NOW);
      expect(jobs.length).toBeGreaterThan(2);
      expect(new Set(jobs.map((j) => j.id)).size).toBe(jobs.length);
      for (const job of jobs) {
        expect(places.has(job.target)).toBe(true);
        expect(job.reward).toBeGreaterThan(0);
        if (job.kind === 'haul') expect(job.target).not.toBe(port.id);
        if (job.kind === 'ore') expect(COMMODITIES[job.commodity!].mined).toBe(true);
      }
    }
  });

  it('shows the same board to everyone in the same window', () => {
    expect(missionBoard(system, ports[0]!, NOW)).toEqual(missionBoard(system, ports[0]!, NOW + 5));
  });
});

describe('longer contracts', () => {
  const boards = Array.from({ length: 30 }, (_, i) =>
    ports.map((port) => ({ port, jobs: missionBoard(system, port, NOW + i * 7200) })),
  ).flat();
  const stations = new Set(system.stations.map((s) => s.id));
  const of = (kind: string) =>
    boards.flatMap(({ port, jobs }) =>
      jobs.filter((j) => j.kind === kind).map((job) => ({ port, job })),
    );

  it('all turn up', () => {
    for (const kind of ['smuggle', 'convoy', 'recover']) expect(of(kind).length).toBeGreaterThan(9);
  });

  it('send convoys from one station to another', () => {
    for (const { port, job } of of('convoy')) {
      expect(stations.has(port.id)).toBe(true);
      expect(stations.has(job.target)).toBe(true);
      expect(job.target).not.toBe(port.id);
      expect(job.origin).toBe(port.id);
    }
  });

  it('never ask for crates to be smuggled to where they are', () => {
    for (const { port, job } of of('smuggle')) {
      expect(job.target).not.toBe(port.id);
      expect(job.units).toBeGreaterThan(0);
    }
  });
});

describe('pilots for hire', () => {
  it('are three different people who stay for the hour', () => {
    for (const port of ports) {
      const list = candidates(port, NOW);
      expect(candidates(port, NOW + 1)).toEqual(list);
      expect(new Set(list.map((c) => c.id)).size).toBe(3);
      expect(new Set(list.map((c) => c.line)).size).toBe(3);
      for (const c of list) {
        expect(c.skill).toBeGreaterThanOrEqual(0.2);
        expect(c.skill).toBeLessThanOrEqual(0.85);
        expect(c.cut).toBeGreaterThan(0.05);
        expect(c.cut).toBeLessThan(0.3);
        expect(c.fee).toBeGreaterThan(900);
      }
      // One of them is within reach of a pilot who has just started.
      expect(Math.min(...list.map((c) => c.fee))).toBeLessThan(6500);
    }
    expect(candidates(ports[0]!, NOW + 3600)).not.toEqual(candidates(ports[0]!, NOW));
    expect(WING_MAX).toBeLessThan(CREW_MAX);
  });
});
