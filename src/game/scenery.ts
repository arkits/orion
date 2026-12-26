import { Group, Mesh, MeshStandardMaterial, Quaternion, Vector3, type Object3D } from 'three';
import type { Material, Scene } from 'three';

export interface Prop {
  root: Group;
  pos: Vector3;
  rot: Quaternion;
  vel: Vector3;
  /** Turn rate about its own axes, rad/s. */
  spin: Vector3;
  /** Seconds until it goes, or Infinity. */
  life: number;
  size: number;
  near: Object3D;
  far: Object3D | null;
  /** Lamps of its own, with the brightness they were modelled at. */
  glow: { material: MeshStandardMaterial; base: number; gain: number }[];
}

const turn = new Quaternion();

/** Loose things in space: gates, wrecks, pods, ore and shards. */
export class Scenery {
  readonly props: Prop[] = [];

  constructor(private readonly scene: Scene) {}

  add(
    near: Object3D,
    pos: Vector3,
    options: {
      far?: Object3D | null;
      rot?: Quaternion;
      vel?: Vector3;
      spin?: Vector3;
      life?: number;
      scale?: number;
      gain?: number;
    } = {},
  ): Prop {
    const root = new Group();
    const mine = new Map<Material, MeshStandardMaterial>();
    const glow: Prop['glow'] = [];
    const own = (o: Object3D) => {
      const copy = o.clone(true);
      copy.position.set(0, 0, 0);
      copy.visible = true;
      copy.traverse((m) => {
        if (!(m instanceof Mesh)) return;
        const material = m.material as MeshStandardMaterial;
        if (!material.name.startsWith('EMIT')) return;
        if (!mine.has(material)) {
          const c = material.clone();
          mine.set(material, c);
          glow.push({ material: c, base: c.emissiveIntensity || 1, gain: options.gain ?? 1 });
        }
        m.material = mine.get(material)!;
      });
      root.add(copy);
      return copy;
    };
    const prop: Prop = {
      root,
      pos: pos.clone(),
      rot: options.rot?.clone() ?? new Quaternion(),
      vel: options.vel?.clone() ?? new Vector3(),
      spin: options.spin?.clone() ?? new Vector3(),
      life: options.life ?? Infinity,
      size: options.scale ?? 1,
      near: own(near),
      far: options.far ? own(options.far) : null,
      glow,
    };
    root.scale.setScalar(prop.size);
    this.scene.add(root);
    this.props.push(prop);
    return prop;
  }

  remove(prop: Prop): void {
    prop.root.removeFromParent();
    for (const g of prop.glow) g.material.dispose();
    const i = this.props.indexOf(prop);
    if (i >= 0) this.props.splice(i, 1);
  }

  clear(): void {
    for (const p of this.props.slice()) this.remove(p);
  }

  update(camera: Vector3, dt: number, lamp: number): void {
    for (const p of this.props.slice()) {
      p.life -= dt;
      if (p.life <= 0) {
        this.remove(p);
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      if (p.spin.lengthSq() > 0) {
        turn.set(p.spin.x * dt * 0.5, p.spin.y * dt * 0.5, p.spin.z * dt * 0.5, 1).normalize();
        p.rot.multiply(turn).normalize();
      }
      p.root.position.copy(p.pos).sub(camera);
      p.root.quaternion.copy(p.rot);
      // The last second shrinks it away.
      p.root.scale.setScalar(p.size * Math.min(1, p.life));
      const d = p.root.position.length();
      p.root.visible = d < 60000;
      if (p.far) {
        p.near.visible = d < 1400;
        p.far.visible = !p.near.visible;
      }
      for (const g of p.glow) g.material.emissiveIntensity = g.base * g.gain * lamp;
    }
  }
}
