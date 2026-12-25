import {
  DepthTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  NearestFilter,
  NoToneMapping,
  LinearSRGBColorSpace,
  PCFShadowMap,
  PerspectiveCamera,
  Quaternion,
  Scene,
  ShaderChunk,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  WebGLRenderer,
  type Texture,
} from 'three';
import type { CloudParams } from '../galaxy/types.ts';
import { viewUniforms, type Air } from './air.ts';
import { Pass } from './passes.ts';
import { ATMOSPHERE_FRAG } from './shaders/atmosphere.ts';
import {
  ADAPT_FRAG,
  BLACKHOLE_FRAG,
  COMPOSITE_FRAG,
  DOWN_FRAG,
  METER_FRAG,
  UP_FRAG,
} from './shaders/post.ts';

export interface GraphicsSettings {
  renderScale: number;
  msaa: number;
  shadows: number;
  airSteps: number;
  cloudSteps: number;
  terrainDetail: number;
  bloom: number;
  grain: number;
  aberration: number;
  gamma: number;
  flare: number;
}

/** One planet's air as the pipeline needs it this frame. */
export interface AirView {
  air: Air;
  clouds: CloudParams | null;
  cloudUniforms: Record<string, { value: unknown }> | null;
  /** Planet centre relative to the camera, in scene axes. */
  center: Vector3;
  bodyRotation: Quaternion;
  sunDir: Vector3;
  sunLight: Vector3;
}

export interface FrameInfo {
  airs: AirView[];
  /** Direction to the sun, its colour, and flare strength. */
  sunDir: Vector3 | null;
  sunColor: Vector3;
  sunStrength: number;
  blackHole: { center: Vector3; radius: number; sky: Texture; gain: number; noise: Texture } | null;
  time: number;
  dt: number;
}

// Three.js only checks the near end of the shadow box when depth is reversed, so ground far
// below a flying ship fell in a square of false shadow. Check both ends.
ShaderChunk.shadowmap_pars_fragment = ShaderChunk.shadowmap_pars_fragment.replaceAll(
  'inFrustum && shadowCoord.z <= 1.0',
  'inFrustum && shadowCoord.z <= 1.0 && shadowCoord.z >= 0.0',
);

const BLOOM_LEVELS = 7;

/**
 * Three.js layer for see-through effects near the ship: exhaust, beams, sparks, smoke.
 * They leave no depth behind, so the air pass would take their pixels for the ground or
 * sky behind them and paint haze and cloud on top. They are drawn after it instead.
 */
export const EFFECTS_LAYER = 1;

const COPY_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
uniform sampler2D tColor;
void main() { outColor = vec4(texture(tColor, vUv).rgb, 1.0); }`;

/** Owns the renderer: HDR scene, planetary air, bloom, exposure and grading. */
export class Pipeline {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(65, 1, 0.08, 1e15);
  readonly scene = new Scene();
  readonly reversed: boolean;
  width = 1;
  height = 1;
  /** Extra resolution factor steered by the frame-rate governor. */
  dynamicScale = 1;
  readonly look = {
    hurt: 0,
    fade: 1,
    warp: 0,
    heat: 0,
    fadeColor: new Vector3(0, 0, 0),
    exposureMin: 0.04,
    exposureMax: 3.2,
    /** Extra stops for a staged shot, as a factor. */
    push: 1,
    key: 0.165,
    vignette: 0.42,
  };
  private sceneTarget!: WebGLRenderTarget;
  private ping!: WebGLRenderTarget;
  private pong!: WebGLRenderTarget;
  /** The hazed picture again, sharing the scene's depth so effects can hide behind things. */
  private front!: WebGLRenderTarget;
  private readonly copy = new Pass(COPY_FRAG, { tColor: { value: null } });
  private bloom: WebGLRenderTarget[] = [];
  private bloomUp: WebGLRenderTarget[] = [];
  private meter: WebGLRenderTarget;
  private exposure: [WebGLRenderTarget, WebGLRenderTarget];
  private airPass: Pass | null = null;
  private airKey = '';
  private frame = 0;
  private readonly down: Pass;
  private readonly up: Pass;
  private readonly meterPass: Pass;
  private readonly adapt: Pass;
  private readonly composite: Pass;
  private readonly hole: Pass;
  private readonly view = viewUniforms();
  private readonly m4 = new Matrix4();
  private readonly v3 = new Vector3();
  settings: GraphicsSettings;

  constructor(canvas: HTMLCanvasElement, settings: GraphicsSettings) {
    this.settings = settings;
    const probe = document.createElement('canvas').getContext('webgl2');
    this.reversed = !!probe?.getExtension('EXT_clip_control');
    probe?.getExtension('WEBGL_lose_context')?.loseContext();
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      reversedDepthBuffer: this.reversed,
      logarithmicDepthBuffer: !this.reversed,
      stencil: false,
    });
    const r = this.renderer;
    r.toneMapping = NoToneMapping;
    r.outputColorSpace = LinearSRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    r.shadowMap.autoUpdate = true;
    r.info.autoReset = false;
    this.meter = new WebGLRenderTarget(64, 64, {
      type: HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    });
    const one = () =>
      new WebGLRenderTarget(1, 1, {
        type: HalfFloatType,
        depthBuffer: false,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
      });
    this.exposure = [one(), one()];
    this.down = new Pass(DOWN_FRAG, {
      tColor: { value: null },
      uTexel: { value: new Vector2() },
      uFirst: { value: 0 },
    });
    this.up = new Pass(UP_FRAG, {
      tColor: { value: null },
      tBase: { value: null },
      uTexel: { value: new Vector2() },
      uSpread: { value: 0.6 },
    });
    this.meterPass = new Pass(METER_FRAG, { tColor: { value: null } });
    this.adapt = new Pass(ADAPT_FRAG, {
      tMeter: { value: this.meter.texture },
      tPrevious: { value: null },
      uRate: { value: 1 },
      uRange: { value: new Vector2(0.05, 3) },
      uKey: { value: 0.12 },
    });
    this.composite = new Pass(COMPOSITE_FRAG, {
      ...this.view,
      tBloom: { value: null },
      tExposure: { value: null },
      uResolution: { value: new Vector2() },
      uBloom: { value: 0.06 },
      uTime: { value: 0 },
      uGrain: { value: 0.5 },
      uAberration: { value: 0.5 },
      uVignette: { value: 0.7 },
      uGamma: { value: 1 },
      uSun: { value: new Vector3() },
      uSunColor: { value: new Vector3(1, 1, 1) },
      uFlare: { value: 1 },
      uHurt: { value: 0 },
      uFade: { value: 0 },
      uFadeColor: { value: new Vector3() },
      uWarp: { value: 0 },
      uHeat: { value: 0 },
    });
    this.hole = new Pass(BLACKHOLE_FRAG, {
      ...this.view,
      tSky: { value: null },
      tNoise: { value: null },
      uCenter: { value: new Vector3() },
      uHoleRadius: { value: 1 },
      uSkyGain: { value: 1 },
      uTime: { value: 0 },
    });
    this.resize();
  }

  resize(): void {
    const canvas = this.renderer.domElement;
    const cssW = canvas.clientWidth || window.innerWidth;
    const cssH = canvas.clientHeight || window.innerHeight;
    const scale =
      Math.min(window.devicePixelRatio || 1, 2) * this.settings.renderScale * this.dynamicScale;
    const w = Math.max(2, Math.round(cssW * scale));
    const h = Math.max(2, Math.round(cssH * scale));
    this.camera.aspect = cssW / cssH;
    this.camera.updateProjectionMatrix();
    if (w === this.width && h === this.height && this.sceneTarget?.samples === this.settings.msaa)
      return;
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    const old = [this.sceneTarget, this.ping, this.pong, this.front];
    for (const t of [...old, ...this.bloom, ...this.bloomUp]) t?.dispose();
    const depth = new DepthTexture(w, h, FloatType);
    this.sceneTarget = new WebGLRenderTarget(w, h, {
      type: HalfFloatType,
      samples: this.settings.msaa,
      depthTexture: depth,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
    const plain = (pw: number, ph: number) =>
      new WebGLRenderTarget(pw, ph, {
        type: HalfFloatType,
        depthBuffer: false,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
      });
    this.ping = plain(w, h);
    this.pong = plain(w, h);
    this.front = new WebGLRenderTarget(w, h, {
      type: HalfFloatType,
      depthTexture: depth,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
    this.bloom = [];
    this.bloomUp = [];
    for (
      let i = 0, bw = w >> 1, bh = h >> 1;
      i < BLOOM_LEVELS && bw > 3 && bh > 3;
      i++, bw >>= 1, bh >>= 1
    ) {
      this.bloom.push(plain(bw, bh));
      this.bloomUp.push(plain(bw, bh));
    }
  }

  /** Radians covered by one pixel at the centre of the view. */
  get pixelAngle(): number {
    return (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height;
  }

  /** Scene-space direction to canvas fraction (0..1, y down); z is negative when behind. */
  project(dir: Vector3, out: Vector3): Vector3 {
    const v = this.v3.copy(dir).applyMatrix4(this.camera.matrixWorldInverse);
    const f = 1 / Math.tan((this.camera.fov * Math.PI) / 360);
    const z = -v.z;
    out.set(
      0.5 + (0.5 * f * v.x) / (this.camera.aspect * Math.abs(z)),
      0.5 - (0.5 * f * v.y) / Math.abs(z),
      z,
    );
    return out;
  }

  private airMaterial(clouds: boolean): Pass {
    const key = `${this.settings.airSteps}/${this.settings.cloudSteps}`;
    if (!this.airPass || this.airKey !== key) {
      this.airPass?.dispose();
      this.airPass = new Pass(
        ATMOSPHERE_FRAG,
        {},
        { AIR_STEPS: this.settings.airSteps, CLOUD_STEPS: this.settings.cloudSteps },
      );
      this.airKey = key;
    }
    void clouds;
    return this.airPass;
  }

  /** Draws a frame. The star map passes its own scene and camera. */
  render(info: FrameInfo, scene = this.scene, camera = this.camera): void {
    const { renderer: r, view } = this;
    const s = this.settings;
    this.frame++;
    r.info.reset();
    camera.updateMatrixWorld();
    const mapSize = s.shadows;
    r.shadowMap.enabled = mapSize > 0;

    r.setRenderTarget(this.sceneTarget);
    r.setClearColor(0x000000, 1);
    r.clear();
    // With nothing to paint over them, effects can go in with the rest and be smoothed too.
    const effectsLast = info.airs.length > 0 || !!info.blackHole;
    camera.layers.set(0);
    if (!effectsLast) camera.layers.enable(EFFECTS_LAYER);
    r.render(scene, camera);

    const tan = Math.tan((camera.fov * Math.PI) / 360);
    view.uTanHalf.value.set(tan * camera.aspect, tan);
    view.uNearFar.value.set(camera.near, camera.far);
    view.uLogDepth.value = this.reversed ? 0 : 1;
    view.tDepth.value = this.sceneTarget.depthTexture;
    view.uCameraRotation.value.setFromMatrix4(camera.matrixWorld);
    view.uFrame.value = this.frame;
    view.uPixelAngle.value = this.pixelAngle;

    let current: WebGLRenderTarget = this.sceneTarget;
    const swap = () => (current === this.ping ? this.pong : this.ping);

    if (info.blackHole) {
      const u = this.hole.uniforms;
      u.tColor!.value = current.texture;
      u.tSky!.value = info.blackHole.sky;
      u.tNoise!.value = info.blackHole.noise;
      (u.uCenter!.value as Vector3).copy(info.blackHole.center);
      u.uHoleRadius!.value = info.blackHole.radius;
      u.uSkyGain!.value = info.blackHole.gain;
      u.uTime!.value = info.time;
      const target = swap();
      this.hole.render(r, target);
      current = target;
    }

    for (const a of info.airs) {
      const pass = this.airMaterial(!!a.clouds);
      const distance = a.center.length();
      const uniforms: Record<string, { value: unknown }> = {
        ...a.air.uniforms,
        ...view,
        ...(a.cloudUniforms ?? {
          tCloudNoise: { value: null },
          tCloudMap: { value: null },
          uCloudMapped: { value: 0 },
          uCloudCoverage: { value: 0 },
          uCloudShell: { value: new Vector2(0, 1) },
          uCloudSeed: { value: new Vector3() },
          uCloudBanding: { value: 0 },
          uTime: { value: 0 },
        }),
        tColor: { value: current.texture },
        uCameraUp: { value: a.center.clone().multiplyScalar(-1 / distance) },
        uCameraHeight: { value: Math.max(0.5, distance - a.air.radius) },
        uToBody: {
          value: new Matrix3().setFromMatrix4(
            this.m4.makeRotationFromQuaternion(a.bodyRotation.clone().invert()),
          ),
        },
        uSunDir: { value: a.sunDir },
        uSunLight: { value: a.sunLight },
        uCloudColor: { value: new Vector3(...(a.clouds?.color ?? [1, 1, 1])) },
        uCloudsOn: { value: a.clouds && s.cloudSteps > 0 ? 1 : 0 },
      };
      Object.assign(pass.uniforms, uniforms);
      pass.material.uniforms = pass.uniforms;
      pass.material.uniformsNeedUpdate = true;
      const target = swap();
      pass.render(r, target);
      current = target;
    }

    if (effectsLast) current = this.renderEffects(current, scene, camera);

    this.renderBloom(current);
    this.renderExposure(current, info.dt);

    const u = this.composite.uniforms;
    u.tColor!.value = current.texture;
    u.tBloom!.value = this.bloomUp[0]!.texture;
    u.tExposure!.value = this.exposure[0].texture;
    (u.uResolution!.value as Vector2).set(this.width, this.height);
    u.uBloom!.value = 0.075 * s.bloom;
    u.uTime!.value = info.time % 1000;
    u.uGrain!.value = s.grain;
    u.uAberration!.value = s.aberration;
    u.uVignette!.value = this.look.vignette;
    u.uGamma!.value = s.gamma;
    u.uHurt!.value = this.look.hurt;
    u.uFade!.value = this.look.fade;
    (u.uFadeColor!.value as Vector3).copy(this.look.fadeColor);
    u.uWarp!.value = this.look.warp;
    u.uHeat!.value = this.look.heat;
    u.uFlare!.value = s.flare;
    const sun = u.uSun!.value as Vector3;
    if (info.sunDir) {
      const p = this.project(info.sunDir, new Vector3());
      const near = Math.max(Math.abs(p.x - 0.5), Math.abs(p.y - 0.5));
      sun.set(p.x, 1 - p.y, p.z > 0 && near < 0.75 ? info.sunStrength : 0);
      (u.uSunColor!.value as Vector3).copy(info.sunColor);
    } else sun.z = 0;
    this.composite.render(r, null);
  }

  private renderEffects(
    source: WebGLRenderTarget,
    scene: Scene,
    camera: PerspectiveCamera,
  ): WebGLRenderTarget {
    const r = this.renderer;
    this.copy.uniforms.tColor!.value = source.texture;
    this.copy.render(r, this.front);
    const { autoClear } = r;
    const { autoUpdate } = r.shadowMap;
    // Matrices and shadows are already up to date from the main draw.
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    scene.matrixWorldAutoUpdate = false;
    camera.layers.set(EFFECTS_LAYER);
    r.setRenderTarget(this.front);
    r.render(scene, camera);
    camera.layers.set(0);
    scene.matrixWorldAutoUpdate = true;
    r.shadowMap.autoUpdate = autoUpdate;
    r.autoClear = autoClear;
    return this.front;
  }

  private renderBloom(source: WebGLRenderTarget): void {
    const r = this.renderer;
    let from: WebGLRenderTarget = source;
    this.bloom.forEach((target, i) => {
      const u = this.down.uniforms;
      u.tColor!.value = from.texture;
      (u.uTexel!.value as Vector2).set(1 / from.width, 1 / from.height);
      u.uFirst!.value = i === 0 ? 1 : 0;
      this.down.render(r, target);
      from = target;
    });
    for (let i = this.bloom.length - 2; i >= 0; i--) {
      const u = this.up.uniforms;
      u.tColor!.value = from.texture;
      u.tBase!.value = this.bloom[i]!.texture;
      (u.uTexel!.value as Vector2).set(1 / from.width, 1 / from.height);
      u.uSpread!.value = 0.62;
      this.up.render(r, this.bloomUp[i]!);
      from = this.bloomUp[i]!;
    }
  }

  private renderExposure(source: WebGLRenderTarget, dt: number): void {
    const r = this.renderer;
    // Meter a small bloom level: cheap, and single hot pixels do not count.
    this.meterPass.uniforms.tColor!.value = (this.bloom[2] ?? source).texture;
    this.meterPass.render(r, this.meter);
    const u = this.adapt.uniforms;
    u.tPrevious!.value = this.exposure[0].texture;
    u.uRate!.value = this.frame < 4 ? 1 : 1 - Math.exp(-dt * 1.7);
    (u.uRange!.value as Vector2).set(this.look.exposureMin, this.look.exposureMax);
    u.uKey!.value = this.look.key;
    this.adapt.render(r, this.exposure[1]);
    this.exposure.reverse();
  }

  /** Snaps exposure to the next frame, after a cut. */
  resetExposure(): void {
    this.frame = 0;
  }

  readPixels(): Uint8Array {
    const gl = this.renderer.getContext();
    const out = new Uint8Array(this.width * this.height * 4);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  readonly scissor = new Vector4();
}
