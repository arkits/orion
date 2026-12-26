import type { SurfaceSample, Terrain } from './terrain.ts';

/** Quads along one chunk edge. */
export const N = 64;
const GRID = N + 3;
export const VERTICES = (N + 1) * (N + 1) + 4 * (N + 1);

export interface ChunkData {
  position: Float32Array;
  normal: Int16Array;
  color: Uint8Array;
  cover: Uint8Array;
  /** x: height above sea in metres, y: offset to the parent's surface. */
  extra: Float32Array;
  center: [number, number, number];
  radius: number;
  /** How far the skirt hangs below the edge. */
  skirt: number;
  minHeight: number;
  /** Highest ground, below zero when the sea covers all of it. */
  top: number;
}

/** Cube face coordinates (-1..1) to a unit direction, warped so cells have similar area. */
export function faceToDir(
  face: number,
  u: number,
  v: number,
  out: { x: number; y: number; z: number },
): void {
  const a = Math.tan((u * Math.PI) / 4);
  const b = Math.tan((v * Math.PI) / 4);
  let x: number;
  let y: number;
  let z: number;
  switch (face) {
    case 0:
      x = 1;
      y = b;
      z = -a;
      break;
    case 1:
      x = -1;
      y = b;
      z = a;
      break;
    case 2:
      x = a;
      y = 1;
      z = -b;
      break;
    case 3:
      x = a;
      y = -1;
      z = b;
      break;
    case 4:
      x = a;
      y = b;
      z = 1;
      break;
    default:
      x = -a;
      y = b;
      z = -1;
  }
  const l = 1 / Math.sqrt(x * x + y * y + z * z);
  out.x = x * l;
  out.y = y * l;
  out.z = z * l;
}

/** Inverse of `faceToDir`. */
export function dirToFace(x: number, y: number, z: number): { face: number; u: number; v: number } {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let face: number;
  let a: number;
  let b: number;
  if (ax >= ay && ax >= az) {
    face = x > 0 ? 0 : 1;
    a = x > 0 ? -z / ax : z / ax;
    b = y / ax;
  } else if (ay >= az) {
    face = y > 0 ? 2 : 3;
    a = x / ay;
    b = y > 0 ? -z / ay : z / ay;
  } else {
    face = z > 0 ? 4 : 5;
    a = z > 0 ? x / az : -x / az;
    b = y / az;
  }
  return { face, u: (Math.atan(a) * 4) / Math.PI, v: (Math.atan(b) * 4) / Math.PI };
}

/** Index buffer shared by every chunk: the grid, then four skirts that hide cracks between levels. */
export function chunkIndices(): Uint16Array {
  const out: number[] = [];
  const row = N + 1;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      if ((i + j) & 1) out.push(a, b, c, b, d, c);
      else out.push(a, b, d, a, d, c);
    }
  const base = row * row;
  // Both windings: a gap can be looked into from either side.
  const skirt = (edge: number, at: (k: number) => number) => {
    for (let k = 0; k < N; k++) {
      const a = at(k);
      const b = at(k + 1);
      const c = base + edge * row + k;
      const d = c + 1;
      out.push(a, c, b, b, c, d, a, b, c, b, d, c);
    }
  };
  skirt(0, (k) => k);
  skirt(1, (k) => N * row + k);
  skirt(2, (k) => k * row);
  skirt(3, (k) => k * row + N);
  return new Uint16Array(out);
}

const gx = new Float64Array(GRID * GRID);
const gy = new Float64Array(GRID * GRID);
const gz = new Float64Array(GRID * GRID);
const gh = new Float64Array(GRID * GRID);
const ghClamped = new Float64Array(GRID * GRID);
const dir = { x: 0, y: 0, z: 0 };
const shade = { open: 1, glow: 0 };
const cover: SurfaceSample = { height: 0, r: 0, g: 0, b: 0, rock: 0, snow: 0, plants: 0, sand: 0 };

export function buildChunk(
  terrain: Terrain,
  face: number,
  level: number,
  cx: number,
  cy: number,
): ChunkData {
  const R = terrain.p.radius;
  const size = 2 / 2 ** level;
  const u0 = -1 + cx * size;
  const v0 = -1 + cy * size;
  const step = size / N;
  const spacing = (step * R * Math.PI) / 4;
  faceToDir(face, u0 + size / 2, v0 + size / 2, dir);
  // Dry worlds have ground far below their datum; centring on it keeps bounds tight.
  const ground = terrain.height(dir.x, dir.y, dir.z, spacing);
  const mid = terrain.hasSea ? Math.max(0, ground) : ground;
  const center: [number, number, number] = [
    dir.x * (R + mid),
    dir.y * (R + mid),
    dir.z * (R + mid),
  ];

  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const k = j * GRID + i;
      faceToDir(face, u0 + (i - 1) * step, v0 + (j - 1) * step, dir);
      const h = terrain.height(dir.x, dir.y, dir.z, spacing);
      gh[k] = h;
      // The mesh shows the sea surface; the shader still knows the depth.
      const top = terrain.hasSea && h < 0 ? 0 : h;
      ghClamped[k] = top;
      gx[k] = dir.x * (R + top) - center[0];
      gy[k] = dir.y * (R + top) - center[1];
      gz[k] = dir.z * (R + top) - center[2];
    }

  const position = new Float32Array(VERTICES * 3);
  const normal = new Int16Array(VERTICES * 4);
  const color = new Uint8Array(VERTICES * 4);
  const coverOut = new Uint8Array(VERTICES * 4);
  const extra = new Float32Array(VERTICES * 2);
  let radius = 0;
  let minHeight = Infinity;
  let top = -Infinity;
  const row = N + 1;

  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      const k = (j + 1) * GRID + i + 1;
      const v = j * row + i;
      const x = gx[k]!;
      const y = gy[k]!;
      const z = gz[k]!;
      position[v * 3] = x;
      position[v * 3 + 1] = y;
      position[v * 3 + 2] = z;
      radius = Math.max(radius, x * x + y * y + z * z);
      const ax = gx[k + 1]! - gx[k - 1]!;
      const ay = gy[k + 1]! - gy[k - 1]!;
      const az = gz[k + 1]! - gz[k - 1]!;
      const bx = gx[k + GRID]! - gx[k - GRID]!;
      const by = gy[k + GRID]! - gy[k - GRID]!;
      const bz = gz[k + GRID]! - gz[k - GRID]!;
      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= l;
      ny *= l;
      nz *= l;
      normal[v * 4] = nx * 32767;
      normal[v * 4 + 1] = ny * 32767;
      normal[v * 4 + 2] = nz * 32767;

      const px = x + center[0];
      const py = y + center[1];
      const pz = z + center[2];
      const pl = 1 / Math.sqrt(px * px + py * py + pz * pz);
      const h = gh[k]!;
      const steep = 1 - (nx * px + ny * py + nz * pz) * pl;
      terrain.surface(px * pl, py * pl, pz * pl, h, steep, cover);
      // Square-root encoding keeps dark rock from banding.
      color[v * 4] = Math.sqrt(Math.min(1, Math.max(0, cover.r))) * 255;
      color[v * 4 + 1] = Math.sqrt(Math.min(1, Math.max(0, cover.g))) * 255;
      color[v * 4 + 2] = Math.sqrt(Math.min(1, Math.max(0, cover.b))) * 255;
      terrain.shade(px * pl, py * pl, pz * pl, h, shade);
      color[v * 4 + 3] = shade.open * 255;
      coverOut[v * 4] = cover.rock * 255;
      coverOut[v * 4 + 1] = cover.snow * 255;
      // Nothing grows in a cave, so there this holds the light of the crystals.
      coverOut[v * 4 + 2] = (shade.open < 0.5 ? shade.glow : cover.plants) * 255;
      coverOut[v * 4 + 3] = cover.sand * 255;
      extra[v * 2] = h;
      const own = ghClamped[k]!;
      let parent = own;
      if (i & 1 && j & 1) {
        // Matches the diagonal the parent grid would have drawn here.
        const diagonal = (((i - 1) >> 1) + ((j - 1) >> 1)) & 1;
        parent = diagonal
          ? (ghClamped[k + 1 - GRID]! + ghClamped[k - 1 + GRID]!) / 2
          : (ghClamped[k - 1 - GRID]! + ghClamped[k + 1 + GRID]!) / 2;
      } else if (i & 1) parent = (ghClamped[k - 1]! + ghClamped[k + 1]!) / 2;
      else if (j & 1) parent = (ghClamped[k - GRID]! + ghClamped[k + GRID]!) / 2;
      extra[v * 2 + 1] = parent - own;
      minHeight = Math.min(minHeight, own);
      top = Math.max(top, h);
    }

  const drop = spacing * 10 + 1;
  const base = row * row;
  const copy = (from: number, to: number) => {
    const scale =
      1 /
      Math.hypot(
        position[from * 3]! + center[0],
        position[from * 3 + 1]! + center[1],
        position[from * 3 + 2]! + center[2],
      );
    for (let a = 0; a < 3; a++) {
      position[to * 3 + a] =
        position[from * 3 + a]! - (position[from * 3 + a]! + center[a]!) * scale * drop;
      normal[to * 4 + a] = normal[from * 4 + a]!;
      color[to * 4 + a] = color[from * 4 + a]!;
    }
    for (let a = 0; a < 4; a++) coverOut[to * 4 + a] = coverOut[from * 4 + a]!;
    extra[to * 2] = extra[from * 2]!;
    extra[to * 2 + 1] = extra[from * 2 + 1]!;
  };
  for (let k = 0; k <= N; k++) {
    copy(k, base + k);
    copy(N * row + k, base + row + k);
    copy(k * row, base + 2 * row + k);
    copy(k * row + N, base + 3 * row + k);
  }
  return {
    position,
    normal,
    color,
    cover: coverOut,
    extra,
    center,
    radius: Math.sqrt(radius),
    skirt: drop,
    minHeight,
    top,
  };
}
