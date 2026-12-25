import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Catalog, SOL_ID, regionName, starDistance } from '../src/galaxy/catalog.ts';
import { GAME_AU, SCALE } from '../src/galaxy/scale.ts';
import { SUN, starDensity } from '../src/galaxy/density.ts';
import { julianDate } from '../src/galaxy/sol.ts';
import { buildSystem } from '../src/galaxy/system.ts';

const bin = gunzipSync(readFileSync('public/data/stars.bin'));
const extra = JSON.parse(gunzipSync(readFileSync('public/data/stars.json.gz.bin')).toString());
const catalog = new Catalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), extra);
const sol = catalog.byId(SOL_ID)!;
const find = (name: string) => catalog.search(name, 1)[0]!;

describe('catalogue', () => {
  it('finds stars by the names people use', () => {
    const typed = {
      'Tau Ceti': 'Tau Cet',
      'epsilon eridani': 'Ran',
      'Alpha Centauri': 'Rigil Kentaurus',
      'Proxima Centauri': 'Proxima Centauri',
      'Gliese 581': 'Gl 581',
      sirius: 'Sirius',
    };
    for (const [q, name] of Object.entries(typed)) expect(find(q)?.name, q).toBe(name);
  });

  it('puts famous stars at their measured distances', () => {
    expect(starDistance(find('Sirius').pos, SUN)).toBeCloseTo(8.6, 0);
    expect(starDistance(find('Vega').pos, SUN)).toBeCloseTo(25, 0);
    expect(find('Betelgeuse').spectral).toBe('M');
  });

  it('knows real exoplanets', () => {
    const planets = catalog.planetsOf(find('TRAPPIST-1'));
    expect(planets.map((p) => p[0])).toEqual(['b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });

  it('generates the same sector every time', () => {
    const ids = catalog.sector(40, 0, 12).map((s) => s.id + s.name);
    const fresh = new Catalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), extra);
    expect(fresh.sector(40, 0, 12).map((s) => s.id + s.name)).toEqual(ids);
    const star = catalog.sector(40, 0, 12)[0]!;
    expect(catalog.byId(star.id)).toEqual(star);
  });

  it('adds no invented stars near the Sun', () => {
    expect(catalog.near(SUN, 40).every((s) => s.real)).toBe(true);
  });
});

describe('density', () => {
  it('matches the solar neighbourhood and thins out above the disc', () => {
    expect(starDensity(...SUN)).toBeGreaterThan(0.003);
    expect(starDensity(...SUN)).toBeLessThan(0.007);
    expect(starDensity(SUN[0], 4000, 0)).toBeLessThan(starDensity(...SUN) / 20);
    expect(starDensity(0, 0, 0)).toBeGreaterThan(1);
  });

  it('places the Sun in the Orion Spur', () => {
    expect(regionName(SUN)).toBe('Orion Spur');
  });
});

describe('systems', () => {
  it('builds Sol with planets at the right distance and Earth where it should be', () => {
    const system = buildSystem(sol, [], Date.UTC(2000, 2, 20, 7, 35));
    const earth = system.bodies.find((b) => b.name === 'Earth')!;
    expect(earth.position.length() / GAME_AU).toBeCloseTo(0.996, 2);
    // At the March equinox the Sun sits at ecliptic longitude 0, so Earth is at 180 degrees.
    expect(
      earth.position
        .clone()
        .normalize()
        .dot(new Vector3(-1, 0, 0)),
    ).toBeGreaterThan(0.9999);
    expect(earth.gravity).toBeCloseTo(9.82, 1);
    expect(earth.period / 86400).toBeCloseTo(365.3, 0);
    expect(julianDate(Date.UTC(2000, 0, 1, 12))).toBe(2451545);
  });

  it('keeps planets at 1:10, moons at 1:6 and stars at full size', () => {
    const system = buildSystem(sol, []);
    const body = (name: string) => system.bodies.find((b) => b.name === name)!;
    expect(body('Earth').radius).toBeCloseTo(637100, 0);
    expect(body('Jupiter').radius).toBeCloseTo(6991100, 0);
    expect(body('Moon').radius).toBeCloseTo(1737400 / 6, 0);
    expect(system.stars[0]!.radius).toBe(6.957e8);
    expect(body('Moon').position.distanceTo(body('Earth').position)).toBeCloseTo(3.844e7, -3);
    expect(SCALE).toMatchObject({ distance: 0.1, planet: 0.1, moon: 1 / 6, star: 1 });
  });

  it('leaves room between everything it packs closer together', () => {
    const near = catalog.near(SUN, 60).filter((s) => catalog.planetsOf(s).length);
    const stars = [sol, ...near, ...catalog.sector(-1200, 0, 30)];
    for (const star of stars) {
      const { bodies, stations, stars: suns } = buildSystem(star, catalog.planetsOf(star));
      for (const a of bodies) {
        expect(a.position.length() - a.radius, a.name).toBeGreaterThan(suns[0]!.radius * 1.5);
        for (const b of bodies)
          if (a !== b)
            expect(a.position.distanceTo(b.position), `${a.name} and ${b.name}`).toBeGreaterThan(
              (a.rings?.outer ?? a.radius) + b.radius,
            );
      }
      for (const s of stations)
        expect(s.position.distanceTo(s.body!.position)).toBeGreaterThan(
          s.body!.radius + (s.body!.atmosphere?.height ?? 0),
        );
    }
  });

  it('points the sky the right way round from Sol', () => {
    const system = buildSystem(sol, []);
    const dir = (name: string) => {
      const p = find(name).pos;
      return new Vector3(p[0] - SUN[0], p[1] - SUN[1], p[2] - SUN[2])
        .applyQuaternion(system.skyRotation)
        .normalize();
    };
    // Regulus lies on the ecliptic; Polaris is 66 degrees above it.
    expect(Math.abs(dir('Regulus').y)).toBeLessThan(0.02);
    expect(dir('Polaris').y).toBeCloseTo(Math.sin((66.1 * Math.PI) / 180), 2);
  });

  it('is deterministic for generated stars and gives them sane worlds', () => {
    const stars = catalog.sector(-1200, 0, 30).concat(catalog.sector(-1335, 1, 14));
    expect(stars.length).toBeGreaterThan(5);
    for (const star of stars) {
      const a = buildSystem(star, []);
      const b = buildSystem(star, []);
      expect(b.bodies.map((x) => [x.name, x.kind, x.radius])).toEqual(
        a.bodies.map((x) => [x.name, x.kind, x.radius]),
      );
      for (const body of a.bodies) {
        expect(body.radius).toBeGreaterThan(1e4);
        expect(body.position.length()).toBeGreaterThan(a.stars[0]!.radius);
        expect(Number.isFinite(body.gravity)).toBe(true);
      }
    }
  });
});
