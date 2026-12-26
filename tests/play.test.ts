import { Quaternion, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Catalog, SOL_ID } from '../src/galaxy/catalog.ts';
import { arrivalPoint, buildSystem } from '../src/galaxy/system.ts';
import type { Craft } from '../src/game/craft.ts';
import { MiningRig, type Seam } from '../src/game/mining.ts';
import {
  cargoSpace,
  cargoUsed,
  holdFree,
  loadProfile,
  newProfile,
  storeProfile,
} from '../src/game/save.ts';
import { Autoland, Fold } from '../src/game/travel.ts';
import { floorAt } from '../src/game/walker.ts';

/** The parts of a craft that travel code moves. */
const craftAt = (pos: Vector3) => {
  const rot = new Quaternion();
  const axis = (x: number, y: number, z: number) => new Vector3(x, y, z).applyQuaternion(rot);
  return {
    pos,
    rot,
    vel: new Vector3(),
    rate: new Vector3(),
    thrust: 0,
    hover: 0,
    boosting: 0,
    cruiseSpeed: 0,
    get forward() {
      return axis(0, 0, -1);
    },
    get up() {
      return axis(0, 1, 0);
    },
  } as unknown as Craft;
};

describe('saves', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });

  it('come back as they were written', () => {
    const p = newProfile('Test', 'sol', 'port');
    p.ships[0]!.cargo.ferrite = 3;
    expect(storeProfile(p)).toBe(true);
    expect(loadProfile()).toEqual(p);
  });

  it('from before the worlds shrank keep everything but the position', () => {
    const p = newProfile('Test', 'sol', 'port');
    p.credits = 77;
    const old = {
      ...p,
      version: 1,
      at: { kind: 'space', body: 'sol/earth', pos: [7e6, 0, 0], rot: [0, 0, 0, 1], landed: false },
    };
    store.set('orion.profile.1', JSON.stringify(old));
    const now = loadProfile()!;
    expect(now.credits).toBe(77);
    expect(now.version).toBe(2);
    expect(now.at).toEqual({ kind: 'arrival' });
  });

  it('are ignored when damaged', () => {
    store.set('orion.profile.1', '{"version":2,');
    expect(loadProfile()).toBeNull();
  });

  it('count sealed freight and hold upgrades against the space left', () => {
    const p = newProfile('Test', 'sol', 'port');
    const ship = p.ships[0]!;
    const space = cargoSpace(ship);
    ship.cargo.ferrite = 2;
    p.missions.push({ kind: 'haul', units: 3 } as (typeof p.missions)[number]);
    expect(cargoUsed(ship)).toBe(2);
    expect(holdFree(p)).toBe(space - 5);
    p.missions.push({ kind: 'smuggle', units: 4 } as (typeof p.missions)[number]);
    p.missions.push({ kind: 'convoy', units: 3 } as (typeof p.missions)[number]);
    expect(holdFree(p)).toBe(space - 9);
    p.missions.length = 1;
    ship.upgrades.hold = 1;
    expect(holdFree(p)).toBeGreaterThan(space - 5);
  });
});

describe('mining', () => {
  const seam = (): Seam => ({ key: 'a', ore: 'metal', left: 20, total: 20, size: 10 });
  const chargeTo = (rig: MiningRig, level: () => number) => {
    while (rig.charge < level()) if (rig.update(true, 1, 0.01)) throw new Error('burst early');
    return rig.update(false, 1, 0.01);
  };
  const count = (ore: [string, number][]) => ore.reduce((a, [, n]) => a + n, 0);

  it('pays most for letting go inside the band', () => {
    const rig = new MiningRig();
    const s = seam();
    rig.aim(s, new Vector3(), 10);
    const got = chargeTo(rig, () => (rig.lo + rig.hi) / 2)!;
    expect(got.result).toBe('clean');
    expect(count(got.ore)).toBe(9);
    expect(s.left).toBe(11);
  });

  it('wastes the rock when the charge runs over', () => {
    const rig = new MiningRig();
    const s = seam();
    rig.aim(s, new Vector3(), 10);
    let got = null;
    for (let i = 0; i < 2000 && !got; i++) got = rig.update(true, 1, 0.01);
    expect(got!.result).toBe('burst');
    expect(count(got!.ore)).toBe(0);
    expect(s.left).toBeLessThan(20);
  });
});

describe('travel', () => {
  const bin = gunzipSync(readFileSync('public/data/stars.bin'));
  const extra = JSON.parse(gunzipSync(readFileSync('public/data/stars.json.gz.bin')).toString());
  const catalog = new Catalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), extra);
  const system = buildSystem(catalog.byId(SOL_ID)!, []);

  it('folds to every body without passing through another', () => {
    const start = arrivalPoint(system);
    for (const body of system.bodies) {
      const side = start.clone().sub(body.position).normalize();
      const to = body.position.clone().addScaledVector(side, body.radius * 3);
      const craft = craftAt(start.clone());
      const fold = new Fold(craft, to, body.position, body.name, system);
      let done = false;
      for (let i = 0; i < 60 * 30 && !done; i++) {
        done = fold.step(craft, 1 / 60);
        for (const b of system.bodies)
          expect(craft.pos.distanceTo(b.position), `${body.name} via ${b.name}`).toBeGreaterThan(
            b.radius,
          );
      }
      expect(done).toBe(true);
      expect(craft.pos.distanceTo(to)).toBeLessThan(1);
    }
  });

  it('lands on a pad and stops there', () => {
    const craft = craftAt(new Vector3(900, 1500, -400));
    const pad = new Vector3(40, 0, 60);
    const auto = Autoland.surface(craft, new Vector3(0, 1, 0), 1500, 3, pad);
    let time = 0;
    let lowest = Infinity;
    while (!auto.step(craft, 1 / 60) && time < 120) {
      time += 1 / 60;
      lowest = Math.min(lowest, craft.pos.y);
    }
    expect(time).toBeLessThan(60);
    expect(lowest).toBeGreaterThan(2);
    expect(craft.pos.distanceTo(pad.clone().setY(3))).toBeLessThan(0.5);
    expect(craft.vel.length()).toBeLessThan(6);
  });

  it('flies over a ridge between it and the pad', () => {
    const craft = craftAt(new Vector3(0, 250, 4000));
    const up = new Vector3(0, 1, 0);
    const ridge = (p: Vector3) => 700 * Math.exp(-(((p.z - 2000) / 500) ** 2));
    const pad = new Vector3(0, 0, 0);
    const over = (p: Vector3) => p.y - ridge(p);
    const auto = Autoland.surface(craft, up, 250, 3, pad, over);
    let time = 0;
    let lowest = Infinity;
    while (!auto.step(craft, 1 / 60) && time < 120) {
      time += 1 / 60;
      if (craft.pos.z > 200) {
        lowest = Math.min(lowest, over(craft.pos));
        expect(craft.up.dot(up)).toBeGreaterThan(0.7);
      }
    }
    expect(lowest).toBeGreaterThan(60);
    expect(craft.pos.distanceTo(new Vector3(0, 3, 0))).toBeLessThan(0.5);
  });
});

describe('ship floors', () => {
  it('slope along ramps and end at the edge', () => {
    const ramp = { min: [0, 0], max: [2, 10], floor: [0, 5], axis: 'z' } as unknown as Parameters<
      typeof floorAt
    >[0];
    expect(floorAt(ramp, 1, 5)).toBeCloseTo(2.5);
    expect(floorAt(ramp, 3, 5)).toBeNull();
    expect(floorAt(ramp, 2.2, 5, 0.3)).toBeCloseTo(2.5);
  });
});
