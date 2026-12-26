import {
  Euler,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type Scene,
} from 'three';
import { hash32, Rng } from '../core/rng.ts';
import { clamp } from '../core/math.ts';
import type { AsteroidField } from '../galaxy/types.ts';
import type { Models } from './assets.ts';
import type { OreKind } from './data.ts';
import type { World } from './world.ts';

export interface Rock {
  key: string;
  pos: Vector3;
  rot: Quaternion;
  spin: Vector3;
  size: number;
  variant: number;
  ore: OreKind;
  /** Units of ore left, and at the start. */
  left: number;
  total: number;
}

const CELL = 1800;
const REACH = 3;
const VARIANTS = 6;

/** The rocks around the camera inside asteroid fields, made from a repeatable grid. */
export class AsteroidFields {
  rocks: Rock[] = [];
  /** Rocks already mined out or partly mined. */
  readonly worked = new Map<string, number>();
  private readonly near: InstancedMesh[] = [];
  private readonly far: InstancedMesh[] = [];
  private cellKey = '';
  field: AsteroidField | null = null;
  /** Spheres no rock may reach into, such as race gates. */
  readonly keepOut: { at: Vector3; radius: number }[] = [];
  private readonly m = new Matrix4();
  private readonly s = new Vector3();
  private readonly p = new Vector3();

  constructor(scene: Scene, models: Models) {
    for (let i = 0; i < VARIANTS; i++) {
      for (const [name, list, n] of [
        [`asteroid_${i}`, this.near, 60],
        [`asteroid_${i}_lod`, this.far, 700],
      ] as const) {
        const src = models.part('rocks', name) as Mesh<BufferGeometry, Material>;
        const mesh = new InstancedMesh(src.geometry, src.material, n);
        mesh.frustumCulled = false;
        mesh.castShadow = mesh.receiveShadow = list === this.near;
        mesh.count = 0;
        scene.add(mesh);
        list.push(mesh);
      }
    }
  }

  reset(): void {
    this.rocks = [];
    this.cellKey = '';
    this.field = null;
    for (const m of [...this.near, ...this.far]) m.count = 0;
  }

  update(fields: AsteroidField[], camera: Vector3, dt: number): void {
    this.field = null;
    for (const f of fields)
      if (f.position.distanceTo(camera) < f.radius + CELL * REACH) this.field = f;
    if (!this.field) {
      if (this.rocks.length) this.reset();
      return;
    }
    const f = this.field;
    const rel = this.p.copy(camera).sub(f.position);
    const cx = Math.floor(rel.x / CELL);
    const cy = Math.floor(rel.y / CELL);
    const cz = Math.floor(rel.z / CELL);
    const key = `${f.id}:${cx},${cy},${cz}`;
    if (key !== this.cellKey) {
      this.cellKey = key;
      this.fill(f, cx, cy, cz);
    }
    const counts = Array.from({ length: VARIANTS }, () => [0, 0]);
    const turn = new Quaternion();
    for (const r of this.rocks) {
      if (r.left <= 0) continue;
      turn.set(r.spin.x * dt * 0.5, r.spin.y * dt * 0.5, r.spin.z * dt * 0.5, 1).normalize();
      r.rot.premultiply(turn).normalize();
      this.p.copy(r.pos).sub(camera);
      const d = this.p.length();
      const close = d < r.size * 26 + 300 ? 0 : 1;
      const list = close === 0 ? this.near : this.far;
      const mesh = list[r.variant]!;
      const n = counts[r.variant]![close]!;
      if (n >= mesh.instanceMatrix.count) continue;
      const scale = r.size * (0.55 + 0.45 * (r.left / r.total));
      this.m.compose(this.p, r.rot, this.s.setScalar(scale));
      mesh.setMatrixAt(n, this.m);
      counts[r.variant]![close]!++;
    }
    for (let i = 0; i < VARIANTS; i++) {
      this.near[i]!.count = counts[i]![0]!;
      this.far[i]!.count = counts[i]![1]!;
      this.near[i]!.instanceMatrix.needsUpdate = true;
      this.far[i]!.instanceMatrix.needsUpdate = true;
    }
  }

  private fill(f: AsteroidField, cx: number, cy: number, cz: number): void {
    const have = new Map(this.rocks.map((r) => [r.key, r]));
    this.rocks = [];
    for (let x = cx - REACH; x <= cx + REACH; x++)
      for (let y = cy - 2; y <= cy + 2; y++)
        for (let z = cz - REACH; z <= cz + REACH; z++) {
          const rng = new Rng(hash32(f.seed, x, y, z));
          const centre = Math.hypot((x + 0.5) * CELL, (y + 0.5) * CELL * 2.6, (z + 0.5) * CELL);
          const dense = clamp(1.25 - centre / f.radius, 0, 1);
          const n = Math.floor(dense * 7 * rng.next() + dense * 2 * rng.next());
          for (let i = 0; i < n; i++) {
            const key = `${f.id}:${x},${y},${z}:${i}`;
            const old = have.get(key);
            const rock = old ?? this.make(f, key, rng.int(1, 1e9), x, y, z);
            const barred = this.keepOut.some(
              (k) => k.at.distanceTo(rock.pos) < k.radius + rock.size,
            );
            if (rock.left > 0 && !barred) this.rocks.push(rock);
          }
        }
  }

  private make(f: AsteroidField, key: string, seed: number, x: number, y: number, z: number): Rock {
    const rng = new Rng(seed);
    const size = rng.chance(0.08) ? rng.range(70, 190) : 6 + 42 * rng.next() ** 3;
    const full = Math.round(3 + Math.sqrt(size) * rng.range(1.2, 2.6) * (0.6 + f.richness));
    const roll = rng.next();
    const ore: OreKind =
      roll < 0.56
        ? 'metal'
        : roll < 0.8
          ? 'ice'
          : roll < 0.985 - f.richness * 0.03
            ? 'crystal'
            : 'exotic';
    // The scanner finds these from kilometres off, so they are rich but small.
    const total = ore === 'exotic' ? Math.ceil(full * 0.45) : full;
    return {
      key,
      pos: new Vector3(
        (x + rng.next()) * CELL,
        (y + rng.next()) * CELL,
        (z + rng.next()) * CELL,
      ).add(f.position),
      rot: new Quaternion().setFromEuler(new Euler(rng.range(0, 6), rng.range(0, 6), 0)),
      spin: new Vector3(rng.gauss(), rng.gauss(), rng.gauss()).multiplyScalar(
        0.05 / Math.sqrt(size / 10),
      ),
      size,
      variant: rng.int(0, VARIANTS - 1),
      ore,
      left: Math.min(this.worked.get(key) ?? total, total),
      total,
    };
  }

  /** First rock hit by a ray, treating rocks as slightly shrunken spheres. */
  raycast(from: Vector3, dir: Vector3, range: number): { rock: Rock; distance: number } | null {
    let best: { rock: Rock; distance: number } | null = null;
    for (const rock of this.rocks) {
      if (rock.left <= 0) continue;
      const t = hitSphere(from, dir, rock.pos, rock.size * 0.92);
      if (t !== null && t < range && (!best || t < best.distance)) best = { rock, distance: t };
    }
    return best;
  }

  /** Rocks worth a prospector's time, closest first. */
  around(p: Vector3, reach: number): Rock[] {
    return this.rocks
      .filter((r) => r.left > 0 && r.pos.distanceTo(p) - r.size < reach)
      .sort((a, b) => a.pos.distanceToSquared(p) - b.pos.distanceToSquared(p));
  }

  collide(p: Vector3, radius: number): Vector3 | null {
    for (const rock of this.rocks) {
      if (rock.left <= 0) continue;
      const reach = rock.size * 0.9 + radius;
      const d = rock.pos.distanceTo(p);
      if (d < reach)
        return p
          .clone()
          .sub(rock.pos)
          .multiplyScalar((reach - d) / Math.max(d, 0.1));
    }
    return null;
  }
}

export function hitSphere(from: Vector3, dir: Vector3, centre: Vector3, r: number): number | null {
  const x = centre.x - from.x;
  const y = centre.y - from.y;
  const z = centre.z - from.z;
  const along = x * dir.x + y * dir.y + z * dir.z;
  if (along < 0) return null;
  const off = x * x + y * y + z * z - along * along;
  if (off > r * r) return null;
  return Math.max(0, along - Math.sqrt(r * r - off));
}

export interface Deposit {
  key: string;
  pos: Vector3;
  size: number;
  ore: OreKind;
  left: number;
  total: number;
}

const PATCH = 46;
const PATCHES = 5;
const ORES: OreKind[] = ['metal', 'crystal', 'ice', 'exotic'];

/** Boulders and mineral deposits on the ground near the player. */
export class Scatter {
  deposits: Deposit[] = [];
  readonly worked = new Map<string, number>();
  private readonly boulders: InstancedMesh[] = [];
  private readonly ores: Record<OreKind, InstancedMesh[]>;
  private items: { mesh: number; pos: Vector3; rot: Quaternion; scale: Vector3 }[] = [];
  private depositFrames = new Map<string, Quaternion>();
  private key = '';
  private readonly m = new Matrix4();
  private readonly p = new Vector3();

  constructor(scene: Scene, models: Models) {
    for (let i = 0; i < 5; i++) {
      const src = models.part('rocks', `boulder_${i}`) as Mesh<BufferGeometry, Material>;
      this.boulders.push(this.instanced(scene, src, 420));
    }
    this.ores = {} as Record<OreKind, InstancedMesh[]>;
    for (const ore of ORES) {
      const node = models.part('minerals', `ore_${ore}`);
      const parts: InstancedMesh[] = [];
      node.traverse((o) => {
        if (o instanceof Mesh) parts.push(this.instanced(scene, o, 24));
      });
      this.ores[ore] = parts;
    }
  }

  private instanced(scene: Scene, src: Mesh, n: number): InstancedMesh {
    const mesh = new InstancedMesh(src.geometry, src.material, n);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  clear(): void {
    this.key = '';
    this.items = [];
    this.deposits = [];
    for (const m of [...this.boulders, ...Object.values(this.ores).flat()]) m.count = 0;
  }

  update(world: World, camera: Vector3): void {
    const near = world.nearest;
    if (!near?.planet || !near.body.landable || near.altitude > 420) {
      if (this.key) this.clear();
      return;
    }
    const { body, planet } = near;
    // A grid on the dominant cube face is plenty for a few hundred metres of ground.
    const l = planet.toLocal(camera, new Vector3());
    const ax =
      Math.abs(l.x) > Math.abs(l.y) && Math.abs(l.x) > Math.abs(l.z)
        ? 0
        : Math.abs(l.y) > Math.abs(l.z)
          ? 1
          : 2;
    const main = l.getComponent(ax);
    const ua = (ax + 1) % 3;
    const va = (ax + 2) % 3;
    const cell = PATCH / body.radius;
    const cu = Math.floor(l.getComponent(ua) / Math.abs(main) / cell);
    const cv = Math.floor(l.getComponent(va) / Math.abs(main) / cell);
    const key = `${body.id}:${ax}${main > 0}:${cu},${cv}`;
    if (key !== this.key) {
      this.key = key;
      this.items = [];
      this.deposits = [];
      this.depositFrames.clear();
      const dir = new Vector3();
      const at = (u: number, v: number) => {
        dir.setComponent(ax, Math.sign(main));
        dir.setComponent(ua, u * cell);
        dir.setComponent(va, v * cell);
        return dir.normalize();
      };
      const wet = body.kind === 'terran' || body.kind === 'ocean';
      for (let u = cu - PATCHES; u <= cu + PATCHES; u++)
        for (let v = cv - PATCHES; v <= cv + PATCHES; v++) {
          const rng = new Rng(hash32(body.terrain.seed, ax, u, v, main > 0 ? 1 : 0));
          const clump = rng.next() ** 2;
          const n = Math.floor(clump * (wet ? 5 : 12));
          for (let i = 0; i < n; i++) {
            const d = at(u + rng.next(), v + rng.next());
            if (body.terrain.sites.some((s) => near2(d, s.dir, (s.radius * 0.95) / body.radius)))
              continue;
            // Nothing loose stays on a cliff.
            if (planet.terrain.cuts.some((c) => c.onWall(d.x, d.y, d.z))) continue;
            const h = planet.terrain.height(d.x, d.y, d.z);
            if (planet.terrain.hasSea && h < 2) continue;
            const size = 0.16 + 1.9 * rng.next() ** 5 * (clump + 0.4);
            const pos = d
              .clone()
              .multiplyScalar(body.radius + h + size * 0.12)
              .applyQuaternion(body.rotation)
              .add(body.position);
            this.items.push({
              mesh: rng.int(0, 4),
              pos,
              rot: new Quaternion().setFromEuler(
                new Euler(rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)),
              ),
              scale: new Vector3(
                size * rng.range(0.8, 1.3),
                size * rng.range(0.6, 1),
                size * rng.range(0.8, 1.3),
              ),
            });
          }
          if (rng.chance(0.1)) {
            const d = at(u + 0.5, v + 0.5);
            const h = planet.terrain.height(d.x, d.y, d.z);
            if (planet.terrain.hasSea && h < 2) continue;
            const kind = this.oreFor(body.kind, rng.next());
            const total = rng.int(3, 7);
            const id = `${body.id}:${ax}${main > 0 ? 1 : 0}:${u},${v}`;
            const left = this.worked.get(id) ?? total;
            const up = d.clone().applyQuaternion(body.rotation);
            this.depositFrames.set(
              id,
              new Quaternion()
                .setFromUnitVectors(new Vector3(0, 1, 0), up)
                .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rng.range(0, 6))),
            );
            this.deposits.push({
              key: id,
              pos: d
                .clone()
                .multiplyScalar(body.radius + h - 0.1)
                .applyQuaternion(body.rotation)
                .add(body.position),
              size: rng.range(0.9, 1.5),
              ore: kind,
              left,
              total,
            });
          }
        }
    }
    const counts = this.boulders.map(() => 0);
    for (const it of this.items) {
      const mesh = this.boulders[it.mesh]!;
      const n = counts[it.mesh]!;
      if (n >= mesh.instanceMatrix.count) continue;
      this.m.compose(this.p.copy(it.pos).sub(camera), it.rot, it.scale);
      mesh.setMatrixAt(n, this.m);
      counts[it.mesh] = n + 1;
    }
    this.boulders.forEach((mesh, i) => {
      mesh.count = counts[i]!;
      mesh.instanceMatrix.needsUpdate = true;
    });
    for (const ore of ORES) {
      let n = 0;
      for (const d of this.deposits) {
        if (d.ore !== ore || d.left <= 0 || n >= 24) continue;
        const s = d.size * (0.45 + 0.55 * (d.left / d.total));
        this.m.compose(
          this.p.copy(d.pos).sub(camera),
          this.depositFrames.get(d.key)!,
          new Vector3(s, s, s),
        );
        for (const mesh of this.ores[ore]) mesh.setMatrixAt(n, this.m);
        n++;
      }
      for (const mesh of this.ores[ore]) {
        mesh.count = n;
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  private oreFor(kind: string, r: number): OreKind {
    if (r > 0.96) return 'exotic';
    if (kind === 'ice') return r < 0.6 ? 'ice' : r < 0.8 ? 'crystal' : 'metal';
    if (kind === 'lava') return r < 0.6 ? 'metal' : 'crystal';
    return r < 0.52 ? 'metal' : r < 0.8 ? 'crystal' : 'ice';
  }
}

const near2 = (d: Vector3, s: readonly number[], r: number) =>
  (d.x - s[0]!) ** 2 + (d.y - s[1]!) ** 2 + (d.z - s[2]!) ** 2 < r * r;
