/** Gradient noise on doubles, so it stays smooth at planet-scale frequencies. */
const GX = new Float64Array(256);
const GY = new Float64Array(256);
const GZ = new Float64Array(256);
const PERM = new Uint8Array(512);

{
  let s = 1234567;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 256; i++) {
    PERM[i] = i;
    const y = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    GX[i] = Math.cos(a) * r;
    GY[i] = y;
    GZ[i] = Math.sin(a) * r;
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = PERM[i]!;
    PERM[i] = PERM[j]!;
    PERM[j] = t;
  }
  for (let i = 0; i < 256; i++) PERM[i + 256] = PERM[i]!;
}

/** Perlin noise with random unit gradients, roughly in [-1, 1]. */
export function noise3(x: number, y: number, z: number): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const fz = Math.floor(z);
  const X = fx & 255;
  const Y = fy & 255;
  const Z = fz & 255;
  const dx = x - fx;
  const dy = y - fy;
  const dz = z - fz;
  const u = dx * dx * dx * (dx * (dx * 6 - 15) + 10);
  const v = dy * dy * dy * (dy * (dy * 6 - 15) + 10);
  const w = dz * dz * dz * (dz * (dz * 6 - 15) + 10);
  const A = PERM[X]! + Y;
  const B = PERM[X + 1]! + Y;
  const AA = PERM[A & 255]! + Z;
  const AB = PERM[(A + 1) & 255]! + Z;
  const BA = PERM[B & 255]! + Z;
  const BB = PERM[(B + 1) & 255]! + Z;
  const dx1 = dx - 1;
  const dy1 = dy - 1;
  const dz1 = dz - 1;
  let g = PERM[AA]!;
  const n000 = GX[g]! * dx + GY[g]! * dy + GZ[g]! * dz;
  g = PERM[BA]!;
  const n100 = GX[g]! * dx1 + GY[g]! * dy + GZ[g]! * dz;
  g = PERM[AB]!;
  const n010 = GX[g]! * dx + GY[g]! * dy1 + GZ[g]! * dz;
  g = PERM[BB]!;
  const n110 = GX[g]! * dx1 + GY[g]! * dy1 + GZ[g]! * dz;
  g = PERM[AA + 1]!;
  const n001 = GX[g]! * dx + GY[g]! * dy + GZ[g]! * dz1;
  g = PERM[BA + 1]!;
  const n101 = GX[g]! * dx1 + GY[g]! * dy + GZ[g]! * dz1;
  g = PERM[AB + 1]!;
  const n011 = GX[g]! * dx + GY[g]! * dy1 + GZ[g]! * dz1;
  g = PERM[BB + 1]!;
  const n111 = GX[g]! * dx1 + GY[g]! * dy1 + GZ[g]! * dz1;
  const x00 = n000 + u * (n100 - n000);
  const x10 = n010 + u * (n110 - n010);
  const x01 = n001 + u * (n101 - n001);
  const x11 = n011 + u * (n111 - n011);
  const y0 = x00 + v * (x10 - x00);
  const y1 = x01 + v * (x11 - x01);
  return (y0 + w * (y1 - y0)) * 1.6;
}

/**
 * Fractal noise. `cutoff` is the highest frequency worth evaluating for the
 * current mesh spacing; the last octave fades out so detail never pops.
 */
export function fbm(
  x: number,
  y: number,
  z: number,
  freq: number,
  octaves: number,
  cutoff = Infinity,
  gain = 0.5,
): number {
  let sum = 0;
  let amp = 1;
  let f = freq;
  for (let i = 0; i < octaves && f < cutoff; i++) {
    const fade = f * 2 > cutoff ? 2 * (1 - f / cutoff) : 1;
    sum += noise3(x * f + i * 17.13, y * f - i * 9.71, z * f + i * 5.37) * amp * fade;
    amp *= gain;
    f *= 2.03;
  }
  return sum;
}

/** Mean of one ridged octave. Skipped octaves still count for this much. */
const RIDGE_MEAN = 0.55;

/**
 * Ridged multifractal: sharp crests, smooth valleys. Range about [0, 1.6].
 * Octaves beyond `cutoff` add their mean, so coarse and fine meshes agree on
 * the average height.
 */
export function ridged(
  x: number,
  y: number,
  z: number,
  freq: number,
  octaves: number,
  cutoff = Infinity,
  gain = 0.5,
): number {
  let sum = 0;
  let amp = 1;
  let weight = 1;
  let f = freq;
  for (let i = 0; i < octaves; i++) {
    const fade = f * 2 > cutoff ? Math.max(0, 2 * (1 - f / cutoff)) : 1;
    let n = RIDGE_MEAN;
    if (fade > 0) {
      n = 1 - Math.abs(noise3(x * f - i * 7.7, y * f + i * 13.3, z * f - i * 3.1));
      n = RIDGE_MEAN + (n * n - RIDGE_MEAN) * fade;
    }
    sum += n * amp * weight;
    weight = Math.min(1, Math.max(0, n * 1.6));
    amp *= gain;
    f *= 2.07;
  }
  return sum;
}

function cellHash(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * One octave of impact craters. Returns height in units of crater radius:
 * bowl down to about -0.22, raised rim, flat elsewhere.
 */
export function craters(x: number, y: number, z: number, freq: number, density: number): number {
  const px = x * freq;
  const py = y * freq;
  const pz = z * freq;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  let h = 0;
  for (let k = -1; k <= 1; k++)
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const c = cellHash(ix + i, iy + j, iz + k);
        if ((c & 1023) / 1023 > density) continue;
        const cx = ix + i + 0.25 + (((c >>> 10) & 127) / 127) * 0.5;
        const cy = iy + j + 0.25 + (((c >>> 17) & 127) / 127) * 0.5;
        const cz = iz + k + 0.25 + (((c >>> 24) & 127) / 127) * 0.5;
        const radius = 0.16 + ((c >>> 5) & 31) * 0.0095;
        const dx = px - cx;
        const dy = py - cy;
        const dz = pz - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        const reach = radius * 1.7;
        if (d2 > reach * reach) continue;
        const d = Math.sqrt(d2) / radius;
        let v: number;
        if (d < 1) {
          const bowl = d * d;
          v = -0.22 + 0.3 * bowl * bowl;
          if (radius > 0.34 && d < 0.22) v += 0.1 * (1 - d / 0.22);
        } else {
          const t = 1 - (d - 1) / 0.7;
          v = 0.08 * t * t * t;
        }
        h += v * radius;
      }
  return h;
}
