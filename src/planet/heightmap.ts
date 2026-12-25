const PATCH = new Float64Array(16);

/** Real elevation data: 16-bit samples, longitude -180..180 by latitude 90..-90. */
export class Heightmap {
  readonly width: number;
  readonly height: number;
  private readonly step: number;
  readonly data: Int16Array;

  constructor(packed: ArrayBuffer) {
    const view = new DataView(packed);
    const w = (this.width = view.getUint32(0, true));
    const h = (this.height = view.getUint32(4, true));
    this.step = view.getFloat32(8, true);
    const lo = new Uint8Array(packed, 12, w * h);
    const hi = new Uint8Array(packed, 12 + w * h, w * h);
    const q = (this.data = new Int16Array(w * h));
    for (let i = 0; i < q.length; i++) {
      const z = lo[i]! | (hi[i]! << 8);
      const d = (z >>> 1) ^ -(z & 1);
      const x = i % w;
      const a = x ? q[i - 1]! : 0;
      const b = i >= w ? q[i - w]! : 0;
      const c = x && i >= w ? q[i - w - 1]! : 0;
      q[i] = d + a + b - (x && i >= w ? c : 0);
    }
  }

  private at(x: number, y: number): number {
    const w = this.width;
    // Rows beyond a pole continue down the opposite meridian.
    if (y < 0) {
      y = -1 - y;
      x += w >> 1;
    } else if (y >= this.height) {
      y = 2 * this.height - 1 - y;
      x += w >> 1;
    }
    return this.data[y * w + (((x % w) + w) % w)]! * this.step;
  }

  /** Catmull-Rom interpolated height in metres plus a local slope estimate. */
  sample(
    x: number,
    y: number,
    z: number,
    out: { height: number; slope: number },
    radius: number,
  ): void {
    const lat = Math.asin(y < -1 ? -1 : y > 1 ? 1 : y);
    const lon = Math.atan2(-z, x);
    const u = (lon / (2 * Math.PI) + 0.5) * this.width - 0.5;
    const v = (0.5 - lat / Math.PI) * this.height - 0.5;
    const ix = Math.floor(u);
    const iy = Math.floor(v);
    const fx = u - ix;
    const fy = v - iy;
    const wx0 = fx * (-0.5 + fx * (1 - 0.5 * fx));
    const wx1 = 1 + fx * fx * (1.5 * fx - 2.5);
    const wx2 = fx * (0.5 + fx * (2 - 1.5 * fx));
    const wx3 = fx * fx * (0.5 * fx - 0.5);
    const wy0 = fy * (-0.5 + fy * (1 - 0.5 * fy));
    const wy1 = 1 + fy * fy * (1.5 * fy - 2.5);
    const wy2 = fy * (0.5 + fy * (2 - 1.5 * fy));
    const wy3 = fy * fy * (0.5 * fy - 0.5);
    const s = PATCH;
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 4; i++) s[j * 4 + i] = this.at(ix - 1 + i, iy - 1 + j);
    const row = (j: number) => s[j]! * wx0 + s[j + 1]! * wx1 + s[j + 2]! * wx2 + s[j + 3]! * wx3;
    out.height = row(0) * wy0 + row(4) * wy1 + row(8) * wy2 + row(12) * wy3;
    // Steepness at the four surrounding samples, blended so it never jumps between cells.
    const steep = (k: number) => Math.hypot(s[k + 1]! - s[k - 1]!, s[k + 4]! - s[k - 4]!) / 2;
    const top = steep(5) * (1 - fx) + steep(6) * fx;
    const bottom = steep(9) * (1 - fx) + steep(10) * fx;
    out.slope = (top * (1 - fy) + bottom * fy) / ((Math.PI * radius) / this.height);
  }
}
