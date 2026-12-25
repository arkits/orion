import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  PMREMGenerator,
  Points,
  Quaternion,
  ShaderMaterial,
  BoxGeometry,
  Vector3,
  WebGLCubeRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { Rng, hashString } from '../core/rng.ts';
import type { Catalog } from '../galaxy/catalog.ts';
import { ARMS, SUN } from '../galaxy/density.ts';
import { starColor } from '../galaxy/startypes.ts';
import type { StarSystem } from '../galaxy/types.ts';
import { Pass } from './passes.ts';

/** GLSL twin of `galaxy/density.ts`, in units of 1000 light years. */
export const GALAXY_GLSL = /* glsl */ `
const vec4 ARMS[5] = vec4[5](
  ${ARMS.map((a) => `vec4(${(a.r0 / 1000).toFixed(3)}, ${Math.tan(a.pitch).toFixed(5)}, ${a.k.toFixed(3)}, ${a.name === 'Orion Spur' ? '0.55' : '9.0'})`).join(',\n  ')});

float armStrength(vec3 p, float shift) {
  float r = length(p.xz);
  float a = atan(-p.z, -p.x);
  float best = 0.0;
  for (int i = 0; i < 5; i++) {
    if (abs(a) > ARMS[i].w) continue;
    float turn = log(r / ARMS[i].x) / ARMS[i].y + a;
    turn -= 6.2831853 * floor(turn / 6.2831853 + 0.5);
    float off = turn * ARMS[i].y * r + shift;
    float w = 1.0 + r * 0.032;
    best = max(best, ARMS[i].z * exp(-0.5 * off * off / (w * w)));
  }
  return best * clamp((r - 9.0) / 6.0, 0.0, 1.0);
}

/** rgb: light given off, w: dust extinction per kly. */
vec4 galaxyMedium(vec3 p, sampler3D noise) {
  float r = length(p.xz);
  float h = abs(p.y);
  float arm = armStrength(p, 0.0);
  vec3 q = p * 0.07;
  float n1 = textureLod(noise, q, 0.0).r;
  float n2 = textureLod(noise, q * 3.7 + n1 * 0.12, 0.0).r;
  float n3 = textureLod(noise, q * 13.0 + n2 * 0.08, 0.0).g;
  float n4 = textureLod(noise, q * 47.0 + n1 * 0.2, 0.0).r;
  float clump = n1 * 0.5 + n2 * 0.35 + n3 * 0.15;
  float edge = 1.0 / (1.0 + exp((r - 46.0) / 2.5));
  float hole = 1.0 - 0.75 * exp(-(r * r) / 81.0);
  float thin = exp(-(r - 26.67) / 8.5 - h / 0.98) * hole * edge;
  float young = thin * arm * smoothstep(0.35, 0.75, clump) * exp(-h / 0.5);
  vec2 b = vec2(p.x * 0.8823 + p.z * 0.4706, -p.x * 0.4706 + p.z * 0.8823) / vec2(7.2, 2.7);
  float bar = 9.5 * exp(-sqrt(dot(b, b) + p.y * p.y / 2.89) * 1.55);
  float core = 60.0 * exp(-length(p) / 0.35);
  vec3 light = vec3(1.0, 0.88, 0.76) * thin * thin * (0.7 + 0.4 * arm);
  light += vec3(0.72, 0.82, 1.12) * young * 2.6;
  light += vec3(1.3, 0.34, 0.5) * young * smoothstep(0.66, 0.9, n2 * 0.7 + n3 * 0.35) * 3.2;
  light += vec3(1.0, 0.78, 0.52) * (bar + core) * 0.85;
  float lane = armStrength(p, 1.1) * 1.1 + 0.25;
  float dust = 1.5 * lane * exp(-h / (0.07 + 0.3 * n1 * n1 + 0.12 * n3)) * edge * exp(-(r - 26.67) / 14.0) * (smoothstep(0.42, 0.72, n2 * 0.6 + n3 * 0.45) * 1.6 + smoothstep(0.5, 0.74, n4 * 0.6 + n3 * 0.45) * 1.3);
  dust *= 1.0 - 0.7 * exp(-(r * r) / 30.0);
  return vec4(light, dust);
}`;

const SKY_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 outColor;
uniform mat3 uFace;
uniform mat3 uToGalaxy;
uniform vec3 uOrigin;
uniform sampler3D tNoise;
${GALAXY_GLSL}
float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main() {
  vec3 dir = normalize(uToGalaxy * (uFace * vec3(vUv * 2.0 - 1.0, 1.0)));
  vec3 light = vec3(0.0);
  vec3 through = vec3(1.0);
  float jitter = hash13(vec3(gl_FragCoord.xy, uFace[0].x + uFace[1].y * 2.0 + uFace[2].z * 4.0));
  float last = 0.0;
  for (int i = 0; i < 160; i++) {
    float q = (float(i) + 0.3 + 0.4 * jitter) / 160.0;
    float qn = float(i + 1) / 160.0;
    float t = 90.0 * q * q * q + q * 0.6;
    float next = 90.0 * qn * qn * qn + qn * 0.6;
    float dt = next - last;
    last = next;
    vec4 m = galaxyMedium(uOrigin + dir * t, tNoise);
    // The Sun sits in a bubble swept clear of dust; assume other systems do too.
    m.w *= smoothstep(0.35, 1.6, t);
    light += through * m.rgb * dt;
    through *= exp(-m.w * dt * vec3(0.42, 0.5, 0.6));
  }
  // Unresolved starlight has grain.
  float g = textureLod(tNoise, dir * 31.0, 0.0).g;
  light *= 0.9 + g * 0.2;
  light *= 0.034;
  // Film-like toe: sinks the haze, keeps the band. The shoulder tames the core.
  float l = dot(light, vec3(0.3, 0.55, 0.15));
  float toe = l * l / (l * l + 0.05);
  light = mix(vec3(l), light, 1.25) * toe * 3.0 / (1.0 + l * 2.6);
  // A little extragalactic light so black is never quite empty.
  outColor = vec4(light + vec3(0.00022, 0.00026, 0.0004), 1.0);
}`;

const FACES: [number[], number[], number[]][] = [
  [
    [0, 0, -1],
    [0, -1, 0],
    [1, 0, 0],
  ],
  [
    [0, 0, 1],
    [0, -1, 0],
    [-1, 0, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, -1, 0],
  ],
  [
    [1, 0, 0],
    [0, -1, 0],
    [0, 0, 1],
  ],
  [
    [-1, 0, 0],
    [0, -1, 0],
    [0, 0, -1],
  ],
];

/** Everything at infinity: the galaxy as seen from here, and the stars around it. */
export class Sky {
  readonly cube: WebGLCubeRenderTarget;
  readonly dome: Mesh<BoxGeometry, ShaderMaterial>;
  readonly stars: Points<BufferGeometry, ShaderMaterial>;
  environment: Texture | null = null;
  private environmentTarget: { dispose(): void } | null = null;
  private pass: Pass;

  constructor(
    private readonly renderer: WebGLRenderer,
    noise: Texture,
    size = 1024,
  ) {
    this.cube = new WebGLCubeRenderTarget(size, {
      type: HalfFloatType,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
    });
    this.pass = new Pass(SKY_FRAG, {
      uFace: { value: new Matrix3() },
      uToGalaxy: { value: new Matrix3() },
      uOrigin: { value: new Vector3() },
      tNoise: { value: noise },
    });
    this.dome = new Mesh(
      new BoxGeometry(2, 2, 2),
      new ShaderMaterial({
        uniforms: { tSky: { value: this.cube.texture }, uGain: { value: 1 } },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
            gl_Position = vec4(p.xy, FAR_Z * p.w, p.w);
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          uniform samplerCube tSky;
          uniform float uGain;
          void main() { gl_FragColor = vec4(textureCube(tSky, vDir).rgb * uGain, 1.0); }`,
        side: BackSide,
        depthWrite: false,
        depthTest: false,
        defines: { FAR_Z: '0.0' },
      }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.stars = new Points(
      new BufferGeometry(),
      new ShaderMaterial({
        uniforms: {
          uGain: { value: 1 },
          uScale: { value: 1 },
          uTwinkle: { value: 0 },
          uTime: { value: 0 },
        },
        vertexShader: /* glsl */ `
          attribute vec4 aStar;
          varying vec3 vColor;
          varying float vHot;
          uniform float uScale;
          uniform float uTwinkle;
          uniform float uGain;
          uniform float uTime;
          void main() {
            vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
            gl_Position = vec4(p.xy, 0.0, p.w);
            float flux = aStar.w;
            float t = sin(uTime * 9.0 + position.x * 9000.0) * sin(uTime * 13.7 + position.y * 7000.0);
            flux *= 1.0 + t * uTwinkle * 0.5;
            // Bright stars grow, faint ones dim.
            float size = clamp(1.7 + 1.9 * pow(flux, 0.33), 1.8, 11.0);
            gl_PointSize = size * uScale;
            vHot = clamp(flux, 0.0, 6.0);
            vColor = aStar.rgb * min(3.4 * pow(flux, 0.62), 40.0) * uGain;
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vHot;
          void main() {
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            float r = dot(p, p);
            if (r > 1.0) discard;
            float core = exp(-r * 7.0);
            float spike = exp(-abs(p.x) * 16.0) * exp(-abs(p.y) * 2.5) + exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 2.5);
            gl_FragColor = vec4(vColor * (core + spike * 0.14 * smoothstep(1.5, 5.0, vHot)), 1.0);
          }`,
        blending: AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: false,
      }),
    );
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -999;
  }

  /** Redraws the sky for a new system. */
  build(system: StarSystem, catalog: Catalog): void {
    const toGalaxy = new Matrix4().makeRotationFromQuaternion(system.skyRotation.clone().invert());
    const u = this.pass.uniforms;
    (u.uToGalaxy!.value as Matrix3).setFromMatrix4(toGalaxy);
    (u.uOrigin!.value as Vector3).set(...system.star.pos).multiplyScalar(0.001);
    const previous = this.renderer.getRenderTarget();
    FACES.forEach(([s, t, f], i) => {
      (u.uFace!.value as Matrix3).set(
        s[0]!,
        t[0]!,
        f[0]!,
        s[1]!,
        t[1]!,
        f[1]!,
        s[2]!,
        t[2]!,
        f[2]!,
      );
      this.cube.texture.generateMipmaps = i === 5;
      this.pass.render(this.renderer, this.cube, i);
    });
    this.renderer.setRenderTarget(previous);
    const pmrem = new PMREMGenerator(this.renderer);
    this.environmentTarget?.dispose();
    const env = pmrem.fromCubemap(this.cube.texture);
    this.environmentTarget = env;
    this.environment = env.texture;
    pmrem.dispose();
    this.buildStars(system, catalog, system.skyRotation);
  }

  private buildStars(system: StarSystem, catalog: Catalog, rotation: Quaternion): void {
    const here = system.star.pos;
    const position: number[] = [];
    const star: number[] = [];
    const v = new Vector3();
    const add = (x: number, y: number, z: number, mag: number, teff: number, gain = 1) => {
      const d = Math.sqrt(x * x + y * y + z * z);
      if (d < 0.002) return;
      const apparent = mag + 5 * Math.log10(d / 32.616);
      if (apparent > 7.4) return;
      v.set(x / d, y / d, z / d).applyQuaternion(rotation);
      position.push(v.x, v.y, v.z);
      const c = starColor(teff);
      // Eyes and cameras both wash star colours out; keep some of it.
      star.push(
        0.25 + c[0] * 0.75,
        0.25 + c[1] * 0.75,
        0.25 + c[2] * 0.75,
        10 ** (-0.4 * (apparent - 2.2)) * gain,
      );
    };
    const ox = SUN[0] - here[0];
    const oy = SUN[1] - here[1];
    const oz = SUN[2] - here[2];
    for (let i = 0; i < catalog.count; i++)
      add(
        catalog.x[i]! + ox,
        catalog.y[i]! + oy,
        catalog.z[i]! + oz,
        catalog.mag[i]! / 100,
        catalog.teff[i]! * 100,
      );
    add(ox, oy, oz, 4.83, 5772);
    const fromSol = Math.hypot(ox, oy, oz);
    if (fromSol > 60) {
      for (const s of catalog.near(here, 90))
        if (!s.real) add(s.pos[0] - here[0], s.pos[1] - here[1], s.pos[2] - here[2], s.mag, s.teff);
      // Far from home the catalogue thins out: fill in distant giants along the disc.
      const missing = Math.min(1, fromSol / 1500) * 5200;
      const rng = new Rng(hashString(system.star.id));
      const flat = Math.exp(-Math.abs(here[1]) / 2500);
      for (let i = 0; i < missing; i++) {
        const [x, y, z] = rng.unitVector();
        const d = 60 + 1400 * rng.next() ** 0.5;
        const squash = 1 - 0.72 * flat * rng.next();
        const teff = rng.chance(0.4) ? rng.range(3200, 4900) : rng.range(8000, 24000);
        const app = 7.4 - 6.2 * rng.next() ** 5;
        const l = Math.hypot(x, y * squash, z);
        add(
          (x / l) * d,
          ((y * squash) / l) * d,
          (z / l) * d,
          app - 5 * Math.log10(d / 32.616),
          teff,
        );
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
    g.setAttribute('aStar', new BufferAttribute(new Float32Array(star), 4));
    this.stars.geometry.dispose();
    this.stars.geometry = g;
  }
}
