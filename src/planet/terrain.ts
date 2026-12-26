import { clamp, saturate, smoothstep } from '../core/math.ts';
import { craters, fbm, noise3, ridged } from '../core/noise.ts';
import type { TerrainParams } from '../galaxy/types.ts';
import { Cut, type Along } from './course.ts';
import type { Heightmap } from './heightmap.ts';

export interface SurfaceSample {
  /** Metres above the reference radius; below sea level this is the sea floor. */
  height: number;
  r: number;
  g: number;
  b: number;
  rock: number;
  snow: number;
  plants: number;
  sand: number;
}

const DEM = { height: 0, slope: 0 };
const UP: [number, number, number] = [0, 1, 0];

/**
 * The height field of one world. The same code runs in the mesh workers and on
 * the main thread, where it answers collision queries at full detail.
 */
export class Terrain {
  readonly p: TerrainParams;
  private readonly map: Heightmap | null;
  private readonly ox: number;
  private readonly oy: number;
  private readonly oz: number;
  private readonly sites: { x: number; y: number; z: number; h: number; r: number }[];
  readonly cuts: Cut[];
  readonly hasSea: boolean;
  /** Radius of the same world with full-size landforms, which the noise works in. */
  private readonly broad: number;

  constructor(params: TerrainParams, map: Heightmap | null = null) {
    this.p = params;
    this.map = map;
    const s = params.seed;
    this.ox = ((s * 12.9898) % 97) + 3.1;
    this.oy = ((s * 78.233) % 89) - 41.7;
    this.oz = ((s * 37.719) % 83) + 19.3;
    this.sites = params.sites.map((t) => ({
      x: t.dir[0],
      y: t.dir[1],
      z: t.dir[2],
      h: t.height,
      r: t.radius,
    }));
    this.cuts = (params.cuts ?? []).map((c) => new Cut(c, params.radius));
    this.hasSea = params.seaLevel !== undefined;
    this.broad = params.radius / params.squash;
  }

  /** Metres relative to sea level for a unit direction. `spacing` is the mesh resolution in metres. */
  height(x: number, y: number, z: number, spacing = 0.5): number {
    let h = this.raw(x, y, z, spacing);
    for (const s of this.sites) {
      const dx = x - s.x;
      const dy = y - s.y;
      const dz = z - s.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) * this.p.radius;
      if (d < s.r * 3) {
        const t = smoothstep(s.r, s.r * 3, d);
        h = s.h + (h - s.h) * t;
      }
    }
    for (const c of this.cuts) h = c.ground(x, y, z, h);
    return h;
  }

  /** The land over a passage, as if only its banks had been built. */
  land(cut: Cut, x: number, y: number, z: number, at: Along, spacing = 0.5): number {
    return cut.land(this.raw(x, y, z, spacing), at);
  }

  /**
   * Shade and crystal glow at a point inside a passage. `open` is 1 in the open; from 0.5
   * up it carries direct sun, below that only daylight coming in at the ends.
   */
  shade(x: number, y: number, z: number, h: number, out: { open: number; glow: number }): void {
    out.open = 1;
    out.glow = 0;
    for (const c of this.cuts) {
      const at = c.near(x, y, z);
      if (!at) continue;
      UP[0] = x;
      UP[1] = y;
      UP[2] = z;
      out.open = c.light(at, h, this.p.sun, UP);
      if (out.open < 0.5) out.glow = c.glow(at, h - at.floor);
      return;
    }
  }

  raw(x: number, y: number, z: number, spacing = 0.5): number {
    const k = this.p.squash;
    return this.full(x, y, z, spacing / k) * k;
  }

  /** Height with landforms at their real size. */
  private full(x: number, y: number, z: number, spacing: number): number {
    const p = this.p;
    if (p.relief === 0) return 0;
    const R = this.broad;
    const cutoff = R / (2 * spacing);
    const nx = x + this.ox;
    const ny = y + this.oy;
    const nz = z + this.oz;
    let h: number;
    let rough: number;
    let land = 1;

    if (this.map) {
      this.map.sample(x, y, z, DEM, p.trueRadius);
      h = DEM.height;
      rough = saturate(DEM.slope * 17 + 0.06);
      if (this.hasSea) land = smoothstep(-40, 260, h);
      const cell = (Math.PI * R) / this.map.height;
      const crest = ridged(nx, ny, nz, (R / cell) * 0.75, 12, cutoff);
      h += (crest - 0.62) * cell * 0.13 * rough * (0.15 + 0.85 * land);
    } else {
      const warp = noise3(nx * 1.7, ny * 1.7, nz * 1.7) * 0.35;
      const c = fbm(nx + warp, ny - warp, nz + warp * 0.6, p.continents, 9, cutoff, 0.52);
      let e = c;
      if (p.seaLevel !== undefined) {
        e = c - p.seaLevel;
        land = smoothstep(-0.01, 0.1, e);
        h = e > 0 ? e * p.relief * 0.3 : e * p.relief * 0.75;
      } else h = e * p.relief * 0.34;
      const range = smoothstep(-0.05, 0.5, fbm(nx, ny, nz, 3.3, 4, cutoff) + p.mountains * 0.32);
      rough = saturate(range * p.mountains) * (0.12 + 0.88 * land);
      if (rough > 0.01) {
        const crest = ridged(nx, ny, nz, R / 85000, 14, cutoff);
        h += rough * crest * crest * p.relief * 0.42;
      }
      rough = 0.1 + rough * 0.9;
    }

    // Hills and boulder-scale roughness: amplitude stays proportional to wavelength.
    const hills = fbm(nx, ny, nz, R / 9000, 15, cutoff, 0.47);
    h += hills * (60 + 420 * rough) * (0.1 + 0.9 * land);

    if (p.canyons > 0 && land > 0.05) {
      const v = Math.abs(fbm(nx + 7, ny, nz, R / 420000, 6, cutoff, 0.46));
      const depth = 1 - smoothstep(0.004, 0.085, v);
      if (depth > 0) {
        const cut = depth * p.relief * 0.2 * p.canyons * land;
        // Hard strata break the walls into steps.
        const strata = 190;
        const q = cut / strata;
        const step = Math.floor(q) + smoothstep(0.55, 1, q - Math.floor(q));
        h -= step * strata * 0.75 + cut * 0.25;
      }
    }

    if (p.dunes > 0) {
      const flat =
        (1 - saturate(rough * 1.7)) *
        land *
        smoothstep(-0.15, 0.3, noise3(nx * 9, ny * 9, nz * 9) + p.dunes * 0.3);
      if (flat > 0.02 && cutoff <= R / 1400) h += flat * p.dunes * 22;
      else if (flat > 0.02) {
        const bend = noise3((nx * R) / 5200, (ny * R) / 5200, (nz * R) / 5200) * 0.9;
        const f = R / 700;
        const a = 1 - Math.abs(noise3(nx * f + bend, ny * f * 0.55, nz * f - bend));
        const b = 1 - Math.abs(noise3(nx * f * 3.1 - bend, ny * f * 1.6, nz * f * 2.7));
        h += flat * p.dunes * (a * a * 34 + b * b * 7);
      }
    }

    if (p.craters > 0) {
      // Real maps already hold the big ones.
      let f = this.map ? R / 9000 : R / 480000;
      let i = 0;
      while (f < cutoff * 0.7 && i < 13) {
        const cell = R / f;
        const shallow = Math.min(1, (6000 / cell) ** 0.42);
        const fade = f * 2 > cutoff * 0.7 ? 2 * (1 - f / (cutoff * 0.7)) : 1;
        h +=
          craters(nx + i * 3.7, ny - i * 1.9, nz + i * 5.3, f, 0.42 * p.craters) *
          cell *
          shallow *
          fade *
          0.85;
        f *= 2.35;
        i++;
      }
    }
    return h;
  }

  /** Ground cover at a point whose height and steepness (1 - cos of slope) are known. */
  surface(x: number, y: number, z: number, h: number, steep: number, out: SurfaceSample): void {
    const p = this.p;
    const pal = p.palette;
    const nx = x + this.ox;
    const ny = y + this.oy;
    const nz = z + this.oz;
    out.height = h;
    if (p.relief === 0) {
      this.gasBands(x, y, z, out);
      return;
    }
    h /= p.squash;
    const broad = fbm(nx, ny, nz, 7, 5);
    const patch = fbm(nx, ny, nz, this.broad / 26000, 4);
    const elevation = saturate(h / (p.relief * 0.42) + 0.24 + patch * 0.12);
    const lat = Math.abs(y);

    let rock = smoothstep(0.1, 0.3, steep + patch * 0.05);
    let snow = 0;
    if (p.frost > 0) {
      const line =
        lat * lat * 1.05 +
        clamp(h / 9000, 0, 1.2) * 0.75 +
        (p.frost - 0.5) * 1.25 +
        broad * 0.16 +
        patch * 0.06;
      snow = smoothstep(0.78, 0.95, line) * (1 - smoothstep(0.2, 0.5, steep));
    }
    let plants = 0;
    let sand = p.dunes > 0 ? 1 - elevation : 0.25;
    if (p.vegetation > 0) {
      const warm = saturate(1.25 - lat * lat * 1.35 - Math.max(0, h) / 4200);
      // Subtropical dry belts, as on Earth.
      const dry = Math.exp(-(((lat - 0.4) / 0.13) ** 2)) * 0.5;
      const wet = saturate(0.62 + broad * 0.9 - dry);
      plants = saturate(warm * wet * p.vegetation * 1.5) * (1 - rock) * (1 - snow);
      sand = saturate((1 - wet) * 1.3) + (h > 0 && h < 14 ? 1 - h / 14 : 0);
      plants *= smoothstep(4, 16, h);
    }
    const t = saturate(elevation + broad * 0.25);
    const k = t < 0.5 ? t * 2 : t * 2 - 1;
    const from = t < 0.5 ? pal.low : pal.mid;
    const to = t < 0.5 ? pal.mid : pal.high;
    const shade = 1 + patch * 0.22;
    for (let i = 0; i < 3; i++) {
      let c = (from[i]! + (to[i]! - from[i]!) * k) * shade;
      if (p.vegetation > 0) {
        const ground = (pal.mid[i]! * 0.6 + pal.high[i]! * 0.9) * shade;
        const green =
          (pal.low[i]! + (pal.mid[i]! - pal.low[i]!) * saturate(0.35 + patch * 0.6)) * shade;
        c = ground + (green - ground) * plants;
      }
      c += (pal.rock[i]! * shade - c) * rock;
      c += (pal.snow[i]! - c) * snow;
      if (i === 0) out.r = c;
      else if (i === 1) out.g = c;
      else out.b = c;
    }
    for (const c of this.cuts) this.beds(c, x, y, z, out);
    out.rock = rock;
    out.snow = snow;
    out.plants = plants;
    out.sand = saturate(sand) * (1 - rock) * (1 - snow);
  }

  /** Bands of older and younger rock where a passage lays them bare. */
  private beds(cut: Cut, x: number, y: number, z: number, out: SurfaceSample): void {
    const at = cut.near(x, y, z);
    if (!at || at.depth < 20 || Math.abs(at.side) > cut.p.half * 1.5 + cut.p.wall) return;
    const rise = (out.height - at.floor) / at.depth;
    if (rise > 1.02) return;
    const R = this.p.radius;
    const wave = noise3((x * R) / 900, (y * R) / 900, (z * R) / 900) * 9;
    const m = out.height + wave;
    const band = noise3(m / 23, 4.7, this.oy) * 0.75 + noise3(m / 7.5, 1.3, this.ox) * 0.4;
    const bare = smoothstep(0.02, 0.14, rise) * (1 - smoothstep(0.94, 1.02, rise));
    const k = 1 + band * 0.62 * bare;
    const warm = 1 + noise3(m / 41, 9.1, this.oz) * 0.22 * bare;
    out.r *= k * warm;
    out.g *= k;
    out.b *= k / warm;
    if (!cut.p.ice) return;
    // Under the stained crust of an ice moon it is clean and blue, with dirty seams.
    const clean =
      smoothstep(0.02, 0.2, rise) *
      (1 - smoothstep(0.86, 1, rise)) *
      (0.9 - Math.max(0, band) * 0.7);
    out.r += (0.3 - out.r) * clean;
    out.g += (0.45 - out.g) * clean;
    out.b += (0.58 - out.b) * clean;
  }

  /** Cloud-top colour for gas giants: warped latitude bands with storms. */
  private gasBands(x: number, y: number, z: number, out: SurfaceSample): void {
    const pal = this.p.palette;
    const s = this.oy;
    const swirl = fbm(x + this.ox, y * 2.5 + s, z + this.oz, 2.2, 5) * 0.055;
    const fine = fbm(x * 1.2 + this.ox, y * 7 + s, z * 1.2 + this.oz, 5, 5) * 0.02;
    const l = y + swirl + fine;
    const a =
      noise3(3.3, l * 9 + s, 1.7) * 0.6 +
      noise3(8.1, l * 23 + s, 4.2) * 0.35 +
      noise3(1.3, l * 61, s) * 0.14;
    const storm = smoothstep(0.42, 0.7, noise3(x * 3 + s, y * 7, z * 3 + this.ox)) * 0.8;
    const t = saturate(a * 0.9 + 0.5);
    const mix = (i: number) => {
      const lo = pal.low[i]!;
      const mid = pal.mid[i]!;
      const hi = pal.high[i]!;
      let c = t < 0.5 ? lo + (mid - lo) * t * 2 : mid + (hi - mid) * (t * 2 - 1);
      c += (pal.rock[i]! - c) * storm;
      return c + (pal.low[i]! * 0.7 - c) * smoothstep(0.75, 1, Math.abs(y)) * 0.6;
    };
    out.r = mix(0);
    out.g = mix(1);
    out.b = mix(2);
    out.rock = out.snow = out.plants = out.sand = 0;
  }
}
