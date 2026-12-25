import { Vector3 } from 'three';
import { clamp } from '../core/math.ts';
import { ORE_YIELD, type CommodityId, type OreKind } from './data.ts';

export interface Seam {
  key: string;
  ore: OreKind;
  left: number;
  total: number;
  size: number;
}

/**
 * Cracking rock: hold the beam to build charge, let go inside the band.
 * Early is a waste of time, late blows the seam apart.
 */
export class MiningRig {
  charge = 0;
  lo = 0.62;
  hi = 0.8;
  seam: Seam | null = null;
  readonly at = new Vector3();
  distance = 0;
  /** Seconds the last result stays on the HUD. */
  flash = 0;
  result: 'clean' | 'weak' | 'burst' | null = null;

  aim(seam: Seam | null, at: Vector3 | null, distance: number): void {
    if (seam?.key !== this.seam?.key) {
      this.charge = 0;
      if (seam) this.pickBand();
    }
    this.seam = seam;
    this.distance = distance;
    if (at) this.at.copy(at);
  }

  private pickBand(): void {
    const width = 0.2 - 0.1 * clamp((this.seam?.size ?? 10) / 160, 0, 1);
    this.lo = 0.5 + Math.random() * (0.38 - width);
    this.hi = this.lo + width;
  }

  /** Returns the ore freed this frame, if any. */
  update(
    firing: boolean,
    power: number,
    dt: number,
  ): { ore: [CommodityId, number][]; result: 'clean' | 'weak' | 'burst' } | null {
    this.flash = Math.max(0, this.flash - dt);
    const s = this.seam;
    if (!s) {
      this.charge = Math.max(0, this.charge - dt * 2);
      return null;
    }
    if (firing) {
      const hard = 1 + Math.sqrt(s.size) * 0.1;
      this.charge += (dt * 0.42 * (0.7 + power * 0.3)) / hard;
      if (this.charge < 1) return null;
      return this.finish(s, 'burst');
    }
    if (this.charge <= 0) return null;
    if (this.charge >= this.lo && this.charge <= this.hi) return this.finish(s, 'clean');
    if (this.charge > this.hi) return this.finish(s, 'weak');
    this.charge = Math.max(0, this.charge - dt * 0.35);
    return null;
  }

  private finish(s: Seam, result: 'clean' | 'weak' | 'burst') {
    this.charge = 0;
    this.result = result;
    this.flash = 1.6;
    const share = result === 'clean' ? 0.45 : result === 'weak' ? 0.2 : 0.3;
    const take = Math.min(s.left, Math.max(1, Math.round(s.total * share)));
    s.left -= take;
    const units = result === 'burst' ? 0 : take;
    const table = ORE_YIELD[s.ore]!;
    const sum = table.reduce((a, [, w]) => a + w, 0);
    const got = new Map<CommodityId, number>();
    for (let i = 0; i < units; i++) {
      let r = Math.random() * sum;
      for (const [id, w] of table) {
        r -= w;
        if (r <= 0) {
          got.set(id, (got.get(id) ?? 0) + 1);
          break;
        }
      }
    }
    this.pickBand();
    return { ore: [...got], result };
  }
}
