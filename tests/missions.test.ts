import { Quaternion, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Box } from '../src/game/assets.ts';
import { hitBox, lookAlong, pushFromBox } from '../src/game/combat.ts';
import { crossing, formatClock, winding } from '../src/game/rings.ts';
import { bests, keepBest, rankOf } from '../src/game/sorties.ts';

const UP = new Vector3(0, 1, 0);

describe('gates', () => {
  const at = new Vector3(0, 0, -100);
  const rot = lookAlong(new Vector3(0, 0, -1), UP);

  it('count a pass however fast it was', () => {
    const off = crossing(new Vector3(3, 0, 500), new Vector3(3, 0, -900), at, rot);
    expect(off).toBeCloseTo(3);
  });
  it('do not count short of the plane, or from behind', () => {
    expect(crossing(new Vector3(), new Vector3(0, 0, -99), at, rot)).toBeNull();
    expect(crossing(new Vector3(0, 0, -200), new Vector3(), at, rot)).toBeNull();
  });
  it('are laid out so that a boosting ship can make every turn', () => {
    for (let k = 0; k < 40; k++) {
      const line = winding(new Vector3(), new Vector3(0, 0, -1), UP, 10);
      for (let i = 2; i < line.length; i++) {
        const a = line[i - 1]!.clone().sub(line[i - 2]!);
        const b = line[i]!.clone().sub(line[i - 1]!);
        expect(b.length()).toBeGreaterThan(1500);
        expect(a.angleTo(b)).toBeLessThan(0.7);
      }
    }
  });
  it('show their time', () => {
    expect(formatClock(0)).toBe('0:00.0');
    expect(formatClock(83.25)).toMatch(/^1:23\.[23]$/);
  });
});

describe('long hulls', () => {
  const box: Box = { min: [-10, -5, -60], max: [10, 5, 60] };
  const at = new Vector3(1000, 0, 0);
  const turned = new Quaternion().setFromAxisAngle(UP, Math.PI / 2);

  it('are hit along their length and missed beside it', () => {
    const dir = new Vector3(1, 0, 0);
    expect(hitBox(new Vector3(), dir, at, new Quaternion(), box)).toBeCloseTo(990);
    expect(hitBox(new Vector3(), dir, at, turned, box)).toBeCloseTo(940);
    expect(hitBox(new Vector3(0, 0, 30), dir, at, turned, box)).toBeNull();
  });
  it('push a ship out the short way', () => {
    const p = new Vector3(1008, 0, 20);
    const out = pushFromBox(p, 5, at, new Quaternion(), box)!;
    expect(out.x).toBeCloseTo(7);
    expect(out.z).toBeCloseTo(0);
    expect(pushFromBox(new Vector3(1016, 0, 0), 5, at, new Quaternion(), box)).toBeNull();
  });
});

describe('mission records', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
    });
  });

  it('keep only the best score', () => {
    expect(keepBest('dogfight', 1200, 'C')).toBe(true);
    expect(keepBest('dogfight', 900, 'C')).toBe(false);
    expect(keepBest('dogfight', 2600, 'A')).toBe(true);
    expect(bests()).toEqual({ dogfight: { score: 2600, rank: 'A' } });
  });
  it('rank by the marks', () => {
    const marks = [40, 30, 20, 10] as const;
    expect([50, 30, 29, 10, 0].map((s) => rankOf(s, marks))).toEqual(['S', 'A', 'B', 'C', 'D']);
  });
});
