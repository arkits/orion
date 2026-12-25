import { describe, expect, it } from 'vitest';
import { ridged } from '../src/core/noise.ts';
import { Rng } from '../src/core/rng.ts';

describe('ridged noise', () => {
  it('keeps the same average height at every level of detail', () => {
    const rng = new Rng(4);
    const points = Array.from({ length: 4000 }, () => rng.unitVector());
    const mean = (cutoff: number) =>
      points.reduce((sum, [x, y, z]) => sum + ridged(x, y, z, 40, 12, cutoff), 0) / points.length;
    const full = mean(Infinity);
    for (const cutoff of [50, 200, 900, 5000])
      expect(Math.abs(mean(cutoff) - full)).toBeLessThan(0.035);
  });
});
