import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Catalog, SOL_ID } from '../src/galaxy/catalog.ts';
import { buildSystem } from '../src/galaxy/system.ts';
import { COMMODITIES } from '../src/game/data.ts';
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
