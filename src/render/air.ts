import {
  ClampToEdgeWrapping,
  HalfFloatType,
  LinearFilter,
  Matrix3,
  RGBAFormat,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { clamp } from '../core/math.ts';
import type { AtmosphereParams, CloudParams } from '../galaxy/types.ts';
import { Pass } from './passes.ts';
import { IRRADIANCE_FRAG, MULTI_FRAG, TRANSMITTANCE_FRAG } from './shaders/atmosphere.ts';

const table = (w: number, h: number) =>
  new WebGLRenderTarget(w, h, {
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    depthBuffer: false,
    generateMipmaps: false,
  });

/** Precomputed light tables for one planet's atmosphere, plus the uniforms that go with them. */
export class Air {
  readonly uniforms: Record<string, IUniform>;
  private readonly targets: WebGLRenderTarget[];
  private readonly irradiance = new Float32Array(64 * 4);

  constructor(
    renderer: WebGLRenderer,
    readonly radius: number,
    readonly params: AtmosphereParams,
  ) {
    const p = params;
    const transmittance = table(256, 64);
    const multi = table(32, 32);
    const irradiance = table(64, 1);
    this.targets = [transmittance, multi, irradiance];
    this.uniforms = {
      uRadius: { value: radius },
      uAirHeight: { value: p.height },
      uRayleigh: { value: new Vector3(...p.rayleigh) },
      uRayleighScale: { value: p.rayleighScale },
      uMieScatter: { value: new Vector3(...p.mieColor).multiplyScalar(p.mie) },
      uMieExtinction: { value: p.mie * 1.11 },
      uMieScale: { value: p.mieScale },
      uMieG: { value: p.mieG },
      uAbsorb: { value: new Vector3(...p.absorb) },
      tTransmittance: { value: null },
      tMulti: { value: null },
      tIrradiance: { value: null },
    };
    const steps: [string, WebGLRenderTarget, string][] = [
      [TRANSMITTANCE_FRAG, transmittance, 'tTransmittance'],
      [MULTI_FRAG, multi, 'tMulti'],
      [IRRADIANCE_FRAG, irradiance, 'tIrradiance'],
    ];
    const previous = renderer.getRenderTarget();
    for (const [frag, target, name] of steps) {
      const pass = new Pass(frag, this.uniforms);
      pass.render(renderer, target);
      this.uniforms[name]!.value = target.texture;
      pass.dispose();
    }
    const half = new Uint16Array(64 * 4);
    renderer.readRenderTargetPixels(irradiance, 0, 0, 64, 1, half);
    for (let i = 0; i < half.length; i++) this.irradiance[i] = fromHalf(half[i]!);
    renderer.setRenderTarget(previous);
  }

  /** Sky light on level ground for unit sunlight, by sine of the sun's elevation. */
  skyLight(mu: number, out: Vector3): Vector3 {
    const x = clamp((mu * 0.5 + 0.5) * 63, 0, 62.999);
    const i = Math.floor(x);
    const f = x - i;
    const at = (c: number) =>
      this.irradiance[i * 4 + c]! * (1 - f) + this.irradiance[(i + 1) * 4 + c]! * f;
    return out.set(at(0), at(1), at(2));
  }

  /** Fraction of sunlight that reaches a height, on the CPU. */
  sunlight(height: number, mu: number, out: Vector3): Vector3 {
    const p = this.params;
    const R = this.radius;
    const h = clamp(height, 0, p.height);
    const r = R + h;
    const horizon = -Math.sqrt(h * (2 * R + h)) / r;
    const visible = clamp((mu - horizon + 0.012) / 0.024, 0, 1);
    if (visible === 0) return out.set(0, 0, 0);
    if (height >= p.height && mu > -0.05) return out.set(1, 1, 1);
    const b = r * mu;
    const far = -b + Math.sqrt(Math.max(0, b * b + (p.height - h) * (2 * R + p.height + h)));
    let ray = 0;
    let mie = 0;
    let zone = 0;
    for (let i = 0; i < 24; i++) {
      const t = ((i + 0.5) / 24) ** 2 * far;
      const dt = (far * (2 * i + 1)) / 576;
      const a = Math.sqrt(t * t + 2 * r * mu * t + r * r) - R;
      ray += Math.exp(-Math.max(a, 0) / p.rayleighScale) * dt;
      mie += Math.exp(-Math.max(a, 0) / p.mieScale) * dt;
      zone += Math.max(0, 1 - Math.abs(a - p.rayleighScale * 3.1) / (p.rayleighScale * 1.9)) * dt;
    }
    const f = (i: 0 | 1 | 2) =>
      visible * Math.exp(-(p.rayleigh[i] * ray + p.mie * 1.11 * mie + p.absorb[i] * zone));
    return out.set(f(0), f(1), f(2));
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
  }
}

export function fromHalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 31;
  const f = h & 1023;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return s * 65504;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}

/** Uniforms for shaders that sample the cloud layer. */
export function cloudUniforms(
  noise: Texture,
  clouds: CloudParams | null,
  map: Texture | null,
  seed: number,
): Record<string, IUniform> {
  return {
    tCloudNoise: { value: noise },
    tCloudMap: { value: map },
    uCloudMapped: { value: map ? 1 : 0 },
    uCloudCoverage: { value: clouds?.coverage ?? 0 },
    uCloudShell: { value: new Vector2(clouds?.bottom ?? 0, clouds?.top ?? 1) },
    uCloudSeed: { value: new Vector3((seed % 71) / 7.1, (seed % 53) / 5.3, (seed % 37) / 3.7) },
    uCloudBanding: { value: clouds?.banding ?? 0 },
    uTime: { value: 0 },
  };
}

export const viewUniforms = () => ({
  tColor: { value: null as Texture | null },
  tDepth: { value: null as Texture | null },
  uNearFar: { value: new Vector2(0.1, 1e14) },
  uLogDepth: { value: 0 },
  uCameraRotation: { value: new Matrix3() },
  uTanHalf: { value: new Vector2(1, 1) },
  uFrame: { value: 0 },
  uPixelAngle: { value: 0.001 },
});
