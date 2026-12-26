import {
  AdditiveBlending,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { approach, clamp, damp, smoothstep } from '../core/math.ts';
import { EFFECTS_LAYER } from '../render/pipeline.ts';
import { shelter, type Models, type ShipSidecar } from './assets.ts';
import { SHIPS } from './data.ts';
import { Pilot } from './pilot.ts';

/** Ships the player can own have an inside; the rest are only ever seen from outside. */
export type ShipLook =
  | 'mintaka'
  | 'alnitak'
  | 'alnilam'
  | 'raider'
  | 'warden'
  | 'shuttle'
  | 'prospector'
  | 'freighter';

const UP = new Vector3(0, 1, 0);
let plumeGeometry: BufferGeometry | null = null;
const sheltered = new Map<Material, Material>();

/**
 * Exhaust, marched as a glowing gas inside a unit cylinder: a hot core with standing shock
 * diamonds in a softer sheath, both tapering away. Real volume keeps its edges soft and its
 * shape readable from any side, straight behind included.
 */
function plumeMaterial(color: [number, number, number]): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uPower: { value: 0 },
      uTime: { value: 0 },
      uColor: { value: new Vector3(...color) },
      uGain: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vP; varying vec3 vEye;
      void main() {
        vP = position;
        vEye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 vP; varying vec3 vEye;
      uniform float uPower; uniform float uTime; uniform vec3 uColor; uniform float uGain;
      const int STEPS = 14;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 dir = vP - vEye;
        // Where the ray leaves the cylinder, in lengths of dir.
        float a = max(dot(dir.xz, dir.xz), 1e-9);
        float b = dot(vP.xz, dir.xz);
        float c = dot(vP.xz, vP.xz) - 1.0;
        float side = (-b + sqrt(max(0.0, b * b - a * c))) / a;
        float cap = ((dir.y > 0.0 ? 1.0 : 0.0) - vP.y) / (abs(dir.y) < 1e-6 ? 1e-6 : dir.y);
        float far = max(0.0, min(side, cap));
        // The plume is far longer than wide; count its length in nozzle widths.
        float stretch = 9.0;
        float ds = length(dir * vec3(1.0, stretch, 1.0)) * far / float(STEPS);
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float sheath = 0.0;
        float core = 0.0;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = vP + dir * far * (float(i) + jitter) / float(STEPS);
          float y = clamp(p.y, 0.0, 1.0);
          float r2 = dot(p.xz, p.xz);
          float w = mix(0.5, 0.16, pow(y, 0.8));
          float fade = (1.0 - y) * (1.0 - y);
          sheath += exp(-r2 / (w * w)) * fade;
          float cell = 0.5 + 0.5 * cos(y * 44.0 - 1.1);
          float cw = w * mix(0.3, 0.62, cell);
          core += exp(-r2 / (cw * cw)) * fade * exp(-y * 3.2) * (0.35 + 1.5 * cell * cell);
        }
        float flicker = 0.93 + 0.07 * sin(uTime * 83.0) * sin(uTime * 57.0 + 1.3);
        sheath = 1.0 - exp(-sheath * ds * 0.55);
        core = 1.0 - exp(-core * ds * 0.9);
        vec3 c1 = pow(uColor, vec3(1.7)) * sheath * 0.34;
        vec3 c2 = mix(uColor, vec3(1.0), 0.55) * core * 1.5;
        gl_FragColor = vec4((c1 + c2) * flicker * min(uPower, 1.3) * uGain, 1.0);
      }`,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
}

const tips = new Map<string, Vector3[]>();

/** Finds the widest vertex on either side of the simple model. */
function wingTips(models: Models, id: string): Vector3[] {
  const known = tips.get(id);
  if (known) return known;
  const right = new Vector3();
  const p = new Vector3();
  const tree = models.get(`${id}_lod` as Parameters<Models['get']>[0]);
  tree.updateMatrixWorld(true);
  tree.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const at = (o.geometry as BufferGeometry).getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      p.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld);
      // Of equally wide points, the rearmost is the trailing edge.
      if (p.x > right.x + 0.02 || (p.x > right.x - 0.02 && p.z > right.z)) right.copy(p);
    }
  });
  const pair = [right, right.clone().setX(-right.x)];
  tips.set(id, pair);
  return pair;
}

export interface ShipVisualState {
  /** 0..1 main thrust, and 0..1 hover thrust. */
  main: number;
  hover: number;
  boost: number;
  /** Lamp brightness that reads the same in sun and in shade. */
  lamp: number;
  time: number;
  dt: number;
  distance: number;
}

/** A ship on screen: model, moving parts, engines, lights and cockpit screens. */
export class ShipModel {
  readonly root = new Group();
  readonly sidecar: ShipSidecar;
  /** Wanted positions of the moving parts; they animate toward these. */
  gearDown = true;
  manned = true;
  rampOpen = false;
  gear = 1;
  ramp = 0;
  readonly doors: { node: Object3D; slide: Vector3; pos: Vector3; open: number; home: Vector3 }[] =
    [];
  private readonly full: Object3D;
  private readonly lod: Object3D | null;
  private readonly interior: Object3D | null;
  private readonly gearNode: Object3D | null;
  private readonly gearLegs: { node: Object3D; home: Vector3; fold: Quaternion }[] = [];
  private readonly rampNode: Object3D | null;
  private readonly engines: MeshStandardMaterial[] = [];
  private readonly accents: MeshStandardMaterial[] = [];
  private readonly whites: MeshStandardMaterial[] = [];
  private readonly navs: MeshStandardMaterial[] = [];
  private readonly plumes: {
    mesh: Mesh<BufferGeometry, ShaderMaterial>;
    main: boolean;
    size: number;
    length: number;
  }[] = [];
  readonly screens = new Map<string, Mesh>();
  readonly radius: number;
  /** Whoever sits at the controls. Hide it while the seat is empty. */
  readonly pilot: Pilot | null = null;
  /** Outermost point of each wing, where vapour and ion trails start. */
  readonly tips: Vector3[];

  constructor(
    models: Models,
    readonly id: ShipLook,
    plume: [number, number, number] = [0.45, 0.75, 1],
  ) {
    this.sidecar = models.ships[id]!;
    this.full = models.clone(id);
    this.lod = models.clone(`${id}_lod`);
    this.lod.visible = false;
    this.root.add(this.full, this.lod);
    this.root.name = id;
    const { min, max } = this.sidecar.bounds;
    this.radius = Math.max(max[0] - min[0], max[2] - min[2]) / 2;

    this.interior = this.full.getObjectByName('interior') ?? null;
    this.gearNode = this.full.getObjectByName('gear') ?? null;
    this.rampNode = this.full.getObjectByName('ramp') ?? null;
    for (const [name, d] of Object.entries(this.sidecar.doors ?? {})) {
      const node = this.full.getObjectByName(name);
      if (node)
        this.doors.push({
          node,
          slide: new Vector3(...d.slide),
          pos: new Vector3(...d.pos),
          open: 0,
          home: node.position.clone(),
        });
    }
    for (const leg of this.gearNode?.children ?? []) {
      const forward = leg.position.z < 0 ? 1 : -1;
      this.gearLegs.push({
        node: leg,
        home: leg.position.clone(),
        fold: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), forward * 1.45),
      });
    }

    this.tips = wingTips(models, id);
    if (id in SHIPS) {
      this.pilot = new Pilot(models, 'pilot', true);
      this.pilot.sit(id);
      this.root.add(this.pilot.root);
    }

    const own = new Map<Material, Material>();
    this.full.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const inside = this.isInside(o);
      const m = o.material as MeshStandardMaterial;
      if (m.name.startsWith('SCREEN_')) {
        this.screens.set(m.name, o);
        return;
      }
      if (/^(EMIT|NAV)/.test(m.name)) {
        let c = own.get(m) as MeshStandardMaterial | undefined;
        if (!c) {
          c = m.clone();
          own.set(m, c);
          if (m.name === 'EMIT_ENGINE') this.engines.push(c);
          else if (m.name === 'EMIT_ACCENT') this.accents.push(c);
          else if (m.name === 'EMIT_WHITE') this.whites.push(c);
          else this.navs.push(c);
        }
        o.material = c;
      } else if (inside && m.name !== 'GLASS') {
        if (!sheltered.has(m)) sheltered.set(m, shelter(m));
        o.material = sheltered.get(m)!;
      }
    });

    if (!plumeGeometry) {
      plumeGeometry = new CylinderGeometry(1.04, 1.04, 1, 24, 1).translate(0, 0.5, 0);
    }
    for (const [name, a] of Object.entries(this.sidecar.anchors)) {
      if (!name.startsWith('thruster_')) continue;
      const main = name.startsWith('thruster_main');
      const mesh = new Mesh(plumeGeometry, plumeMaterial(plume));
      const r = a.radius ?? 0.6;
      const size = r * (main ? 1.25 : 0.8);
      mesh.position.set(...a.pos);
      mesh.quaternion.setFromUnitVectors(UP, new Vector3(...(a.dir ?? [0, 0, 1])));
      mesh.renderOrder = 6;
      mesh.layers.set(EFFECTS_LAYER);
      this.root.add(mesh);
      this.plumes.push({ mesh, main, size, length: r * (main ? 7.5 : 4) });
    }
  }

  private isInside(o: Object3D): boolean {
    for (let p: Object3D | null = o; p; p = p.parent) {
      if (p === this.interior || p.name.startsWith('door_')) return true;
    }
    return false;
  }

  anchor(name: string): Vector3 {
    return new Vector3(...(this.sidecar.anchors[name]?.pos ?? [0, 0, 0]));
  }

  anchors(prefix: string): Vector3[] {
    return Object.entries(this.sidecar.anchors)
      .filter(([k]) => k.startsWith(prefix))
      .map(([, a]) => new Vector3(...a.pos));
  }

  /** Puts live content on a cockpit display. */
  setScreen(name: string, texture: Texture, gain: number): void {
    const mesh = this.screens.get(name);
    if (!mesh) return;
    if (mesh.material instanceof MeshBasicMaterial) mesh.material.color.setScalar(gain);
    else {
      mesh.material = new MeshBasicMaterial({ map: texture, toneMapped: false });
      (mesh.material as MeshBasicMaterial).color.setScalar(gain);
    }
  }

  /** Slides doors for whoever stands at them; true when one begins to move. */
  openDoors(near: Vector3 | null, dt: number): boolean {
    let moved = false;
    for (const d of this.doors) {
      const want =
        near &&
        Math.hypot(near.x - d.pos.x, near.z - d.pos.z) < 2 &&
        Math.abs(near.y - d.pos.y) < 3;
      if (d.open === (want ? 0 : 1)) moved = true;
      d.open = approach(d.open, want ? 1 : 0, dt * 2.4);
      d.node.position.copy(d.home).addScaledVector(d.slide, smoothstep(0, 1, d.open));
    }
    return moved;
  }

  update(s: ShipVisualState): void {
    const near = s.distance < Math.max(420, this.radius * 9);
    this.full.visible = near || !this.lod;
    if (this.lod) this.lod.visible = !near;
    if (this.interior) this.interior.visible = s.distance < 60;
    if (this.pilot) {
      this.pilot.root.visible = this.manned && s.distance < 60;
      this.pilot.detail(s.distance);
    }
    this.gear = approach(this.gear, this.gearDown ? 1 : 0, s.dt / 2.2);
    this.ramp = approach(this.ramp, this.rampOpen ? 1 : 0, s.dt / 2.4);
    if (this.gearNode) {
      this.gearNode.visible = this.gear > 0.02;
      const t = 1 - smoothstep(0, 1, this.gear);
      for (const leg of this.gearLegs) {
        leg.node.quaternion.identity().slerp(leg.fold, t);
        leg.node.position.copy(leg.home);
        leg.node.position.y += smoothstep(0.45, 1, t) * 0.7;
        leg.node.scale.setScalar(1 - smoothstep(0.75, 1, t) * 0.6);
      }
    }
    if (this.rampNode)
      this.rampNode.rotation.x =
        (this.sidecar.ramp?.closedAngle ?? 0) * (1 - smoothstep(0, 1, this.ramp));

    const glow = clamp(s.main + s.boost * 0.5, 0, 1.6);
    for (const m of this.engines) m.emissiveIntensity = (0.5 + glow * 9) * s.lamp;
    for (const m of this.accents) m.emissiveIntensity = 1.5 * s.lamp;
    for (const m of this.whites) m.emissiveIntensity = 1.35 * s.lamp;
    const strobe = s.time % 1.4;
    for (const m of this.navs)
      m.emissiveIntensity =
        (m.name === 'NAV_WHITE'
          ? strobe < 0.06 || (strobe > 0.16 && strobe < 0.22)
            ? 22
            : 0.2
          : 5) * s.lamp;
    for (const p of this.plumes) {
      const want = p.main ? s.main * (0.75 + s.boost * 0.9) : s.hover;
      const u = p.mesh.material.uniforms;
      const power = u.uPower!.value as number;
      const next = power + (want - power) * damp(9, s.dt);
      u.uPower!.value = next;
      u.uTime!.value = s.time % 100;
      u.uGain!.value = 15 * s.lamp;
      p.mesh.scale.set(p.size, p.length * (0.2 + next), p.size);
      p.mesh.visible = next > 0.02 && s.distance < Math.max(6000, this.radius * 200);
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const m of [...this.engines, ...this.accents, ...this.whites, ...this.navs]) m.dispose();
    for (const p of this.plumes) p.mesh.material.dispose();
    for (const s of this.screens.values())
      if (s.material instanceof MeshBasicMaterial) s.material.dispose();
  }
}
