import { clamp, lerp } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { AtmosphereParams, BodyKind, CloudParams, Palette, TerrainParams } from './types.ts';

type Rgb = [number, number, number];

/** Linear-light palettes. Each landscape kind has a few looks. */
const PALETTES: Record<BodyKind, Palette[]> = {
  terran: [
    {
      low: [0.055, 0.1, 0.028],
      mid: [0.12, 0.13, 0.05],
      high: [0.2, 0.17, 0.12],
      rock: [0.17, 0.15, 0.13],
      snow: [0.85, 0.9, 0.95],
      water: [0.006, 0.03, 0.055],
    },
    {
      low: [0.12, 0.05, 0.035],
      mid: [0.2, 0.09, 0.05],
      high: [0.24, 0.17, 0.13],
      rock: [0.15, 0.13, 0.14],
      snow: [0.9, 0.9, 0.92],
      water: [0.004, 0.035, 0.045],
    },
    {
      low: [0.03, 0.09, 0.085],
      mid: [0.08, 0.14, 0.11],
      high: [0.2, 0.2, 0.18],
      rock: [0.13, 0.14, 0.16],
      snow: [0.85, 0.93, 0.95],
      water: [0.015, 0.02, 0.06],
    },
  ],
  ocean: [
    {
      low: [0.09, 0.13, 0.05],
      mid: [0.18, 0.17, 0.09],
      high: [0.24, 0.22, 0.18],
      rock: [0.12, 0.12, 0.12],
      snow: [0.9, 0.94, 0.96],
      water: [0.004, 0.04, 0.06],
    },
  ],
  desert: [
    {
      low: [0.38, 0.19, 0.08],
      mid: [0.46, 0.27, 0.13],
      high: [0.33, 0.16, 0.09],
      rock: [0.25, 0.12, 0.07],
      snow: [0.85, 0.82, 0.78],
      water: [0.02, 0.05, 0.05],
    },
    {
      low: [0.5, 0.4, 0.24],
      mid: [0.55, 0.42, 0.26],
      high: [0.36, 0.25, 0.17],
      rock: [0.26, 0.19, 0.14],
      snow: [0.9, 0.88, 0.84],
      water: [0.02, 0.06, 0.05],
    },
    {
      low: [0.23, 0.07, 0.05],
      mid: [0.36, 0.13, 0.07],
      high: [0.2, 0.1, 0.09],
      rock: [0.13, 0.07, 0.07],
      snow: [0.82, 0.78, 0.76],
      water: [0.03, 0.03, 0.04],
    },
  ],
  barren: [
    {
      low: [0.12, 0.115, 0.11],
      mid: [0.19, 0.185, 0.175],
      high: [0.27, 0.26, 0.25],
      rock: [0.13, 0.125, 0.12],
      snow: [0.7, 0.72, 0.75],
      water: [0, 0, 0],
    },
    {
      low: [0.13, 0.095, 0.07],
      mid: [0.2, 0.15, 0.11],
      high: [0.27, 0.22, 0.18],
      rock: [0.12, 0.095, 0.08],
      snow: [0.75, 0.72, 0.7],
      water: [0, 0, 0],
    },
    {
      low: [0.07, 0.075, 0.09],
      mid: [0.12, 0.125, 0.145],
      high: [0.2, 0.2, 0.22],
      rock: [0.08, 0.08, 0.09],
      snow: [0.7, 0.75, 0.8],
      water: [0, 0, 0],
    },
  ],
  lava: [
    {
      low: [0.03, 0.024, 0.024],
      mid: [0.055, 0.045, 0.042],
      high: [0.11, 0.09, 0.08],
      rock: [0.045, 0.038, 0.036],
      snow: [0.35, 0.3, 0.2],
      water: [1.0, 0.16, 0.015],
    },
  ],
  ice: [
    {
      low: [0.5, 0.62, 0.7],
      mid: [0.68, 0.77, 0.82],
      high: [0.82, 0.88, 0.91],
      rock: [0.24, 0.27, 0.31],
      snow: [0.9, 0.94, 0.97],
      water: [0.01, 0.05, 0.08],
    },
    {
      low: [0.55, 0.42, 0.33],
      mid: [0.72, 0.66, 0.58],
      high: [0.85, 0.85, 0.84],
      rock: [0.33, 0.24, 0.19],
      snow: [0.92, 0.92, 0.92],
      water: [0.02, 0.04, 0.05],
    },
  ],
  toxic: [
    {
      low: [0.26, 0.2, 0.06],
      mid: [0.32, 0.24, 0.09],
      high: [0.22, 0.15, 0.08],
      rock: [0.14, 0.1, 0.06],
      snow: [0.6, 0.6, 0.3],
      water: [0.09, 0.11, 0.015],
    },
    {
      low: [0.2, 0.12, 0.16],
      mid: [0.28, 0.17, 0.18],
      high: [0.21, 0.15, 0.16],
      rock: [0.12, 0.09, 0.11],
      snow: [0.7, 0.6, 0.65],
      water: [0.05, 0.02, 0.07],
    },
  ],
  gas: [
    {
      low: [0.55, 0.36, 0.2],
      mid: [0.75, 0.6, 0.42],
      high: [0.86, 0.78, 0.65],
      rock: [0.4, 0.16, 0.07],
      snow: [0.9, 0.87, 0.8],
      water: [0, 0, 0],
    },
    {
      low: [0.12, 0.2, 0.3],
      mid: [0.3, 0.42, 0.5],
      high: [0.65, 0.72, 0.72],
      rock: [0.32, 0.18, 0.2],
      snow: [0.85, 0.88, 0.88],
      water: [0, 0, 0],
    },
    {
      low: [0.36, 0.1, 0.09],
      mid: [0.6, 0.28, 0.18],
      high: [0.8, 0.6, 0.45],
      rock: [0.18, 0.06, 0.09],
      snow: [0.9, 0.8, 0.7],
      water: [0, 0, 0],
    },
    {
      low: [0.3, 0.27, 0.12],
      mid: [0.55, 0.52, 0.3],
      high: [0.75, 0.74, 0.58],
      rock: [0.2, 0.27, 0.2],
      snow: [0.85, 0.87, 0.75],
      water: [0, 0, 0],
    },
  ],
  icegiant: [
    {
      low: [0.06, 0.2, 0.42],
      mid: [0.12, 0.34, 0.56],
      high: [0.36, 0.62, 0.74],
      rock: [0.03, 0.1, 0.27],
      snow: [0.7, 0.85, 0.9],
      water: [0, 0, 0],
    },
    {
      low: [0.18, 0.42, 0.42],
      mid: [0.33, 0.6, 0.58],
      high: [0.56, 0.78, 0.74],
      rock: [0.1, 0.28, 0.32],
      snow: [0.8, 0.92, 0.9],
      water: [0, 0, 0],
    },
  ],
};

const jitter = (rng: Rng, c: Rgb, amount: number): Rgb =>
  c.map((v) => v * (1 + rng.range(-amount, amount))) as Rgb;

export function makeTerrain(
  kind: BodyKind,
  radius: number,
  temperature: number,
  rng: Rng,
): TerrainParams {
  const base = rng.pick(PALETTES[kind]);
  const palette: Palette = {
    low: jitter(rng, base.low, 0.14),
    mid: jitter(rng, base.mid, 0.14),
    high: jitter(rng, base.high, 0.1),
    rock: jitter(rng, base.rock, 0.12),
    snow: base.snow,
    water: jitter(rng, base.water, 0.2),
  };
  // Smaller worlds hold up relatively higher mountains.
  const relief = clamp(9000 * Math.sqrt(3.4e6 / radius), 2500, 16000);
  const t: TerrainParams = {
    kind,
    seed: rng.int(1, 1e6),
    radius,
    trueRadius: radius,
    squash: 1,
    relief,
    continents: rng.range(1.1, 2.4),
    mountains: 0.5,
    craters: 0,
    dunes: 0,
    canyons: 0,
    frost: clamp((288 - temperature) / 60 + 0.35, 0, 1),
    vegetation: 0,
    palette,
    sites: [],
  };
  switch (kind) {
    case 'terran':
      t.seaLevel = rng.range(-0.12, 0.14);
      t.mountains = rng.range(0.6, 1);
      t.vegetation = rng.range(0.6, 1);
      t.canyons = rng.range(0, 0.4);
      break;
    case 'ocean':
      t.seaLevel = rng.range(0.3, 0.42);
      t.mountains = rng.range(0.5, 0.9);
      t.vegetation = rng.range(0.4, 0.9);
      break;
    case 'desert':
      t.mountains = rng.range(0.4, 0.9);
      t.dunes = rng.range(0.5, 1);
      t.canyons = rng.range(0.4, 1);
      t.craters = rng.range(0, 0.35);
      t.frost *= 0.4;
      break;
    case 'barren':
      t.craters = rng.range(0.7, 1);
      t.mountains = rng.range(0.25, 0.6);
      t.frost = temperature < 150 ? rng.range(0, 0.5) : 0;
      break;
    case 'lava':
      t.seaLevel = rng.range(-0.25, 0.05);
      t.mountains = rng.range(0.6, 1);
      t.craters = rng.range(0, 0.3);
      t.frost = 0;
      break;
    case 'ice':
      t.mountains = rng.range(0.3, 0.8);
      t.canyons = rng.range(0.3, 0.9);
      t.craters = rng.range(0.1, 0.5);
      t.frost = 1;
      break;
    case 'toxic':
      t.seaLevel = rng.chance(0.6) ? rng.range(-0.3, 0) : undefined;
      t.mountains = rng.range(0.5, 1);
      t.canyons = rng.range(0, 0.6);
      t.frost = 0;
      break;
    default:
      t.relief = 0;
  }
  return t;
}

export const EARTH_AIR: AtmosphereParams = {
  height: 100000,
  rayleigh: [5.802e-6, 13.558e-6, 33.1e-6],
  rayleighScale: 8000,
  mie: 4.2e-6,
  mieScale: 1200,
  mieColor: [1, 1, 1],
  mieG: 0.8,
  absorb: [0.65e-6, 1.881e-6, 0.085e-6],
  pressure: 1,
};

/** Sky tints for made-up air. Each is a Rayleigh-like spectrum relative to Earth. */
const SKIES: Record<string, Rgb[]> = {
  terran: [
    [1, 1, 1],
    [0.7, 1.25, 0.95],
    [1.6, 0.95, 1.05],
  ],
  desert: [
    [3.2, 1.35, 0.4],
    [2.2, 1.3, 0.6],
    [1.2, 1.2, 0.8],
  ],
  ice: [
    [0.7, 1.1, 1],
    [1.5, 1.0, 0.7],
  ],
  toxic: [
    [2.6, 1.6, 0.3],
    [2.2, 0.9, 0.9],
    [1.0, 1.7, 0.35],
  ],
  lava: [
    [4.2, 1.1, 0.25],
    [3.0, 1.1, 0.5],
  ],
};

export function makeAtmosphere(
  kind: BodyKind,
  radius: number,
  gravity: number,
  temperature: number,
  rng: Rng,
): AtmosphereParams | null {
  if (kind === 'barren') return null;
  if (kind === 'gas' || kind === 'icegiant') {
    const tint: Rgb = kind === 'gas' ? [1.2, 1, 0.8] : [0.6, 1.1, 1.3];
    const scale = radius * 0.0011;
    return {
      height: scale * 9,
      rayleigh: tint.map((v, i) => (v * EARTH_AIR.rayleigh[i]! * 8000) / scale / 1.6) as Rgb,
      rayleighScale: scale,
      mie: 0.02 / scale,
      mieScale: scale * 0.6,
      mieColor: [1, 0.95, 0.9],
      mieG: 0.7,
      absorb: [0, 0, 0],
      pressure: 100,
    };
  }
  if (gravity < 1.2 && kind !== 'toxic') return null;
  const pressure =
    kind === 'terran' || kind === 'ocean'
      ? rng.range(0.6, 1.6)
      : kind === 'toxic'
        ? rng.range(3, 12)
        : kind === 'lava'
          ? rng.range(0.1, 0.8)
          : rng.range(0.02, 0.5);
  const tint = rng.pick(SKIES[kind === 'ocean' ? 'terran' : kind] ?? SKIES.terran!);
  const scale = clamp(8000 * (temperature / 288) * (9.8 / gravity), 5000, 16000);
  const density = clamp(pressure ** 0.6, 0.12, 2.2) * (8000 / scale);
  const dust = kind === 'desert' ? 5 : kind === 'toxic' ? 6 : kind === 'lava' ? 5 : 1;
  const dustColor: Rgb =
    dust > 1 ? (tint.map((v) => lerp(0.55, 1, v / Math.max(...tint))) as Rgb) : [1, 1, 1];
  return {
    height: scale * 11,
    rayleigh: EARTH_AIR.rayleigh.map((v, i) => v * tint[i]! * density) as Rgb,
    rayleighScale: scale,
    mie: EARTH_AIR.mie * dust * clamp(pressure ** 0.4, 0.4, 2),
    mieScale: dust > 1 ? scale * 0.6 : 1200,
    mieColor: dustColor,
    mieG: dust > 1 ? 0.68 : 0.8,
    absorb: kind === 'terran' || kind === 'ocean' ? EARTH_AIR.absorb : [0, 0, 0],
    pressure,
  };
}

export function makeClouds(
  kind: BodyKind,
  air: AtmosphereParams | null,
  rng: Rng,
): CloudParams | null {
  if (!air || kind === 'gas' || kind === 'icegiant') return null;
  const coverage =
    kind === 'terran'
      ? rng.range(0.42, 0.58)
      : kind === 'ocean'
        ? rng.range(0.5, 0.66)
        : kind === 'toxic'
          ? rng.range(0.66, 0.9)
          : kind === 'lava'
            ? rng.range(0.3, 0.5)
            : kind === 'ice'
              ? rng.range(0.25, 0.45)
              : rng.range(0.08, 0.3);
  if (coverage < 0.15) return null;
  const color: Rgb =
    kind === 'toxic'
      ? [0.92, 0.8, 0.5]
      : kind === 'lava'
        ? [0.42, 0.36, 0.34]
        : kind === 'desert'
          ? [0.95, 0.84, 0.72]
          : [1, 1, 1];
  const bottom = air.rayleighScale * 0.3;
  return {
    coverage,
    bottom,
    top: bottom + air.rayleighScale * 0.42,
    color,
    banding: rng.range(0.15, 0.6),
  };
}
