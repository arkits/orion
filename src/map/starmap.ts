import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Line,
  Mesh,
  PerspectiveCamera,
  Points,
  Quaternion,
  RingGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Texture,
} from 'three';
import { LIGHT_YEAR, clamp, damp, formatDistance, lerp } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import { regionName, starDistance } from '../galaxy/catalog.ts';
import { ARMS, SUN, armStrength, starDensity } from '../galaxy/density.ts';
import { GAME_AU } from '../galaxy/scale.ts';
import { SOL_BODIES, julianDate, keplerPosition } from '../galaxy/sol.ts';
import { starColor } from '../galaxy/startypes.ts';
import { buildSystem } from '../galaxy/system.ts';
import type { Body, StarRef, StarSystem } from '../galaxy/types.ts';
import type { Game } from '../game/game.ts';
import { navPoints, type NavPoint } from '../game/nav.ts';
import { loadMap } from '../render/resources.ts';
import { C, display, small } from '../ui/theme.ts';

export type MapMode = 'galaxy' | 'system';

const POINTS_VERT = /* glsl */ `
attribute vec3 tint;
attribute float size;
uniform float uWorld, uPixels, uMin, uMax, uGain;
varying vec3 vTint;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float px = size * uWorld * uPixels / max(1e-6, -mv.z);
  float shown = clamp(px, uMin, uMax);
  gl_PointSize = shown;
  // A sprite held above its true size gives up brightness, so far haze does not pile up.
  vTint = tint * uGain * min(1.0, pow(px / shown, 1.2) + 0.0);
  #include <logdepthbuf_vertex>
}`;
const POINTS_FRAG = /* glsl */ `
varying vec3 vTint;
uniform float uSoft;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = dot(d, d);
  if (r > 1.0) discard;
  float f = mix(smoothstep(1.0, 0.1, r) + 2.0 * smoothstep(0.25, 0.0, r), exp(-r * 4.0) * (1.0 - r), uSoft);
  gl_FragColor = vec4(vTint * f, 1.0);
}`;

const GLOBE_VERT = /* glsl */ `
varying vec3 vN, vLocal;
varying vec2 vUv2;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vN = normalize(mat3(modelMatrix) * normal);
  vLocal = position;
  vUv2 = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;
const GLOBE_FRAG = /* glsl */ `
varying vec3 vN, vLocal;
varying vec2 vUv2;
uniform vec3 uSun, uLow, uMid, uHigh, uAir;
uniform sampler2D tMap;
uniform float uMapped, uBanded, uGlow, uSeed;
#include <common>
#include <logdepthbuf_pars_fragment>
float h3(vec3 p) { p = fract(p * 0.3183 + uSeed); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vN);
  if (uGlow > 0.5) {
    float rim = pow(max(0.0, dot(n, normalize(cameraPosition - vec3(0.0)))), 0.35);
    gl_FragColor = vec4(uMid * 3.0 * mix(0.6, 1.0, rim), 1.0);
    return;
  }
  vec3 col;
  if (uMapped > 0.5) col = texture2D(tMap, vUv2).rgb;
  else {
    vec3 p = normalize(vLocal);
    p = mix(p * 3.0, vec3(n3(p * 4.0) * 0.6, p.y * 14.0, 0.0), uBanded);
    float f = 0.0, a = 0.55;
    for (int i = 0; i < 5; i++) { f += a * n3(p); p = p * 2.07 + 3.1; a *= 0.5; }
    col = f < 0.5 ? mix(uLow, uMid, smoothstep(0.25, 0.5, f)) : mix(uMid, uHigh, smoothstep(0.5, 0.8, f));
  }
  float l = dot(n, uSun);
  float lit = smoothstep(-0.05, 0.9, l) * 1.15 + 0.012;
  gl_FragColor = vec4(col * lit + uAir * pow(max(0.0, l + 0.12), 1.5) * 0.12, 1.0);
}`;

const LINE_VERT = /* glsl */ `
attribute float along;
varying float vAlong;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vAlong = along;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;
const LINE_FRAG = /* glsl */ `
varying float vAlong;
uniform vec3 uColor;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(uColor * (0.05 + 0.5 * pow(vAlong, 3.0)), 1.0);
}`;

/** Well-known places to start exploring from. */
export const LANDMARKS = [
  'Sol',
  'Rigil Kentaurus',
  "Barnard's Star",
  'Sirius',
  'Epsilon Eridani',
  'Tau Ceti',
  'Vega',
  'Fomalhaut',
  'Aldebaran',
  'Betelgeuse',
  'Rigel',
  'Alnitak',
  'Alnilam',
  'Mintaka',
  'Sagittarius A*',
];

/** Azimuth from the Sun, in radians, where each arm's name is written. */
const ARM_LABELS: Record<string, number> = {
  Perseus: 0.75,
  'Sagittarius-Carina': -0.9,
  'Scutum-Centaurus': -2.2,
  'Norma-Outer': 1.6,
  'Orion Spur': 0.2,
};

interface Marker {
  x: number;
  y: number;
  r: number;
  star?: StarRef;
  nav?: NavPoint;
}

interface Globe {
  body: Body | null;
  at: Vector3;
  radius: number;
  mesh: Mesh<SphereGeometry, ShaderMaterial>;
  ring: Mesh<RingGeometry, ShaderMaterial> | null;
  orbit: Line<BufferGeometry, ShaderMaterial> | null;
}

/**
 * Drawn size of a globe `d` away. Real proportions leave worlds smaller than a pixel in
 * any view with an orbit in it, so each keeps a least apparent size, larger for giants.
 */
function shownRadius(real: number, radius: number, d: number, body: Body | null): number {
  const least = !body ? 0.017 : body.parent ? 0.0045 : 0.0085;
  const typical = !body ? 7e8 : body.parent ? 2.5e5 : 6e5;
  return Math.max(real, least * d * clamp((radius / typical) ** 0.3, 0.7, 2));
}

/** The 3D star map: the whole galaxy at one end, moons and settlements at the other. */
export class StarMap {
  mode: MapMode = 'system';
  star: StarRef | null = null;
  nav: NavPoint | null = null;
  system: StarSystem;
  navs: NavPoint[];
  private onChange: () => void = () => {};

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(48, 1, 0.002, 1e10);
  private readonly galaxy = new Group();
  private readonly orrery = new Group();
  private readonly cloud: Points<BufferGeometry, ShaderMaterial>;
  private readonly known: Points<BufferGeometry, ShaderMaterial>;
  private readonly backdrop: Points<BufferGeometry, ShaderMaterial>;
  private local: Points<BufferGeometry, ShaderMaterial>;
  private localStars: StarRef[] = [];
  private localKey = '';
  private named: StarRef[] = [];
  private globes: Globe[] = [];
  private readonly c: CanvasRenderingContext2D;
  private markers: Marker[] = [];
  private hovered: Marker | null = null;
  private mouse = { x: -1, y: -1 };

  /** Eased view: focus in the mode's own units, distance, and angles. */
  private view = { focus: new Vector3(), zoom: 1, yaw: 0.6, pitch: 0.62 };
  private goal = { focus: new Vector3(), zoom: 1, yaw: 0.6, pitch: 0.62 };
  private saved: Partial<Record<MapMode, { focus: Vector3; zoom: number }>> = {};
  private fade = 1;

  constructor(
    readonly game: Game,
    private readonly hud: HTMLCanvasElement,
  ) {
    this.c = hud.getContext('2d')!;
    this.system = game.system;
    this.navs = navPoints(this.system);
    this.cloud = new Points(this.galaxyCloud(), this.pointMaterial(1));
    this.known = new Points(this.catalogPoints(), this.pointMaterial(0));
    this.backdrop = new Points(this.known.geometry, this.pointMaterial(0));
    this.local = new Points(new BufferGeometry(), this.pointMaterial(0));
    for (const p of [this.cloud, this.known, this.backdrop, this.local]) p.frustumCulled = false;
    this.galaxy.add(this.cloud, this.known, this.local);
    this.scene.add(this.galaxy, this.orrery, this.backdrop);
    this.backdrop.renderOrder = -1;
    const cat = game.catalog;
    this.named = Object.keys(cat.names).map((i) => cat.real(Number(i)));
    for (const id of ['sol', 'sgra']) this.named.push(cat.byId(id)!);
    this.buildOrrery();

    const home = this.navs.find((n) => n.key === this.hostKey());
    this.goal.focus.copy(home?.at ?? new Vector3());
    this.goal.zoom = home ? this.familySize(home) : GAME_AU * 4;
    if (game.destination) {
      this.mode = 'galaxy';
      this.star = game.destination;
      this.goal.focus.set(...game.destination.pos);
      this.goal.zoom = clamp(starDistance(game.destination.pos, game.system.star.pos) * 2, 30, 9e4);
    } else if (game.nav) this.nav = this.navs.find((n) => n.key === game.nav!.key) ?? null;
    this.view.focus.copy(this.goal.focus);
    this.view.zoom = this.goal.zoom * 3;
    this.view.pitch = 0.9;
  }

  /** A view wide enough for everything that circles a planet. */
  private familySize(home: NavPoint): number {
    let far = home.radius * 5;
    for (const b of this.system.bodies)
      if (b.parent && b.parent.id === home.key)
        far = Math.max(far, b.position.distanceTo(home.at) + b.radius);
    return far * 2.6;
  }

  /** The body the ship is at, or the inner system when it is nowhere in particular. */
  private hostKey(): string {
    let best = '';
    let near = Infinity;
    for (const b of this.system.bodies) {
      const d = b.position.distanceTo(this.game.craft.pos) - b.radius;
      if (d < near && d < b.radius * 60) {
        near = d;
        best = b.parent ? b.parent.id : b.id;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ build

  private pointMaterial(soft: number): ShaderMaterial {
    return new ShaderMaterial({
      vertexShader: POINTS_VERT,
      fragmentShader: POINTS_FRAG,
      uniforms: {
        uWorld: { value: 1 },
        uPixels: { value: 1 },
        uMin: { value: 1 },
        uMax: { value: 40 },
        uGain: { value: 1 },
        uSoft: { value: soft },
      },
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
  }

  private static points(pos: Float32Array, tint: Float32Array, size: Float32Array) {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('tint', new BufferAttribute(tint, 3));
    g.setAttribute('size', new BufferAttribute(size, 1));
    return g;
  }

  /** Particles drawn from the same density the generator fills space with. */
  private galaxyCloud(): BufferGeometry {
    const n = 68000;
    const pos = new Float32Array(n * 3);
    const tint = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const rng = new Rng(0x6a1a);
    const col = new Color();
    for (let i = 0; i < n; i++) {
      let x = 0;
      let z = 0;
      let arm = { value: 0, name: '' };
      let r = 0;
      for (let tries = 0; tries < 60; tries++) {
        r = -Math.log(1 - rng.next() * 0.985) * 10500;
        const a = rng.next() * Math.PI * 2;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        arm = armStrength(x, z);
        const bar = clamp(starDensity(x, 0, z) / 0.16, 0, 1);
        const p = Math.max(
          bar,
          (0.045 + arm.value ** 1.8 * 1.25) * clamp((50000 - r) / 9000, 0, 1),
        );
        if (r < 52000 && rng.next() < p) break;
      }
      const bulge = Math.exp(-r / 5200);
      const gauss = (rng.next() + rng.next() + rng.next() - 1.5) / 0.87;
      pos.set([x, gauss * (320 + 1500 * bulge + r * 0.006), z], i * 3);
      const roll = rng.next();
      const young = arm.name === 'Galactic Bar' ? 0 : arm.value;
      if (young > 0.55 && roll < 0.045) {
        // Star-forming regions, pink with hydrogen.
        col.setRGB(1.5, 0.28, 0.55);
        size[i] = lerp(220, 520, rng.next());
      } else if (roll < 0.1 + young * 0.18) {
        col.setRGB(0.7, 0.95, 1.5);
        size[i] = lerp(120, 360, rng.next());
      } else {
        const warm = clamp(bulge * 1.7 + 0.12 - young * 0.25, 0, 1);
        col.setRGB(lerp(0.42, 1.25, warm), lerp(0.56, 0.82, warm), lerp(0.95, 0.42, warm));
        col.multiplyScalar(0.26);
        size[i] = lerp(600, 1900, rng.next() ** 2);
      }
      tint.set([col.r, col.g, col.b], i * 3);
    }
    return StarMap.points(pos, tint, size);
  }

  private catalogPoints(): BufferGeometry {
    const cat = this.game.catalog;
    const pos = new Float32Array(cat.count * 3);
    const tint = new Float32Array(cat.count * 3);
    const size = new Float32Array(cat.count);
    for (let i = 0; i < cat.count; i++) {
      pos.set([cat.x[i]!, cat.y[i]!, cat.z[i]!], i * 3);
      this.starLook(cat.mag[i]! / 100, cat.teff[i]! * 100, tint, size, i);
    }
    return StarMap.points(pos, tint, size);
  }

  private starLook(
    mag: number,
    teff: number,
    tint: Float32Array,
    size: Float32Array,
    i: number,
  ): void {
    const [r, g, b] = starColor(teff);
    const k = clamp(1.25 - mag * 0.085, 0.16, 2.2);
    tint.set([r * k, g * k, b * k], i * 3);
    size[i] = clamp(1.5 - mag * 0.09, 0.35, 2.4);
  }

  private globeMaterial(b: Body | null, color: number[]): ShaderMaterial {
    const p = b?.terrain.palette;
    const air = b?.atmosphere ? [0.4, 0.62, 1] : [0, 0, 0];
    const v = (c: readonly number[]) => ({ value: new Vector3(c[0], c[1], c[2]) });
    const m = new ShaderMaterial({
      vertexShader: GLOBE_VERT,
      fragmentShader: GLOBE_FRAG,
      uniforms: {
        uSun: { value: new Vector3(0, 0, 1) },
        uLow: v(p?.low ?? color),
        uMid: v(p?.mid ?? color),
        uHigh: v(p?.high ?? color),
        uAir: v(air),
        tMap: { value: null as Texture | null },
        uMapped: { value: 0 },
        uBanded: { value: b && (b.kind === 'gas' || b.kind === 'icegiant') ? 1 : 0 },
        uGlow: { value: b ? 0 : 1 },
        uSeed: { value: ((b?.terrain.seed ?? 1) % 97) / 97 },
      },
    });
    if (b?.colorMap)
      void loadMap(b.colorMap, true).then((t) => {
        m.uniforms.tMap!.value = t;
        m.uniforms.uMapped!.value = 1;
      });
    return m;
  }

  private buildOrrery(): void {
    for (const g of this.globes) {
      g.mesh.material.dispose();
      g.orbit?.geometry.dispose();
      g.ring?.geometry.dispose();
    }
    this.orrery.clear();
    this.globes = [];
    const sphere = new SphereGeometry(1, 64, 40);
    for (const s of this.system.stars) {
      const mesh = new Mesh(sphere, this.globeMaterial(null, s.color));
      this.orrery.add(mesh);
      this.globes.push({
        body: null,
        at: s.position,
        radius: s.radius,
        mesh,
        ring: null,
        orbit: null,
      });
    }
    for (const b of this.system.bodies) {
      const mesh = new Mesh(sphere, this.globeMaterial(b, [0.5, 0.5, 0.5]));
      mesh.quaternion.copy(b.rotation);
      this.orrery.add(mesh);
      const orbit = this.orbitLine(b);
      this.orrery.add(orbit);
      let ring: Globe['ring'] = null;
      if (b.rings) {
        ring = new Mesh(
          new RingGeometry(b.rings.inner / b.radius, b.rings.outer / b.radius, 128),
          new ShaderMaterial({
            vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `varying vec2 vP; uniform vec3 uColor; void main(){ float r = length(vP); float f = 0.35 + 0.3 * sin(r * 31.0) + 0.25 * sin(r * 83.0 + 1.3); gl_FragColor = vec4(uColor * max(0.0, f) * 0.5, 1.0); }`,
            uniforms: { uColor: { value: new Vector3(...b.rings.color) } },
            blending: AdditiveBlending,
            depthWrite: false,
            transparent: true,
            side: 2,
          }),
        );
        ring.quaternion
          .copy(b.rotation)
          .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2));
        this.orrery.add(ring);
      }
      this.globes.push({ body: b, at: b.position, radius: b.radius, mesh, ring, orbit });
    }
  }

  /** Real ellipses for the Sun's planets, circles through the body for the rest. */
  private orbitLine(b: Body): Line<BufferGeometry, ShaderMaterial> {
    const n = 360;
    const pos = new Float32Array((n + 1) * 3);
    const along = new Float32Array(n + 1);
    const def =
      this.system.star.id === 'sol' ? SOL_BODIES.find((s) => `sol/${s.id}` === b.id) : null;
    const base = b.parent?.position ?? new Vector3();
    const rel = b.position.clone().sub(base);
    const r = rel.length();
    const u = rel.clone().normalize();
    // Most moons ride their planet's equator.
    const pole = new Vector3(0, 1, 0);
    if (b.parent && b.id !== 'sol/moon') pole.applyQuaternion(b.parent.rotation);
    const w = pole.cross(u).normalize();
    const now = julianDate(Date.now());
    const days = def?.elements ? 365.25 * def.elements[0] ** 1.5 : 0;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (def?.elements && def.rates) {
        const [x, y, z] = keplerPosition(def.elements, def.rates, now - (1 - t) * days);
        pos.set(
          [(x * GAME_AU) / r - u.x, (z * GAME_AU) / r - u.y, (-y * GAME_AU) / r - u.z],
          i * 3,
        );
      } else {
        const a = (t - 1) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        pos.set([u.x * c + w.x * s - u.x, u.y * c + w.y * s - u.y, u.z * c + w.z * s - u.z], i * 3);
      }
      along[i] = t;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('along', new BufferAttribute(along, 1));
    const line = new Line(
      g,
      new ShaderMaterial({
        vertexShader: LINE_VERT,
        fragmentShader: LINE_FRAG,
        uniforms: {
          uColor: {
            value: b.parent ? new Vector3(0.35, 0.75, 0.75) : new Vector3(0.95, 0.9, 0.78),
          },
        },
        blending: AdditiveBlending,
        depthWrite: false,
        transparent: true,
      }),
    );
    line.frustumCulled = false;
    // Vertices are in orbit radii measured from the body, so they stay exact up close.
    line.userData.scale = r;
    return line;
  }

  // ---------------------------------------------------------------- control

  /** Calls back when the selection or mode changes. Returns a way to stop. */
  listen(fn: () => void): () => void {
    this.onChange = fn;
    return () => {
      this.onChange = () => {};
    };
  }

  setMode(mode: MapMode, system?: StarSystem): void {
    if (mode === this.mode && !system) return;
    if (mode !== this.mode)
      this.saved[this.mode] = { focus: this.goal.focus.clone(), zoom: this.goal.zoom };
    this.mode = mode;
    this.fade = 1;
    this.hovered = null;
    if (mode === 'system') {
      const next = system ?? this.game.system;
      const same = next.star.id === this.system.star.id;
      if (!same) {
        this.system = next;
        this.navs = navPoints(next);
        this.nav = null;
        this.buildOrrery();
      }
      const back = same ? this.saved.system : undefined;
      const far = Math.max(...next.bodies.filter((b) => !b.parent).map((b) => b.orbit), GAME_AU);
      this.goal.focus.copy(back?.focus ?? new Vector3());
      this.goal.zoom = back?.zoom ?? Math.min(far * 1.6, GAME_AU * 14);
      this.view.zoom = this.goal.zoom * 6;
    } else {
      const s = this.star ?? this.system.star;
      this.goal.focus.set(...s.pos);
      this.goal.zoom = this.saved.galaxy?.zoom ?? 70;
      this.view.zoom = this.goal.zoom * 0.25;
    }
    this.view.focus.copy(this.goal.focus);
    this.onChange();
  }

  selectStar(star: StarRef | null, fly = false): void {
    this.star = star;
    if (star && fly) {
      if (this.mode !== 'galaxy') this.setMode('galaxy');
      this.goal.focus.set(...star.pos);
      this.goal.zoom = Math.min(this.goal.zoom, 90);
    }
    this.onChange();
  }

  selectNav(nav: NavPoint | null, fly = false): void {
    this.nav = nav;
    if (nav && fly) {
      this.goal.focus.copy(nav.at);
      const family = nav.body && nav.kind === 'body' ? nav.radius * 7 : 0;
      this.goal.zoom =
        family ||
        (nav.kind === 'star'
          ? Math.min(GAME_AU * 6, nav.radius * 700)
          : (nav.body?.radius ?? nav.radius * 100) * 4);
    }
    this.onChange();
  }

  /** Builds a preview of any star so it can be looked into before going. */
  look(star: StarRef): StarSystem {
    if (star.id === this.game.system.star.id) return this.game.system;
    if (star.id === this.system.star.id) return this.system;
    return buildSystem(star, this.game.catalog.planetsOf(star));
  }

  drag(dx: number, dy: number, pan: boolean): void {
    if (!pan) {
      this.goal.yaw -= dx * 0.005;
      this.goal.pitch = clamp(this.goal.pitch + dy * 0.005, -1.45, 1.5);
      return;
    }
    const k = (this.goal.zoom * 0.9) / window.innerHeight;
    const cy = Math.cos(this.view.yaw);
    const sy = Math.sin(this.view.yaw);
    this.goal.focus.x -= (dx * cy + dy * sy) * k;
    this.goal.focus.z -= (-dx * sy + dy * cy) * k;
    if (this.mode === 'galaxy') {
      const r = Math.hypot(this.goal.focus.x, this.goal.focus.z);
      if (r > 60000) this.goal.focus.multiplyScalar(60000 / r);
    }
  }

  wheel(dy: number): void {
    const [lo, hi] =
      this.mode === 'galaxy'
        ? [6, 150000]
        : [this.nav ? this.nav.radius * 2.4 : 2e5, GAME_AU * 220];
    this.goal.zoom = clamp(this.goal.zoom * Math.exp(clamp(dy, -240, 240) * 0.0022), lo, hi);
    // Far out, the whole disc slides into the middle.
    if (this.mode === 'galaxy' && dy > 0 && this.goal.zoom > 30000)
      this.goal.focus.multiplyScalar(0.8);
  }

  move(x: number, y: number): void {
    this.mouse = { x, y };
  }

  click(double: boolean): void {
    const m = this.hovered;
    if (!m) return;
    if (m.star) {
      this.selectStar(m.star, double);
      if (double) this.goal.zoom = Math.min(this.goal.zoom, 40);
    }
    if (m.nav) this.selectNav(m.nav, double);
    this.game.audio.play('click', 0.6);
  }

  // ------------------------------------------------------------------ frame

  frame(dt: number): void {
    const { view, goal, camera } = this;
    const p = this.game.pipeline;
    const k = damp(7, dt);
    const slide = goal.focus.distanceTo(view.focus);
    view.focus.lerp(goal.focus, k);
    if (slide < view.zoom * 1e-7) view.focus.copy(goal.focus);
    view.zoom *= (goal.zoom / view.zoom) ** damp(5, dt);
    view.yaw += (goal.yaw - view.yaw) * damp(12, dt);
    view.pitch += (goal.pitch - view.pitch) * damp(12, dt);
    this.fade = Math.max(0, this.fade - dt * 3);

    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    const cp = Math.cos(view.pitch);
    camera.position.set(Math.sin(view.yaw) * cp, Math.sin(view.pitch), Math.cos(view.yaw) * cp);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const px = p.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const g of [this.cloud, this.known, this.local, this.backdrop])
      g.material.uniforms.uPixels!.value = px;

    this.galaxy.visible = this.mode === 'galaxy';
    this.orrery.visible = this.backdrop.visible = this.mode === 'system';
    if (this.mode === 'galaxy') this.placeGalaxy(p.height);
    else this.placeSystem(p.height);

    const look = p.look;
    look.exposureMin = look.exposureMax = 1;
    look.warp = look.heat = look.hurt = 0;
    look.fade = this.fade;
    p.render(
      {
        airs: [],
        sunDir: null,
        sunColor: new Vector3(1, 1, 1),
        sunStrength: 0,
        blackHole: null,
        time: this.game.time,
        dt,
      },
      this.scene,
      camera,
    );
    this.annotate();
  }

  private placeGalaxy(height: number): void {
    const { focus, zoom } = this.view;
    const s = 1 / zoom;
    const res = height / 1000;
    const wide = clamp((Math.log10(zoom) - 2.6) / 1.2, 0, 1);
    this.cloud.scale.setScalar(s);
    this.cloud.position.copy(focus).multiplyScalar(-s);
    const cu = this.cloud.material.uniforms;
    cu.uWorld!.value = s;
    cu.uMin!.value = 1.6 * res;
    cu.uMax!.value = 64 * res;
    cu.uGain!.value = 0.16 * wide * lerp(0.55, 1, clamp((Math.log10(zoom) - 3.7) / 1, 0, 1));
    this.cloud.visible = wide > 0;

    this.known.scale.setScalar(s);
    this.known.position.set(SUN[0] - focus.x, SUN[1] - focus.y, SUN[2] - focus.z).multiplyScalar(s);
    const ku = this.known.material.uniforms;
    const close = clamp((Math.log10(zoom) - 2.1) / 0.5, 0, 1);
    ku.uWorld!.value = 0;
    ku.uMin!.value = 1.7 * res;
    ku.uMax!.value = 6 * res;
    ku.uWorld!.value = 0.0032;
    ku.uGain!.value = lerp(0.25, 0.42, close) * clamp((5.1 - Math.log10(zoom)) / 1.4, 0, 1);

    // Every star within reach of the view centre, charted or not.
    const radius = clamp(zoom * 0.85, 12, 62);
    const step = radius * 0.2;
    const key =
      zoom < 420
        ? [focus.x, focus.y, focus.z].map((v) => Math.round(v / step)).join() +
          Math.round(Math.log2(radius) * 3)
        : '';
    if (key !== this.localKey) {
      this.localKey = key;
      this.localStars = key ? this.game.catalog.near([focus.x, focus.y, focus.z], radius) : [];
      const n = this.localStars.length;
      const pos = new Float32Array(n * 3);
      const tint = new Float32Array(n * 3);
      const size = new Float32Array(n);
      this.localStars.forEach((st, i) => {
        pos.set([st.pos[0] - focus.x, st.pos[1] - focus.y, st.pos[2] - focus.z], i * 3);
        this.starLook(st.mag, st.teff, tint, size, i);
      });
      this.local.geometry.dispose();
      this.local.geometry = StarMap.points(pos, tint, size);
      this.local.userData.at = focus.clone();
    }
    this.local.visible = this.localStars.length > 0;
    if (this.local.visible) {
      this.local.scale.setScalar(s);
      this.local.position
        .copy(this.local.userData.at as Vector3)
        .sub(focus)
        .multiplyScalar(s);
      const lu = this.local.material.uniforms;
      lu.uWorld!.value = 0.0085;
      lu.uMin!.value = 2 * res;
      lu.uMax!.value = 26 * res;
      lu.uGain!.value = 1.1 * clamp((2.75 - Math.log10(zoom)) / 0.4, 0, 1);
    }
  }

  private placeSystem(height: number): void {
    const { focus, zoom } = this.view;
    const s = 1 / zoom;
    const res = height / 1000;
    this.backdrop.scale.setScalar(1e6);
    this.backdrop.quaternion.copy(this.system.skyRotation);
    const home = this.system.star.pos;
    this.backdrop.position
      .set(SUN[0] - home[0], SUN[1] - home[1], SUN[2] - home[2])
      .applyQuaternion(this.system.skyRotation)
      .multiplyScalar(1e6);
    const bu = this.backdrop.material.uniforms;
    bu.uWorld!.value = 0;
    bu.uMin!.value = 1.5 * res;
    bu.uMax!.value = 1.5 * res;
    bu.uGain!.value = 1;
    bu.uWorld!.value = 1e5;

    const sun = this.system.stars[0]!.position;
    const eye = this.camera.position;
    for (const g of this.globes) {
      g.mesh.position.copy(g.at).sub(focus).multiplyScalar(s);
      const d = g.mesh.position.distanceTo(eye);
      const size = shownRadius(g.radius * s, g.radius, d, g.body);
      g.mesh.scale.setScalar(size);
      const u = g.mesh.material.uniforms;
      if (g.body) (u.uSun!.value as Vector3).copy(sun).sub(g.at).normalize();
      const parent = g.body?.parent;
      // A moon shows once it is clear of its planet.
      g.mesh.visible = !parent || (g.at.distanceTo(parent.position) * s) / d > 0.024;
      if (g.ring) {
        g.ring.position.copy(g.mesh.position);
        g.ring.scale.copy(g.mesh.scale);
      }
      if (g.orbit) {
        const size = (g.orbit.userData.scale as number) * s;
        g.orbit.position.copy(g.mesh.position);
        g.orbit.scale.setScalar(size);
        // Moon orbits only make sense close in; planet orbits fade when they fill the view.
        g.orbit.visible = size > 0.012 && size < (g.body!.parent ? 60 : 4000);
      }
    }
  }

  // -------------------------------------------------------------- annotation

  /** Mode-space position to screen pixels; null when behind the eye. */
  private project(at: Vector3 | readonly number[]): { x: number; y: number; d: number } | null {
    const v = at instanceof Vector3 ? at.clone() : new Vector3(at[0], at[1], at[2]);
    v.sub(this.view.focus).multiplyScalar(1 / this.view.zoom);
    const d = v.distanceTo(this.camera.position);
    v.applyMatrix4(this.camera.matrixWorldInverse);
    if (v.z > -1e-5) return null;
    const f = window.innerHeight / 2 / Math.tan((this.camera.fov * Math.PI) / 360);
    return {
      x: window.innerWidth / 2 + (v.x / -v.z) * f,
      y: window.innerHeight / 2 - (v.y / -v.z) * f,
      d,
    };
  }

  private path(points: (Vector3 | readonly number[])[], color: string, width = 1): void {
    const c = this.c;
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    let pen = false;
    for (const at of points) {
      const s = this.project(at);
      if (!s || Math.abs(s.x) > 2e4 || Math.abs(s.y) > 2e4) {
        pen = false;
        continue;
      }
      if (pen) c.lineTo(s.x, s.y);
      else c.moveTo(s.x, s.y);
      pen = true;
    }
    c.stroke();
  }

  private circle(center: readonly number[], r: number, color: string, width = 1): void {
    const pts: number[][] = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      pts.push([center[0]! + Math.cos(a) * r, center[1]!, center[2]! + Math.sin(a) * r]);
    }
    this.path(pts, color, width);
  }

  private annotate(): void {
    const c = this.c;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (this.hud.width !== Math.round(w * dpr) || this.hud.height !== Math.round(h * dpr)) {
      this.hud.width = Math.round(w * dpr);
      this.hud.height = Math.round(h * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.globalAlpha = 1 - this.fade;
    this.markers = [];
    if (this.mode === 'galaxy') this.annotateGalaxy();
    else this.annotateSystem();

    let best: Marker | null = null;
    let near = 18;
    for (const m of this.markers) {
      const d = Math.hypot(m.x - this.mouse.x, m.y - this.mouse.y) - m.r;
      if (d < near) {
        near = d;
        best = m;
      }
    }
    this.hovered = best;
    if (best) {
      c.strokeStyle = C.bone;
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(best.x, best.y, Math.max(9, best.r + 5), 0, Math.PI * 2);
      c.stroke();
      const name = best.star?.name ?? best.nav!.name;
      const note = best.star
        ? best.star.id === this.game.system.star.id
          ? 'You are here'
          : `${starDistance(best.star.pos, this.game.system.star.pos).toFixed(1)} ly`
        : this.reach(best.nav!);
      this.label(best.x + Math.max(16, best.r + 12), best.y, name, note, C.bone, true);
    }
    c.globalAlpha = 1;
  }

  private reach(nav: NavPoint): string {
    const d = this.distance(nav);
    return d === null ? '' : formatDistance(d);
  }

  private boxes: [number, number, number, number][] = [];

  /** Text beside a point. Returns false when it would sit on another label. */
  private label(
    x: number,
    y: number,
    text: string,
    note: string,
    color: string,
    force = false,
    size = 14,
  ): boolean {
    const c = this.c;
    display(c, size);
    const wide = c.measureText(text).width;
    const box: [number, number, number, number] = [x - 3, y - size * 0.8, wide + 6, size * 1.5];
    if (!force)
      for (const b of this.boxes)
        if (
          box[0] < b[0] + b[2] &&
          b[0] < box[0] + box[2] &&
          box[1] < b[1] + b[3] &&
          b[1] < box[1] + box[3]
        )
          return false;
    this.boxes.push(box);
    if (force) {
      small(c, 11);
      const total = Math.max(wide, note ? c.measureText(note).width : 0);
      c.fillStyle = 'rgba(11,10,13,0.82)';
      c.fillRect(x - 6, y - size * 0.95, total + 12, note ? size * 2.5 : size * 1.7);
      display(c, size);
    }
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(text, x, y);
    if (note) {
      small(c, 11);
      c.fillStyle = C.dim;
      c.fillText(note, x, y + size * 1.05);
    }
    c.textBaseline = 'alphabetic';
    return true;
  }

  private annotateGalaxy(): void {
    const c = this.c;
    const { focus, zoom } = this.view;
    const here = this.game.system.star;
    this.boxes = [];

    // Range rings around the focus, in round numbers.
    const unit = 10 ** Math.floor(Math.log10(zoom * 0.6));
    for (const k of [1, 2, 5]) {
      const r = unit * k;
      if (r > zoom * 1.1) continue;
      this.circle([focus.x, focus.y, focus.z], r, 'rgba(233,228,212,0.13)');
      const at = this.project([
        focus.x + r * Math.sin(this.view.yaw - 0.8),
        focus.y,
        focus.z + r * Math.cos(this.view.yaw - 0.8),
      ]);
      if (at) {
        small(c, 10.5);
        c.textAlign = 'center';
        c.fillStyle = 'rgba(233,228,212,0.42)';
        c.fillText(`${r.toLocaleString('en-US')} ly`, at.x, at.y - 4);
      }
    }

    // What this tank can reach.
    const reach = this.game.jumpRange * this.game.ship.fuel;
    if (reach < zoom * 8 && reach > zoom * 0.05)
      this.circle(here.pos, reach, 'rgba(212,255,58,0.5)', 1.5);

    if (zoom > 14000) {
      for (const arm of ARMS) {
        const a = ARM_LABELS[arm.name]!;
        const r = arm.r0 * Math.exp(-Math.tan(arm.pitch) * (a - arm.a0));
        const s = this.project([-Math.cos(a) * r, 0, -Math.sin(a) * r]);
        if (!s) continue;
        display(c, 13, 600, 'expanded');
        c.textAlign = 'center';
        c.fillStyle = 'rgba(233,228,212,0.6)';
        c.fillText(arm.name, s.x, s.y);
      }
    }

    const mark = (s: StarRef, color: string, r: number) => {
      const at = this.project(s.pos);
      if (!at) return null;
      c.fillStyle = color;
      c.beginPath();
      c.arc(at.x, at.y, r, 0, Math.PI * 2);
      c.fill();
      this.markers.push({ x: at.x, y: at.y, r, star: s });
      return at;
    };

    const drop = (s: StarRef, color: string) => {
      if (zoom > 3000) return;
      this.path([s.pos, [s.pos[0], focus.y, s.pos[2]]], color);
    };

    const at = mark(here, C.acid, 4.5);
    drop(here, 'rgba(212,255,58,0.35)');
    if (at) this.label(at.x + 11, at.y, here.name, 'You are here', C.acid, false, 15);

    const target = this.star;
    if (target && target.id !== here.id) {
      c.setLineDash([7, 6]);
      this.path([here.pos, target.pos], C.acid, 1.6);
      c.setLineDash([]);
      drop(target, 'rgba(233,228,212,0.4)');
      const s = this.project(target.pos);
      if (s) {
        c.strokeStyle = C.acid;
        c.lineWidth = 2;
        c.strokeRect(s.x - 8, s.y - 8, 16, 16);
        this.markers.push({ x: s.x, y: s.y, r: 4, star: target });
        this.label(s.x + 16, s.y, target.name, '', C.bone, false, 15);
      }
    }

    // Names, brightest first, until the screen is busy.
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pool = zoom < 420 ? this.localStars : zoom < 6000 ? this.named : [];
    const shown: { s: StarRef; x: number; y: number; d: number }[] = [];
    for (const s of pool) {
      const q = this.project(s.pos);
      if (!q || q.x < 0 || q.x > w || q.y < 0 || q.y > h || q.d > 2.6) continue;
      shown.push({ s, ...q });
      this.markers.push({ x: q.x, y: q.y, r: 2, star: s });
    }
    if (zoom >= 420) {
      for (const id of ['sol', 'sgra']) mark(this.game.catalog.byId(id)!, C.bone, 3);
    }
    const proper = (s: StarRef) => (/^(HIP|ORN|PER|SGC|SCC|NOR|ORI|BAR) ?/.test(s.name) ? 0 : 1);
    shown.sort(
      (a, b) =>
        proper(b.s) * 6 - b.s.mag * 0.5 - b.d * 3 - (proper(a.s) * 6 - a.s.mag * 0.5 - a.d * 3),
    );
    let left = zoom < 60 ? 34 : 24;
    for (const q of shown) {
      if (left <= 0) break;
      if (q.s.id === here.id || q.s.id === target?.id) continue;
      const color = proper(q.s) ? 'rgba(233,228,212,0.86)' : 'rgba(233,228,212,0.45)';
      if (this.label(q.x + 9, q.y, q.s.name, '', color, false, 12.5)) left--;
    }
    if (zoom >= 420 && zoom <= 90000) {
      const core = this.project([0, 0, 0]);
      if (core && here.id !== 'sgra') this.label(core.x + 10, core.y, 'Sagittarius A*', '', C.bone);
    }

    display(c, 15);
    c.textAlign = 'center';
    c.fillStyle = C.dim;
    c.fillText(regionName([focus.x, focus.y, focus.z]), w / 2, h - 34);
  }

  private annotateSystem(): void {
    const c = this.c;
    const { zoom } = this.view;
    const h = window.innerHeight;
    const w = window.innerWidth;
    const f = h / 2 / Math.tan((this.camera.fov * Math.PI) / 360);
    this.boxes = [];
    const local = this.system.star.id === this.game.system.star.id;
    const rank = { star: 0, body: 1, station: 2, settlement: 3, field: 2, course: 4 };
    const items = this.navs
      .map((n) => ({ n, q: this.project(n.at) }))
      .filter((i) => i.q && i.q.x > -50 && i.q.x < w + 50 && i.q.y > -50 && i.q.y < h + 50)
      .sort((a, b) => {
        const s = (i: (typeof items)[number]) =>
          (i.n === this.nav ? -20 : 0) +
          rank[i.n.kind] +
          (i.n.body?.parent ? 1.5 : 0) -
          Math.min(1, i.n.radius / 7e6);
        return s(a as never) - s(b as never);
      }) as { n: NavPoint; q: { x: number; y: number; d: number } }[];

    for (const { n, q } of items) {
      const real = n.radius / zoom;
      const body = n.kind === 'body' ? n.body : null;
      const big = n.kind === 'body' || n.kind === 'star';
      const r = ((big ? shownRadius(real, n.radius, q.d, body) : real) * f) / q.d;
      const parent = n.kind === 'body' ? n.body!.parent : n.body;
      if (parent && n !== this.nav) {
        // Things around a planet stay out of the way until there is room for them.
        const gap = n.at.distanceTo(parent.position);
        if (((gap / zoom) * f) / q.d < 26) continue;
      }
      if ((n.kind === 'settlement' || n.kind === 'course') && n.body) {
        const out = n.at.clone().sub(n.body.position).normalize();
        const eye = this.camera.position
          .clone()
          .multiplyScalar(zoom)
          .add(this.view.focus)
          .sub(n.at)
          .normalize();
        if (out.dot(eye) < 0.05) continue;
      }
      const picked = n === this.nav;
      const color = picked
        ? C.acid
        : n.kind === 'station'
          ? C.ice
          : n.kind === 'settlement'
            ? C.amber
            : n.kind === 'field'
              ? '#c69f7a'
              : n.kind === 'course'
                ? '#9fe08a'
                : C.bone;
      const dot = Math.max(r, n.kind === 'body' ? (n.body!.parent ? 2.2 : 3.4) : 3.2);
      c.fillStyle = color;
      c.strokeStyle = color;
      if (r < dot || (n.kind !== 'body' && n.kind !== 'star')) {
        c.beginPath();
        if (n.kind === 'station') {
          c.rect(q.x - 3.5, q.y - 3.5, 7, 7);
          c.fill();
        } else if (n.kind === 'settlement') {
          c.moveTo(q.x, q.y - 5);
          c.lineTo(q.x + 4.5, q.y + 3.5);
          c.lineTo(q.x - 4.5, q.y + 3.5);
          c.fill();
        } else if (n.kind === 'course') {
          c.lineWidth = 1.8;
          for (const dx of [-3, 2]) {
            c.moveTo(q.x + dx - 1.5, q.y - 4.5);
            c.lineTo(q.x + dx + 2.5, q.y);
            c.lineTo(q.x + dx - 1.5, q.y + 4.5);
          }
          c.stroke();
        } else if (n.kind === 'field') {
          for (const [dx, dy] of [
            [-4, 2],
            [0, -3],
            [4, 1],
          ] as const)
            c.rect(q.x + dx - 1.2, q.y + dy - 1.2, 2.4, 2.4);
          c.fill();
        } else {
          c.arc(q.x, q.y, dot, 0, Math.PI * 2);
          c.fill();
        }
      }
      const size =
        n.kind === 'body' || n.kind === 'star' || n.kind === 'station' || n.kind === 'settlement'
          ? Math.min(r, h)
          : 4;
      this.markers.push({
        x: q.x,
        y: q.y,
        r: n.kind === 'body' || n.kind === 'star' ? size : 4,
        nav: n,
      });
      const lx =
        q.x +
        (n.kind === 'body' || n.kind === 'star' ? Math.min(Math.max(r * 0.75, 4), h * 0.4) : 4) +
        7;
      const ly = q.y - (n.kind === 'body' || n.kind === 'star' ? Math.min(r * 0.75, h * 0.4) : 0);
      this.label(lx, ly, n.name, '', color, false, n.kind === 'body' && !n.body!.parent ? 15 : 13);
      if (picked) {
        const b = Math.max(10, r + 6);
        c.strokeStyle = C.acid;
        c.lineWidth = 2;
        c.strokeRect(q.x - b, q.y - b, b * 2, b * 2);
      }
    }

    if (local) {
      const s = this.project(this.game.craft.pos);
      if (this.nav) {
        c.setLineDash([7, 6]);
        this.path([this.game.craft.pos, this.nav.at], C.acid, 1.4);
        c.setLineDash([]);
      }
      if (s) {
        // Docked or in low orbit the arrow would hide the world, so it hangs above and points down.
        const on = this.markers.find(
          (m) => m.nav?.kind === 'body' && Math.hypot(m.x - s.x, m.y - s.y) < m.r + 9,
        );
        c.fillStyle = C.acid;
        c.save();
        c.translate(on ? on.x : s.x, on ? on.y - on.r - 13 : s.y);
        if (on) c.rotate(Math.PI);
        c.beginPath();
        c.moveTo(0, -9);
        c.lineTo(6, 6);
        c.lineTo(0, 2.5);
        c.lineTo(-6, 6);
        c.closePath();
        c.fill();
        c.restore();
        if (on) this.label(on.x - 13, on.y - on.r - 26, 'You', '', C.acid, false, 13);
        else this.label(s.x - 26, s.y + 20, 'You', '', C.acid, false, 13);
      }
    }
    small(c, 11);
    c.textAlign = 'center';
    c.fillStyle = C.dim;
    c.fillText(`View ${formatDistance(zoom)} across`, w / 2, h - 30);
  }

  /** Metres from the ship to a nav point, or null for another system. */
  distance(n: NavPoint): number | null {
    return this.system.star.id === this.game.system.star.id
      ? Math.max(0, n.at.distanceTo(this.game.craft.pos) - n.radius)
      : null;
  }

  dispose(): void {
    for (const p of [this.cloud, this.known, this.local]) p.geometry.dispose();
    for (const g of this.globes) {
      g.mesh.geometry.dispose();
      g.mesh.material.dispose();
      g.orbit?.geometry.dispose();
    }
    this.c.setTransform(1, 0, 0, 1, 0, 0);
    this.c.clearRect(0, 0, this.hud.width, this.hud.height);
  }
}

export const lightYears = (m: number) => m / LIGHT_YEAR;
