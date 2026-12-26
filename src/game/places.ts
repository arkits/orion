import {
  Box3,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { hashString, Rng } from '../core/rng.ts';
import type { Body, Settlement, StarSystem, Station } from '../galaxy/types.ts';
import { shelter, type Box, type Models } from './assets.ts';
import { Crew } from './pilot.ts';
import type { World } from './world.ts';

const PAD_RADIUS = 22;
const PAD_TOP = 1.2;

export interface Ground {
  /** Metres from the queried point down to the ground, along `up`. */
  altitude: number;
  up: Vector3;
  normal: Vector3;
  /** Metres up to the rock overhead in a cave, or Infinity. */
  ceiling: number;
  kind: 'terrain' | 'hangar' | 'pad' | 'water';
  station: Station | null;
  settlement: Settlement | null;
  body: Body | null;
}

export interface StationView {
  station: Station;
  root: Group;
  full: Object3D;
  lod: Object3D;
  emissive: MeshStandardMaterial[];
  crew: Crew[];
}

export interface OutpostView {
  settlement: Settlement;
  body: Body;
  root: Group;
  /** System position of the pad's centre at ground level, and its frame. */
  origin: Vector3;
  rotation: Quaternion;
  blocks: Box[];
  terminal: Vector3;
  emissive: MeshStandardMaterial[];
  crew: Crew[];
}

/** Stations and settlements: drawing them, standing on them and bumping into them. */
export class Places {
  stations: StationView[] = [];
  outposts = new Map<string, OutpostView>();
  private system: StarSystem | null = null;
  private readonly v = new Vector3();
  private readonly q = new Quaternion();
  private readonly sheltered = new Map<Material, Material>();

  constructor(
    private readonly models: Models,
    private readonly world: World,
  ) {}

  get hangar(): Box {
    return this.models.station.hangar;
  }
  get pads() {
    return this.models.station.pads;
  }

  enter(system: StarSystem): void {
    for (const s of this.stations) s.root.removeFromParent();
    for (const o of this.outposts.values()) o.root.removeFromParent();
    this.outposts.clear();
    this.system = system;
    this.stations = system.stations.map((station) => {
      const root = new Group();
      const full = this.models.clone('station');
      const lod = this.models.clone('station_lod');
      root.add(full, lod);
      for (const p of this.pads) {
        const t = this.models.part('outpost', 'terminal').clone(true);
        t.position.set(...terminalSpot(p.pos));
        t.rotation.y = p.pos[0] >= 0 ? -Math.PI / 2 : Math.PI / 2;
        full.add(t);
      }
      root.quaternion.copy(station.rotation);
      const emissive = this.own(full);
      this.world.pipeline.scene.add(root);
      const crew = this.hangarCrew();
      for (const c of crew) full.add(c.pilot.root);
      return { station, root, full, lod, emissive, crew };
    });
  }

  /** Deck hands: one at each terminal, one on each side aisle, one between the pads. */
  private hangarCrew(): Crew[] {
    const { min, max } = this.hangar;
    const y = min[1];
    const aisle = max[0] - 3.4;
    const at = (x: number, z: number) => new Vector3(x, y, z);
    const crew = this.pads.map(({ pos }) => {
      const [x, , z] = terminalSpot(pos);
      const side = pos[0] >= 0 ? 1 : -1;
      return new Crew(this.models, 'deck', [at(x - side * 1.6, z + 3.2)], side * 1.2);
    });
    for (const s of [-1, 1])
      crew.push(
        new Crew(
          this.models,
          s > 0 ? 'loader' : 'deck',
          [at(s * aisle, min[2] + 14), at(s * aisle, max[2] - 14)],
          0,
        ),
      );
    crew.push(
      new Crew(
        this.models,
        'loader',
        [at(-3, min[2] + 22), at(-3, -172), at(3.5, -172), at(3.5, min[2] + 22)],
        0,
      ),
    );
    return crew;
  }

  /** Gives an instance its own lamps, so brightness can follow the light around it. */
  private own(root: Object3D): MeshStandardMaterial[] {
    const mine = new Map<Material, MeshStandardMaterial>();
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const m = o.material as MeshStandardMaterial;
      if (!m.name.startsWith('EMIT')) return;
      if (!mine.has(m)) mine.set(m, m.clone());
      o.material = mine.get(m)!;
    });
    return [...mine.values()];
  }

  /** Station whose hangar bay contains a point, with a little room around it. */
  hangarAt(p: Vector3, margin = 0): StationView | null {
    const { min, max } = this.hangar;
    for (const s of this.stations) {
      const l = this.toStation(s, p);
      if (
        l.x > min[0] - margin &&
        l.x < max[0] + margin &&
        l.y > min[1] - margin - 1 &&
        l.y < max[1] + margin &&
        l.z > min[2] - margin &&
        l.z < max[2] + margin
      )
        return s;
    }
    return null;
  }

  /** Standing spots in front of the bay's service terminals, one per pad. */
  hangarTerminals(s: StationView): Vector3[] {
    return this.pads.map((p) => {
      const [x, y, z] = terminalSpot(p.pos);
      return this.fromStation(s, new Vector3(x, y, z));
    });
  }

  toStation(s: StationView, p: Vector3, out = this.v): Vector3 {
    return out
      .copy(p)
      .sub(s.station.position)
      .applyQuaternion(this.q.copy(s.station.rotation).invert());
  }

  fromStation(s: StationView, local: Vector3): Vector3 {
    return local.clone().applyQuaternion(s.station.rotation).add(s.station.position);
  }

  toOutpost(o: OutpostView, p: Vector3, out = this.v): Vector3 {
    return out.copy(p).sub(o.origin).applyQuaternion(this.q.copy(o.rotation).invert());
  }

  /** What is under a point, or null in open space. */
  ground(p: Vector3): Ground | null {
    const bay = this.hangarAt(p, 2);
    if (bay) {
      const l = this.toStation(bay, p);
      const up = new Vector3(0, 1, 0).applyQuaternion(bay.station.rotation);
      return {
        altitude: l.y - this.hangar.min[1],
        ceiling: Infinity,
        up,
        normal: up,
        kind: 'hangar',
        station: bay.station,
        settlement: null,
        body: null,
      };
    }
    const near = this.world.nearest;
    if (!near || !near.body.landable || !near.planet) return null;
    const rel = p.clone().sub(near.body.position);
    const r = rel.length();
    const gap = r - near.body.radius;
    if (gap > 60000) return null;
    const up = rel.divideScalar(r);
    const planet = near.planet;
    const h = planet.heightAt(p);
    for (const o of this.outposts.values()) {
      if (o.body !== near.body) continue;
      const l = this.toOutpost(o, p);
      if (Math.hypot(l.x, l.z) < PAD_RADIUS && l.y > -4)
        return {
          altitude: l.y - PAD_TOP,
          ceiling: Infinity,
          up: new Vector3(0, 1, 0).applyQuaternion(o.rotation),
          normal: new Vector3(0, 1, 0).applyQuaternion(o.rotation),
          kind: 'pad',
          station: null,
          settlement: o.settlement,
          body: near.body,
        };
    }
    const altitude = gap - h;
    let normal = up;
    if (altitude < 400) {
      const a = new Vector3(0, 1, 0).cross(up).normalize();
      if (a.lengthSq() < 0.5) a.set(1, 0, 0);
      const b = new Vector3().crossVectors(up, a);
      const e = 3;
      const ha = planet.heightAt(p.clone().addScaledVector(a, e)) - h;
      const hb = planet.heightAt(p.clone().addScaledVector(b, e)) - h;
      normal = up
        .clone()
        .addScaledVector(a, -ha / e)
        .addScaledVector(b, -hb / e)
        .normalize();
    }
    const water = planet.terrain.hasSea && h <= 0;
    return {
      altitude,
      ceiling: planet.terrain.cuts.length ? planet.ceilingAt(p) - gap : Infinity,
      up,
      normal: water ? up : normal,
      kind: water ? 'water' : 'terrain',
      station: null,
      settlement: this.settlementNear(p, 400)?.settlement ?? null,
      body: near.body,
    };
  }

  /**
   * Cliffs and cave roofs around a sphere, which looking straight down would miss.
   * Returns the way out of them, or null when clear.
   */
  walls(p: Vector3, r: number, g: Ground): Vector3 | null {
    const planet = this.world.nearest?.planet;
    if (!planet?.terrain.cuts.length || g.kind !== 'terrain' || g.altitude > 400) return null;
    const near = planet.along(p);
    if (!near || near.at.depth < 12) return null;
    const { up } = g;
    const height = (q: Vector3) => q.distanceTo(planet.body.position) - planet.body.radius;
    const push = new Vector3();
    let hit = false;
    if (g.ceiling < r) {
      push.addScaledVector(up, g.ceiling - r);
      hit = true;
    }
    const a = new Vector3(0, 1, 0).cross(up).normalize();
    const b = new Vector3().crossVectors(up, a);
    const q = new Vector3();
    for (let i = 0; i < 6; i++) {
      const t = (i / 6) * Math.PI * 2;
      q.copy(p)
        .addScaledVector(a, Math.cos(t) * r)
        .addScaledVector(b, Math.sin(t) * r);
      const over = planet.heightAt(q) - height(q);
      if (over <= 0) continue;
      const h = planet.heightAt(q);
      const da = planet.heightAt(q.clone().addScaledVector(a, 3)) - h;
      const db = planet.heightAt(q.clone().addScaledVector(b, 3)) - h;
      const n = up
        .clone()
        .addScaledVector(a, -da / 3)
        .addScaledVector(b, -db / 3)
        .normalize();
      const rise = n.dot(up);
      // Gentle ground is for landing on.
      if (rise > 0.8) continue;
      const deep = Math.min(r * 1.5, over * rise);
      if (deep * deep < push.lengthSq()) continue;
      push.copy(n).multiplyScalar(deep);
      hit = true;
    }
    return hit ? push : null;
  }

  settlementNear(p: Vector3, within: number): OutpostView | null {
    for (const o of this.outposts.values()) if (o.origin.distanceTo(p) < within) return o;
    return null;
  }

  /** Pushes a sphere out of walls. Returns the push, or null when clear. */
  collide(p: Vector3, radius: number): Vector3 | null {
    const push = new Vector3();
    let hit = false;
    for (const s of this.stations) {
      if (s.station.position.distanceToSquared(p) > 700 * 700) continue;
      const l = this.toStation(s, p, new Vector3());
      const out = new Vector3();
      // In the bay the floor is a landing surface, so only walls and roof count.
      for (const box of this.models.station.collision) {
        const floor =
          box.max[1] === this.hangar.min[1] &&
          l.y > box.max[1] - 1 &&
          l.x > this.hangar.min[0] &&
          l.x < this.hangar.max[0] &&
          l.z < this.hangar.max[2];
        if (!floor && pushOut(l, box, radius, out)) hit = true;
      }
      if (out.lengthSq() > 0) push.add(out.applyQuaternion(s.station.rotation));
    }
    for (const o of this.outposts.values()) {
      if (o.origin.distanceToSquared(p) > 400 * 400) continue;
      const l = this.toOutpost(o, p, new Vector3());
      const out = new Vector3();
      for (const box of o.blocks) if (pushOut(l, box, radius, out)) hit = true;
      if (out.lengthSq() > 0) push.add(out.applyQuaternion(o.rotation));
    }
    return hit ? push : null;
  }

  /** Moves the people on deck. `guest` is the player's ship. */
  animate(camera: Vector3, guest: Vector3, time: number, dt: number): void {
    for (const s of this.stations) {
      if (!s.full.visible || s.station.position.distanceToSquared(camera) > 1000 ** 2) continue;
      const eye = this.toStation(s, camera, new Vector3());
      const ship = this.toStation(s, guest, new Vector3());
      for (const c of s.crew) c.update(eye, ship, time, dt);
    }
    for (const o of this.outposts.values()) {
      if (o.origin.distanceToSquared(camera) > 1000 ** 2) continue;
      const eye = this.toOutpost(o, camera, new Vector3());
      const ship = this.toOutpost(o, guest, new Vector3());
      for (const c of o.crew) c.update(eye, ship, time, dt);
    }
  }

  update(camera: Vector3, lamp: number): void {
    for (const s of this.stations) {
      const d = s.station.position.distanceTo(camera);
      s.root.position.copy(s.station.position).sub(camera);
      s.root.visible = d < 4e6;
      const near = d < 5000;
      s.full.visible = near;
      s.lod.visible = !near;
      for (const m of s.emissive)
        m.emissiveIntensity = (m.name === 'EMIT_WHITE' ? 1.7 : 1.5) * lamp;
    }
    const near = this.world.nearest;
    if (this.system && near?.planet)
      for (const settlement of near.body.settlements) {
        if (this.outposts.has(settlement.id)) continue;
        const at = near.body.position
          .clone()
          .addScaledVector(
            this.v.set(...settlement.dir).applyQuaternion(near.body.rotation),
            near.body.radius,
          );
        if (at.distanceTo(camera) < 45000) this.build(settlement, near.body);
      }
    for (const [id, o] of this.outposts) {
      const d = o.origin.distanceTo(camera);
      o.root.position.copy(o.origin).sub(camera);
      o.root.visible = d < 30000;
      for (const m of o.emissive) m.emissiveIntensity = 1.6 * lamp;
      if (d > 90000) {
        o.root.removeFromParent();
        this.outposts.delete(id);
      }
    }
  }

  private build(settlement: Settlement, body: Body): void {
    const planet = this.world.planetOf(body);
    if (!planet) return;
    const up = new Vector3(...settlement.dir).applyQuaternion(body.rotation).normalize();
    const surface = body.position.clone().addScaledVector(up, body.radius);
    const origin = surface.addScaledVector(up, planet.heightAt(surface));
    const rng = new Rng(settlement.seed);
    const rotation = new Quaternion()
      .setFromUnitVectors(new Vector3(0, 1, 0), up)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rng.range(0, 6.28)));
    const root = new Group();
    root.quaternion.copy(rotation);
    const blocks: Box[] = [];
    const place = (name: string, x: number, z: number, turn: number, solid = true) => {
      const part = this.models.part('outpost', name).clone(true);
      part.position.set(x, 0, z);
      part.rotation.set(0, turn, 0);
      // The ground curves away from the flat layout by millimetres only at this size.
      root.add(part);
      if (solid) {
        part.updateWorldMatrix(true, true);
        const b = new Box3().setFromObject(part);
        blocks.push({ min: b.min.toArray(), max: b.max.toArray() });
      }
      return part;
    };
    place('pad', 0, 0, 0, false);
    const step = Math.PI / 2;
    place('terminal', 30, 6, -step, false);
    const sign = place('sign', 33, -9, -step, false);
    this.paintSign(sign, settlement.name);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.26;
      place('lamp', Math.cos(a) * 29, Math.sin(a) * 29, -a, false);
    }
    const slots: [number, number][] = [
      [62, 0],
      [46, 44],
      [46, -46],
      [-58, 34],
      [-60, -30],
      [0, 66],
      [4, -68],
      [94, 34],
      [92, -38],
      [-100, 4],
      [-38, 92],
      [-34, -96],
      [48, 100],
      [54, -100],
    ];
    const kit: Record<string, string[]> = {
      mining: ['hab', 'refinery', 'silo', 'silo', 'crates', 'tower', 'refinery', 'hab', 'silo'],
      refinery: [
        'refinery',
        'refinery',
        'silo',
        'silo',
        'tower',
        'hab',
        'refinery',
        'silo',
        'crates',
      ],
      agricultural: ['hab', 'silo', 'solar', 'solar', 'hab', 'tower', 'hab', 'solar', 'crates'],
      industrial: [
        'refinery',
        'hab',
        'crates',
        'silo',
        'tower',
        'hab',
        'refinery',
        'crates',
        'silo',
      ],
      hightech: ['tower', 'hab', 'solar', 'hab', 'solar', 'tower', 'hab', 'solar', 'hab'],
      military: ['tower', 'hab', 'hab', 'crates', 'tower', 'silo', 'hab', 'crates', 'tower'],
      frontier: ['hab', 'crates', 'solar', 'tower', 'silo', 'hab', 'solar'],
    };
    kit[settlement.economy]!.forEach((name, i) => {
      const [x, z] = slots[i]!;
      const turn = Math.atan2(-x, -z) + rng.int(-1, 1) * 0.12;
      place(name, x + rng.range(-3, 3), z + rng.range(-3, 3), turn);
    });
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, 6.28);
      place('crates', Math.cos(a) * 36, Math.sin(a) * 36, rng.range(0, 6));
    }
    const terminal = new Vector3(30, 0, 6).applyQuaternion(rotation).add(origin);
    const emissive = this.own(root);
    this.world.pipeline.scene.add(root);
    const spot = (x: number, z: number) => new Vector3(x, 0, z);
    const crew = [
      new Crew(this.models, 'deck', [spot(28.2, 9.4)], -Math.PI / 2),
      new Crew(
        this.models,
        'loader',
        [spot(27, -14), spot(12, -27), spot(-12, -27), spot(-26, -15)],
        1,
      ),
      new Crew(this.models, 'deck', [spot(-27, 12), spot(-13, 26.5), spot(9, 28)], 0),
    ];
    for (const c of crew) root.add(c.pilot.root);
    this.outposts.set(settlement.id, {
      settlement,
      body,
      root,
      origin,
      rotation,
      blocks,
      terminal,
      emissive,
      crew,
    });
  }

  private paintSign(sign: Object3D, name: string): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#0b0a0d';
    c.fillRect(0, 0, 1024, 512);
    c.fillStyle = '#d4ff3a';
    for (let i = 0; i < 16; i++)
      if ((hashString(name) >> i) & 1) c.fillRect(48 + i * 58, 400, 46, 60);
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.arc(76 + i * 44, 92 - i * 12, 13, 0, 7);
      c.fill();
    }
    c.fillStyle = '#e9e4d4';
    let size = 150;
    do {
      c.font = `700 ${size}px "Saira Variable", sans-serif`;
      size -= 6;
    } while (c.measureText(name.toUpperCase()).width > 920);
    c.fillText(name.toUpperCase(), 48, 300);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    sign.traverse((o) => {
      if (o instanceof Mesh && (o.material as Material).name === 'SCREEN_SIGN') {
        const m = new MeshBasicMaterial({ map });
        m.color.setScalar(3);
        o.material = m;
      }
    });
  }

  /** Hangar surfaces reuse the sheltered shader so the sky stays outside. */
  shelterOf(m: MeshStandardMaterial): Material {
    if (!this.sheltered.has(m)) this.sheltered.set(m, shelter(m));
    return this.sheltered.get(m)!;
  }
}

const terminalSpot = (pad: readonly number[]): [number, number, number] => [
  pad[0]! + (pad[0]! >= 0 ? 16 : -16),
  pad[1]!,
  pad[2]! + 9,
];

function pushOut(p: Vector3, box: Box, r: number, out: Vector3): boolean {
  const { min, max } = box;
  const x = p.x + out.x;
  const y = p.y + out.y;
  const z = p.z + out.z;
  const gaps = [
    x - (min[0] - r),
    max[0] + r - x,
    y - (min[1] - r),
    max[1] + r - y,
    z - (min[2] - r),
    max[2] + r - z,
  ];
  let best = 0;
  for (let i = 0; i < 6; i++) {
    if (gaps[i]! <= 0) return false;
    if (gaps[i]! < gaps[best]!) best = i;
  }
  const sign = best % 2 ? 1 : -1;
  const d = gaps[best]! * sign;
  if (best < 2) out.x += d;
  else if (best < 4) out.y += d;
  else out.z += d;
  return true;
}
