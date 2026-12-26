import { clamp } from '../core/math.ts';
import type { SurfaceSample, Terrain } from './terrain.ts';

/** Metres between rows along the passage, and columns from wall to wall. */
const ROW = 7;
const COLUMNS = 40;
/** Points along the line covered by one mesh. */
export const ROOF_PIECE = 9;

export interface RoofData {
  position: Float32Array;
  normal: Int16Array;
  color: Uint8Array;
  cover: Uint8Array;
  extra: Float32Array;
  index: Uint32Array;
  center: [number, number, number];
  radius: number;
}

const cover: SurfaceSample = { height: 0, r: 0, g: 0, b: 0, rock: 0, snow: 0, plants: 0, sand: 0 };
const shade = { open: 1, glow: 0 };

/** How many meshes one roof is cut into. */
export function roofPieces(terrain: Terrain, cut: number, roof: number): number {
  const [a, b] = terrain.cuts[cut]!.p.roofs[roof]!;
  return Math.max(1, Math.round((b - a) / ROOF_PIECE));
}

/**
 * Rock over a stretch of passage: the land on top, the vault below, and the broken edge
 * between the two at each open end. Height fields cannot hold an overhang, so this is a
 * mesh of its own, drawn with the ground's material.
 */
export function buildRoof(
  terrain: Terrain,
  cutIndex: number,
  roof: number,
  piece: number,
): RoofData {
  const cut = terrain.cuts[cutIndex]!;
  const R = terrain.p.radius;
  const pieces = roofPieces(terrain, cutIndex, roof);
  const t0 = piece / pieces;
  const t1 = (piece + 1) / pieces;
  const [a, b] = cut.p.roofs[roof]!;
  const rows = Math.max(4, Math.round(((b - a) * cut.p.step * (t1 - t0)) / ROW)) + 1;
  const cols = COLUMNS + 1;
  const span = cut.span;
  const sheet = rows * cols;
  const capped = (piece === 0 ? 1 : 0) + (piece === pieces - 1 ? 1 : 0);
  const CAP = 5;
  const count = sheet * 2 + capped * cols * CAP;
  const at = new Float64Array(count * 3);
  const dir = { x: 0, y: 0, z: 0 };
  const mid = { x: 0, y: 0, z: 0 };
  cut.place(a + ((b - a) * (t0 + t1)) / 2, 0, mid);
  const base = R + cut.floorAt(a + ((b - a) * (t0 + t1)) / 2) + cut.depthAt((a + b) / 2) * 0.8;
  const center: [number, number, number] = [mid.x * base, mid.y * base, mid.z * base];
  const put = (v: number, r: number) => {
    at[v * 3] = dir.x * r - center[0];
    at[v * 3 + 1] = dir.y * r - center[1];
    at[v * 3 + 2] = dir.z * r - center[2];
  };

  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      // Columns crowd toward the walls, where the vault turns over.
      const s =
        Math.sin(((i / COLUMNS) * 2 - 1) * (Math.PI / 2)) * 0.35 + ((i / COLUMNS) * 2 - 1) * 0.65;
      const side = s * span;
      const [from, to] = cut.roofSpan(roof, side);
      const u = clamp(
        from + (to - from) * (t0 + ((t1 - t0) * j) / (rows - 1)),
        0,
        cut.count - 1.001,
      );
      cut.place(u, side, dir);
      const floor = cut.floorAt(u);
      const depth = cut.depthAt(u);
      const here = { u, side, floor, depth };
      const land = terrain.land(cut, dir.x, dir.y, dir.z, here, 3);
      const edge = Math.max(0, Math.abs(s) - 0.86) / 0.14;
      const top = land - edge * 2.5;
      const under = Math.min(floor + cut.vault(dir.x, dir.y, dir.z, side, depth), land - 5);
      const k = j * cols + i;
      put(k, R + top);
      put(sheet + k, R + under);
      const cap = (row: number, slot: number) => {
        if (j !== row) return;
        for (let c = 0; c < CAP; c++) {
          const f = c / (CAP - 1);
          put(sheet * 2 + slot * cols * CAP + c * cols + i, R + top + (under - top) * f);
        }
      };
      if (piece === 0) cap(0, 0);
      if (piece === pieces - 1) cap(rows - 1, capped - 1);
    }

  const index: number[] = [];
  const grid = (first: number, n: number, flip: boolean) => {
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < cols - 1; i++) {
        const p = first + j * cols + i;
        const q = p + 1;
        const r = p + cols;
        const s = r + 1;
        if (flip) index.push(p, r, q, q, r, s);
        else index.push(p, q, r, q, s, r);
      }
  };
  grid(0, rows, false);
  grid(sheet, rows, true);
  if (piece === 0) grid(sheet * 2, CAP, true);
  if (piece === pieces - 1) grid(sheet * 2 + (capped - 1) * cols * CAP, CAP, false);

  // Smooth normals from the faces.
  const sum = new Float64Array(count * 3);
  for (let f = 0; f < index.length; f += 3) {
    const [p, q, r] = [index[f]! * 3, index[f + 1]! * 3, index[f + 2]! * 3];
    const ax = at[q]! - at[p]!;
    const ay = at[q + 1]! - at[p + 1]!;
    const az = at[q + 2]! - at[p + 2]!;
    const bx = at[r]! - at[p]!;
    const by = at[r + 1]! - at[p + 1]!;
    const bz = at[r + 2]! - at[p + 2]!;
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    for (const v of [p, q, r]) {
      sum[v]! += nx;
      sum[v + 1]! += ny;
      sum[v + 2]! += nz;
    }
  }

  const normal = new Int16Array(count * 4);
  const color = new Uint8Array(count * 4);
  const covers = new Uint8Array(count * 4);
  const extra = new Float32Array(count * 2);
  let radius = 0;
  for (let v = 0; v < count; v++) {
    const nx = sum[v * 3]!;
    const ny = sum[v * 3 + 1]!;
    const nz = sum[v * 3 + 2]!;
    const l = 1 / Math.max(1e-9, Math.hypot(nx, ny, nz));
    normal[v * 4] = nx * l * 32767;
    normal[v * 4 + 1] = ny * l * 32767;
    normal[v * 4 + 2] = nz * l * 32767;
    const px = at[v * 3]! + center[0];
    const py = at[v * 3 + 1]! + center[1];
    const pz = at[v * 3 + 2]! + center[2];
    const r = Math.hypot(px, py, pz);
    const h = r - R;
    const outer = v < sheet;
    const steep = outer ? 1 - ((nx * px + ny * py + nz * pz) * l) / r : 0.7;
    terrain.surface(px / r, py / r, pz / r, h, steep, cover);
    if (outer) {
      shade.open = 1;
      shade.glow = 0;
    } else terrain.shade(px / r, py / r, pz / r, h, shade);
    // The broken edge faces the open.
    if (v >= sheet * 2) shade.open = Math.max(shade.open, 0.72);
    color[v * 4] = Math.sqrt(clamp(cover.r, 0, 1)) * 255;
    color[v * 4 + 1] = Math.sqrt(clamp(cover.g, 0, 1)) * 255;
    color[v * 4 + 2] = Math.sqrt(clamp(cover.b, 0, 1)) * 255;
    color[v * 4 + 3] = shade.open * 255;
    covers[v * 4] = cover.rock * 255;
    covers[v * 4 + 1] = outer ? cover.snow * 255 : 0;
    covers[v * 4 + 2] = (shade.open < 0.5 ? shade.glow : outer ? cover.plants : 0) * 255;
    covers[v * 4 + 3] = cover.sand * 255;
    extra[v * 2] = Math.max(h, terrain.hasSea ? 1 : h);
    radius = Math.max(radius, Math.hypot(at[v * 3]!, at[v * 3 + 1]!, at[v * 3 + 2]!));
  }
  return {
    position: new Float32Array(at),
    normal,
    color,
    cover: covers,
    extra,
    index: new Uint32Array(index),
    center,
    radius,
  };
}
