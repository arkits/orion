/** Tileable textures made at load time, in the workers. */

function hash(x: number, y: number, z: number, seed: number): number {
  let h =
    Math.imul(x, 374761393) ^
    Math.imul(y, 668265263) ^
    Math.imul(z, 2147483647) ^
    Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Tileable gradient noise in [0, 1]. `p` is the lattice period. */
function perlin(x: number, y: number, z: number, p: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const i = c & 1;
    const j = (c >> 1) & 1;
    const k = c >> 2;
    const cx = (ix + i) % p;
    const cy = (iy + j) % p;
    const cz = (iz + k) % p;
    const a = hash(cx, cy, cz, seed) * Math.PI * 2;
    const g = hash(cx, cy, cz, seed + 91) * 2 - 1;
    const r = Math.sqrt(1 - g * g);
    const d = Math.cos(a) * r * (fx - i) + Math.sin(a) * r * (fy - j) + g * (fz - k);
    sum +=
      d *
      (i ? fade(fx) : 1 - fade(fx)) *
      (j ? fade(fy) : 1 - fade(fy)) *
      (k ? fade(fz) : 1 - fade(fz));
  }
  return sum * 0.8 + 0.5;
}

/** Tileable cellular noise: 1 at feature points, falling to 0 between them. */
function worley(x: number, y: number, z: number, p: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let best = 9;
  for (let k = -1; k <= 1; k++)
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const cx = (ix + i + p) % p;
        const cy = (iy + j + p) % p;
        const cz = (iz + k + p) % p;
        const dx = ix + i + hash(cx, cy, cz, seed) - x;
        const dy = iy + j + hash(cx, cy, cz, seed + 1) - y;
        const dz = iz + k + hash(cx, cy, cz, seed + 2) - z;
        best = Math.min(best, dx * dx + dy * dy + dz * dz);
      }
  return 1 - Math.min(1, Math.sqrt(best));
}

/** RGBA volume: R billowy base, G and B finer erosion, A smooth low-frequency noise. */
export function cloudNoise(size: number): Uint8Array {
  const out = new Uint8Array(size ** 3 * 4);
  let o = 0;
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const w = z / size;
        const p =
          perlin(u * 4, v * 4, w * 4, 4, 1) * 0.6 +
          perlin(u * 8, v * 8, w * 8, 8, 2) * 0.28 +
          perlin(u * 16, v * 16, w * 16, 16, 3) * 0.12;
        const w1 = worley(u * 4, v * 4, w * 4, 4, 5);
        const w2 = worley(u * 8, v * 8, w * 8, 8, 6);
        const w3 = worley(u * 16, v * 16, w * 16, 16, 7);
        const cells = w1 * 0.6 + w2 * 0.28 + w3 * 0.12;
        out[o++] = 255 * Math.min(1, Math.max(0, (p - (1 - cells) * 0.55) / 0.62 + 0.42));
        out[o++] = 255 * (w2 * 0.65 + w3 * 0.35);
        out[o++] = 255 * w3;
        out[o++] = 255 * Math.min(1, Math.max(0, p * 1.5 - 0.25));
      }
  return out;
}

/** Tileable ground detail: RG tangent normal, B height, A cavity. */
export function detailTexture(size: number, kind: 'rock' | 'soil'): Uint8Array {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      let s = 0;
      if (kind === 'rock') {
        const wx = perlin(u * 4, v * 4, 0.5, 4, 11) - 0.5;
        const wy = perlin(u * 4, v * 4, 0.5, 4, 12) - 0.5;
        const U = (u + wx * 0.12 + 1) % 1;
        const V = (v + wy * 0.12 + 1) % 1;
        let amp = 0.5;
        for (let i = 0, p = 4; i < 6; i++, p *= 2) {
          s += (1 - Math.abs(perlin(U * p, V * p, 0.5, p, 20 + i) - 0.5) * 3.2) * amp;
          amp *= 0.52;
        }
        const crack = worley(U * 7, V * 7, 0.5, 7, 33);
        s -= Math.max(0, 0.34 - crack) * 1.4;
      } else {
        let amp = 0.5;
        for (let i = 0, p = 6; i < 6; i++, p *= 2) {
          s += perlin(u * p, v * p, 0.5, p, 40 + i) * amp;
          amp *= 0.55;
        }
        // Pebbles.
        const w = worley(u * 22, v * 22, 0.5, 22, 55);
        s += Math.max(0, w - 0.66) * 1.5;
        const w2 = worley(u * 48, v * 48, 0.5, 48, 56);
        s += Math.max(0, w2 - 0.62) * 0.55;
      }
      h[y * size + x] = s;
    }
  let min = Infinity;
  let max = -Infinity;
  for (const v of h) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!;
  const out = new Uint8Array(size * size * 4);
  const strength = (kind === 'rock' ? 9 : 7) * (size / 512);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const o = (y * size + x) * 4;
      const around = (at(x + 4, y) + at(x - 4, y) + at(x, y + 4) + at(x, y - 4)) / 4;
      out[o] = (-dx * l * 0.5 + 0.5) * 255;
      out[o + 1] = (-dy * l * 0.5 + 0.5) * 255;
      out[o + 2] = ((at(x, y) - min) / (max - min)) * 255;
      out[o + 3] = Math.min(1, Math.max(0, 0.75 + (at(x, y) - around) * 3)) * 255;
    }
  return out;
}
