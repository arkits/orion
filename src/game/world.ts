import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  Points,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Data3DTexture,
  type PerspectiveCamera,
  type RingGeometry,
} from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/math.ts';
import type { Catalog } from '../galaxy/catalog.ts';
import { GAME_AU, SCALE } from '../galaxy/scale.ts';
import type { Body, StarSystem } from '../galaxy/types.ts';
import type { TerrainTextures } from '../planet/material.ts';
import { starColor } from '../galaxy/startypes.ts';
import { Planet, type PlanetAssets } from '../planet/planet.ts';
import type { WorkerPool } from '../planet/pool.ts';
import { makeRings, makeSun } from '../render/bodies.ts';
import type { AirView, FrameInfo, Pipeline } from '../render/pipeline.ts';
import { loadMap } from '../render/resources.ts';
import { Sky } from '../render/sky.ts';

/** Sunlight irradiance used for a world in the habitable zone. */
const SOL_TINT = new Vector3(...starColor(5772));
const SUN_LEVEL = 20;

interface LoadedPlanet {
  planet: Planet;
  idle: number;
  rings: Mesh<RingGeometry, ShaderMaterial> | null;
  ringHolder: Group | null;
}

/** The star system around the player, drawn relative to the camera. */
export class World {
  system: StarSystem | null = null;
  readonly sky: Sky;
  readonly sun = new DirectionalLight(0xffffff, 1);
  readonly fill = new HemisphereLight(0xffffff, 0x000000, 1);
  readonly loaded = new Map<string, LoadedPlanet>();
  private readonly loading = new Set<string>();
  private readonly assets: PlanetAssets;
  private suns: ReturnType<typeof makeSun>[] = [];
  private dots: Points<BufferGeometry, ShaderMaterial>;
  private epoch = 0;
  time = 0;
  /** 1 while the camera is in a hangar, where the sky does not reach. */
  indoors = 0;
  /** Daylight reaching the ship: 1 in the open, less down in a canyon, none in a cave. */
  readonly open = { sun: 1, sky: 1, glow: 0 };
  /** Fades the sky out, for jumps. */
  dim = 1;
  /** Nearest body and the camera's height above its ground. */
  nearest: { body: Body; altitude: number; planet: Planet | null } | null = null;
  /** Sunlight reaching the camera, and the sky light around it. */
  readonly light = {
    dir: new Vector3(1, 0, 0),
    color: new Vector3(1, 1, 1),
    raw: new Vector3(1, 1, 1),
    sky: new Vector3(),
    daylight: 0,
    /** Air density at the camera relative to Earth at sea level. */
    air: 0,
  };
  private readonly frame: FrameInfo = {
    airs: [],
    sunDir: new Vector3(),
    sunColor: new Vector3(1, 1, 1),
    sunStrength: 1,
    blackHole: null,
    time: 0,
    dt: 0,
  };

  constructor(
    readonly pipeline: Pipeline,
    private readonly catalog: Catalog,
    pool: WorkerPool,
    textures: TerrainTextures,
    readonly noise: Data3DTexture,
  ) {
    this.sky = new Sky(pipeline.renderer, noise);
    this.assets = { renderer: pipeline.renderer, pool, textures, cloudNoise: noise, loadMap };
    const scene = pipeline.scene;
    scene.add(this.sky.dome, this.sky.stars, this.sun, this.sun.target, this.fill);
    this.sun.castShadow = true;
    this.sun.shadow.bias = pipeline.reversed ? 0.0002 : -0.0002;
    this.sun.shadow.normalBias = 0.03;
    this.dots = new Points(
      new BufferGeometry(),
      new ShaderMaterial({
        uniforms: { uScale: { value: 1 } },
        vertexShader: /* glsl */ `
          attribute vec4 aDot;
          varying vec3 vColor;
          uniform float uScale;
          void main() {
            vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
            gl_Position = vec4(p.xy, 0.0, p.w);
            gl_PointSize = aDot.w * uScale;
            vColor = aDot.rgb;
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          void main() {
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            gl_FragColor = vec4(vColor * exp(-dot(p, p) * 5.0), 1.0);
          }`,
        blending: AdditiveBlending,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.dots.frustumCulled = false;
    this.dots.renderOrder = -998;
    scene.add(this.dots);
  }

  /** Swaps in another star system. */
  enter(system: StarSystem): void {
    this.epoch++;
    for (const id of this.loaded.keys()) this.unload(id);
    this.loading.clear();
    for (const s of this.suns) {
      for (const m of [s.surface, s.corona]) {
        m.removeFromParent();
        m.geometry.dispose();
        (m.material as ShaderMaterial).dispose();
      }
    }
    this.system = system;
    this.sky.build(system, this.catalog);
    this.pipeline.scene.environment = this.sky.environment;
    this.pipeline.scene.environmentIntensity = 14;
    this.suns = system.stars.filter((s) => s.spectral !== 'X').map((s) => makeSun(s, this.noise));
    for (const s of this.suns) this.pipeline.scene.add(s.surface, s.corona);
    const n = system.bodies.length;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aDot', new BufferAttribute(new Float32Array(n * 4), 4));
    this.dots.geometry.dispose();
    this.dots.geometry = g;
    this.nearest = null;
  }

  /** Unattenuated sunlight colour and strength at a distance from the star. */
  sunlightAt(position: Vector3, out: Vector3): Vector3 {
    const star = this.system!.stars[0]!;
    const d = position.distanceTo(star.position) / GAME_AU;
    const flux = star.luminosity / Math.max(d * d, 1e-6);
    // Real flux spans ten orders of magnitude. Compress it so every world is playable.
    const level = SUN_LEVEL * clamp(flux ** 0.22, 0.12, 2.6);
    // Eyes and film are balanced for the Sun, so its light is white and other stars differ.
    out.set(...star.color).divide(SOL_TINT);
    return out
      .divideScalar(Math.max(out.x, out.y, out.z))
      .lerp(new Vector3(1, 1, 1), 0.45)
      .multiplyScalar(level);
  }

  /** Works out how much light finds its way to a place between rock walls. */
  shelter(at: Vector3, dt: number): void {
    const { open, nearest } = this;
    let sun = 1;
    let sky = 1;
    let glow = 0;
    if (nearest?.planet?.terrain.cuts.length && nearest.altitude < 3000) {
      const s = nearest.planet.shadeAt(at);
      sun = clamp(s.open * 2 - 1, 0, 1);
      sky = Math.min(1, s.open * 2) * (0.7 + 0.3 * sun);
      glow = s.glow;
    }
    const k = dt ? damp(6, dt) : 0;
    open.sun += (sun - open.sun) * k;
    open.sky += (sky - open.sky) * k;
    open.glow += (glow - open.glow) * k;
  }

  planetOf(body: Body): Planet | null {
    return this.loaded.get(body.id)?.planet ?? null;
  }

  /** Loads a planet now, so its height field can be queried. */
  async require(body: Body): Promise<Planet> {
    const have = this.loaded.get(body.id);
    if (have) return have.planet;
    await this.load(body);
    for (let i = 0; i < 600 && !this.loaded.has(body.id); i++)
      await new Promise((r) => setTimeout(r, 16));
    const entry = this.loaded.get(body.id);
    if (!entry) throw new Error(`could not load ${body.name}`);
    return entry.planet;
  }

  private async load(body: Body): Promise<void> {
    if (this.loading.has(body.id) || this.loaded.has(body.id)) return;
    this.loading.add(body.id);
    const epoch = this.epoch;
    const planet = await Planet.load(body, this.assets);
    this.loading.delete(body.id);
    if (epoch !== this.epoch) {
      planet.dispose();
      return;
    }
    let rings: LoadedPlanet['rings'] = null;
    let ringHolder: Group | null = null;
    if (body.rings) {
      const map = body.rings.map ? await loadMap(body.rings.map, true) : null;
      if (epoch !== this.epoch) {
        planet.dispose();
        return;
      }
      rings = makeRings(body.rings, body.radius, map, this.noise);
      ringHolder = new Group();
      ringHolder.quaternion.copy(body.rotation);
      ringHolder.add(rings);
      this.pipeline.scene.add(ringHolder);
    }
    this.pipeline.scene.add(planet.group);
    this.loaded.set(body.id, { planet, idle: 0, rings, ringHolder });
  }

  private unload(id: string): void {
    const entry = this.loaded.get(id);
    if (!entry) return;
    entry.planet.dispose();
    entry.ringHolder?.removeFromParent();
    entry.rings?.geometry.dispose();
    entry.rings?.material.dispose();
    this.loaded.delete(id);
  }

  /** Positions everything around the camera and works out the light there. */
  update(camera: Vector3, dt: number): FrameInfo {
    const { pipeline } = this;
    const system = this.system!;
    const cam: PerspectiveCamera = pipeline.camera;
    this.time += dt;
    const pixel = pipeline.pixelAngle;
    const star = system.stars[0]!;

    this.suns.forEach((s, i) => {
      const at = system.stars[i]!.position;
      s.surface.position.copy(at).sub(camera);
      s.corona.position.copy(s.surface.position);
      s.corona.quaternion.copy(cam.quaternion);
      s.update(this.time, s.surface.position.length(), this.pipeline.look.exposureMax);
    });

    const toSun = this.light.dir.copy(star.position).sub(camera);
    const sunDistance = toSun.length();
    toSun.divideScalar(sunDistance);
    this.sunlightAt(camera, this.light.raw);

    // Stream planets in and out by how large they look.
    let nearest: Body | null = null;
    let nearestGap = Infinity;
    const pos = this.dots.geometry.getAttribute('position') as BufferAttribute;
    const dot = this.dots.geometry.getAttribute('aDot') as BufferAttribute;
    const v = new Vector3();
    system.bodies.forEach((body, i) => {
      v.copy(body.position).sub(camera);
      const d = v.length();
      const gap = d - body.radius;
      if (gap < nearestGap) {
        nearestGap = gap;
        nearest = body;
      }
      const px = (body.rings?.outer ?? body.radius) / d / pixel;
      const entry = this.loaded.get(body.id);
      if (px > 3 && !entry) void this.load(body);
      if (entry) {
        entry.idle = px < 1.6 ? entry.idle + dt : 0;
        if (entry.idle > 12) this.unload(body.id);
      }
      v.divideScalar(d);
      pos.setXYZ(i, v.x, v.y, v.z);
      // Reflected light as a point, once the disc is too small to draw.
      const diskPx = body.radius / d / pixel;
      const phase = 0.5 + 0.5 * -v.dot(this.scratch.copy(body.position).normalize().negate());
      const bright =
        clamp(diskPx * diskPx * 60, 0.02, 3) *
        (0.15 + 0.85 * phase) *
        (1 - smoothstep(1.2, 3, diskPx));
      const p = body.terrain.palette.mid;
      dot.setXYZW(
        i,
        bright * (0.5 + p[0]),
        bright * (0.5 + p[1]),
        bright * (0.5 + p[2]),
        3 + Math.min(4, bright * 2),
      );
    });
    pos.needsUpdate = true;
    dot.needsUpdate = true;

    const frame = this.frame;
    frame.airs = [];
    frame.time = this.time;
    frame.dt = dt;
    for (const entry of this.loaded.values()) {
      const { planet } = entry;
      const { body } = planet;
      const sunLight = this.sunlightAt(body.position, new Vector3());
      const sunDir = star.position.clone().sub(body.position).normalize();
      planet.update({
        camera,
        cameraRotation: cam.quaternion,
        sunDir,
        sunLight,
        fill: this.ambientFloor,
        pixelAngle: pixel,
        detail: pipeline.settings.terrainDetail,
        time: this.time,
        dt,
      });
      if (entry.rings && entry.ringHolder) {
        entry.ringHolder.position.copy(planet.group.position);
        const u = entry.rings.material.uniforms;
        const inverse = new Quaternion()
          .multiplyQuaternions(body.rotation, entry.rings.quaternion)
          .invert();
        (u.uSun!.value as Vector3).copy(sunDir).applyQuaternion(inverse);
        (u.uSunLight!.value as Vector3).copy(sunLight);
        (u.uCamera!.value as Vector3).copy(camera).sub(body.position).applyQuaternion(inverse);
      }
      const px = body.radius / planet.group.position.length() / pixel;
      if (planet.air && px > 3)
        frame.airs.push({
          air: planet.air,
          clouds: body.clouds,
          cloudUniforms: planet.cloudUniforms,
          center: planet.group.position.clone(),
          bodyRotation: body.rotation,
          sunDir,
          sunLight,
        });
    }
    frame.airs.sort((a, b) => b.center.length() - a.center.length());
    if (frame.airs.length > 2) frame.airs.splice(0, frame.airs.length - 2);

    this.updateLight(camera, nearest, frame.airs);
    if (nearest) {
      const planet = this.planetOf(nearest);
      const ground = planet && nearestGap < 60000 ? planet.heightAt(camera) : 0;
      this.nearest = { body: nearest, altitude: nearestGap - ground, planet };
    } else this.nearest = null;

    frame.sunDir!.copy(this.light.dir);
    frame.sunColor.copy(this.light.color).divideScalar(Math.max(SUN_LEVEL, 1));
    // As bright as at full scale, though the disc is larger.
    const angular = (star.radius / sunDistance) * SCALE.distance;
    frame.sunStrength =
      star.spectral === 'X'
        ? 0
        : clamp(0.45 + angular * 30, 0.4, 1.5) *
          lerp(1, 0.3, smoothstep(0.055, 0.2, star.radius / sunDistance));
    frame.blackHole =
      star.spectral === 'X'
        ? {
            center: star.position.clone().sub(camera),
            radius: star.radius,
            gain: this.sky.dome.material.uniforms.uGain!.value as number,
            sky: this.sky.cube.texture,
            noise: this.noise,
          }
        : null;
    const scale = pipeline.height / 1080;
    this.sky.stars.material.uniforms.uScale!.value = Math.max(0.8, scale);
    this.sky.stars.material.uniforms.uTime!.value = this.time;
    this.sky.stars.material.uniforms.uTwinkle!.value = clamp(this.light.air * 1.5, 0, 1);
    this.dots.material.uniforms.uScale!.value = Math.max(1, scale);
    return frame;
  }

  private readonly scratch = new Vector3();
  private readonly ambientFloor = new Vector3(0.085, 0.105, 0.16);

  private updateLight(camera: Vector3, nearest: Body | null, airs: AirView[]): void {
    const l = this.light;
    l.color.copy(l.raw);
    l.sky.set(0, 0, 0);
    l.air = 0;
    l.daylight = 0;
    const shine = this.scratch.set(0, 0, 0);
    let up: Vector3 | null = null;
    if (nearest) {
      const rel = camera.clone().sub(nearest.position);
      const d = rel.length();
      const h = d - nearest.radius;
      up = rel.divideScalar(d);
      const mu = up.dot(l.dir);
      const air = airs.at(-1)?.air;
      if (air && air.radius === nearest.radius && h < air.params.height) {
        const t = air.sunlight(h, mu, new Vector3());
        l.color.multiply(t);
        air.skyLight(mu, l.sky).multiply(l.raw);
        l.air =
          Math.exp(-Math.max(0, h) / air.params.rayleighScale) *
          Math.min(3, air.params.pressure ** 0.5);
        l.sky.multiplyScalar(Math.exp(-Math.max(0, h) / (air.params.rayleighScale * 2)));
      } else {
        const horizon = -Math.sqrt(Math.max(0, h * (2 * nearest.radius + h))) / d;
        l.color.multiplyScalar(smoothstep(horizon - 0.006, horizon + 0.006, mu));
      }
      // Light bounced off the ground below.
      const solid = clamp((nearest.radius / d) ** 2, 0, 1);
      const lit = clamp(mu * 0.75 + 0.3, 0, 1);
      const p = nearest.terrain.palette.mid;
      shine
        .set(p[0] + 0.12, p[1] + 0.13, p[2] + 0.15)
        .multiply(l.raw)
        .multiplyScalar(solid * lit * 0.55);
      l.daylight = clamp(l.sky.length() / 6, 0, 1);
    }
    const peak = Math.max(l.color.x, l.color.y, l.color.z, 1e-4);
    this.sun.color.setRGB(l.color.x / peak, l.color.y / peak, l.color.z / peak);
    this.sun.intensity = peak * this.open.sun;
    this.sun.target.position.set(0, 0, 0);
    this.sun.position.copy(l.dir).multiplyScalar(300);
    this.fill.position.copy(up ?? this.scratch2.set(0, 1, 0));
    const skyPeak = Math.max(l.sky.x, l.sky.y, l.sky.z, 0.001);
    const base = 0.35;
    this.fill.color = new Color(l.sky.x + base * 0.8, l.sky.y + base * 0.9, l.sky.z + base * 1.15);
    this.fill.groundColor = new Color(
      shine.x + base * 0.7,
      shine.y + base * 0.7,
      shine.z + base * 0.75,
    );
    const { open } = this;
    const indoors = Math.max(this.indoors, 1 - open.sky);
    if (open.sky < 0.5 && nearest) {
      // Down here the crystals are the sky.
      const [r, g, b] = nearest.courses.find((c) => c.glow)?.glow ?? [0.4, 0.4, 0.4];
      const k = (1.6 + open.glow * 13) / 0.1;
      const pale = (r + g + b) * 0.2;
      const dark = 1 - open.sky * 2;
      const deep = new Color((r + pale) * k * 0.7, (g + pale) * k * 0.7, (b + pale) * k * 0.7);
      this.fill.color.lerp(deep, dark);
      this.fill.groundColor.lerp(deep.multiplyScalar(0.6), dark);
    }
    this.fill.intensity = 1 - indoors * 0.9;
    this.pipeline.scene.environmentIntensity = 14 * (1 - indoors * 0.95);
    // Set the camera like a photographer would: sunlit scenes stop down, night opens up.
    const lit = Math.max(peak * 0.9 * (0.25 + 0.75 * open.sun), skyPeak) * (1 - indoors * 0.82);
    const look = this.pipeline.look;
    look.exposureMax = clamp(6.6 / (lit + 1.6), 0.24, 2.6) * look.push;
    look.exposureMin = look.exposureMax * 0.22;
    const gain =
      clamp(0.62 / look.exposureMax, 0.2, 3.4) *
      (this.system!.stars[0]!.spectral === 'X' ? 0.035 : 1) *
      this.dim;
    this.sky.dome.material.uniforms.uGain!.value = gain;
    this.sky.stars.material.uniforms.uGain!.value = gain;
  }
  private readonly scratch2 = new Vector3();

  /** Shadow box around the thing that matters most to the player. */
  focusShadow(center: Vector3, halfSize: number, mapSize: number): void {
    const s = this.sun.shadow;
    if (s.mapSize.x !== mapSize && mapSize > 0) {
      s.mapSize.set(mapSize, mapSize);
      s.map?.dispose();
      s.map = null;
    }
    this.sun.castShadow = mapSize > 0;
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).addScaledVector(this.light.dir, 260);
    // One texel of slope needs one texel of offset, or flat floors stripe.
    const texel = (halfSize * 2) / Math.max(mapSize, 1);
    s.normalBias = 0.02 + texel * 1.6;
    s.bias = (this.pipeline.reversed ? 1 : -1) * (0.00012 + texel * 0.0025);
    const c = s.camera;
    c.left = c.bottom = -halfSize;
    c.right = c.top = halfSize;
    c.near = 5;
    c.far = 520;
    c.updateProjectionMatrix();
    this.sun.target.updateMatrixWorld();
  }
}
