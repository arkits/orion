import {
  AdditiveBlending,
  CylinderGeometry,
  DoubleSide,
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
import { shelter, type Models, type ShipSidecar } from './assets.ts';

const UP = new Vector3(0, 1, 0);
let plumeGeometry: BufferGeometry | null = null;
const sheltered = new Map<Material, Material>();

/** Exhaust: a hot core with shock diamonds that stretches with throttle. */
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
      varying vec3 vN; varying vec3 vV; varying float vT;
      uniform float uPower;
      void main() {
        vT = position.y;
        vec3 p = position;
        float swell = 1.0 + 0.35 * sin(vT * 3.1416) * uPower;
        p.xz *= mix(1.0, 0.12, pow(max(vT, 0.0), 1.4)) * swell;
        p.y *= 0.15 + uPower;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        vN = normalMatrix * normalize(vec3(position.x, 0.2, position.z));
        vV = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 vN; varying vec3 vV; varying float vT;
      uniform float uPower; uniform float uTime; uniform vec3 uColor; uniform float uGain;
      void main() {
        #include <logdepthbuf_fragment>
        float face = abs(dot(normalize(vN), normalize(vV)));
        float core = pow(face, 1.6);
        float diamonds = 0.65 + 0.35 * sin(vT * 34.0 - uTime * 30.0) * smoothstep(0.7, 0.1, vT);
        float flicker = 0.9 + 0.1 * sin(uTime * 91.0 + vT * 8.0);
        float a = core * pow(max(0.0, 1.0 - vT), 1.7) * diamonds * flicker;
        vec3 c = mix(uColor, vec3(1.0), pow(core, 3.0) * max(0.0, 1.0 - vT) * 0.8);
        gl_FragColor = vec4(c * a * uPower * uGain, 1.0);
      }`,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
    side: DoubleSide,
  });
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
  }[] = [];
  readonly screens = new Map<string, Mesh>();
  readonly radius: number;

  constructor(
    models: Models,
    readonly id: 'mintaka' | 'alnitak' | 'alnilam' | 'raider',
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
      plumeGeometry = new CylinderGeometry(1, 1, 1, 20, 14, true).translate(0, 0.5, 0);
    }
    for (const [name, a] of Object.entries(this.sidecar.anchors)) {
      if (!name.startsWith('thruster_')) continue;
      const main = name.startsWith('thruster_main');
      const mesh = new Mesh(plumeGeometry, plumeMaterial(plume));
      const r = a.radius ?? 0.6;
      const size = r * (main ? 0.82 : 0.55);
      mesh.position.set(...a.pos);
      mesh.quaternion.setFromUnitVectors(UP, new Vector3(...(a.dir ?? [0, 0, 1])));
      mesh.scale.set(size, main ? r * 13 : r * 5, size);
      mesh.renderOrder = 6;
      this.root.add(mesh);
      this.plumes.push({ mesh, main, size });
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

  /** Opens doors near a point in ship space, or all of them shut with null. */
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
    const near = s.distance < 420;
    this.full.visible = near || !this.lod;
    if (this.lod) this.lod.visible = !near;
    if (this.interior) this.interior.visible = s.distance < 60;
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
      p.mesh.visible = next > 0.02 && s.distance < 6000;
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
