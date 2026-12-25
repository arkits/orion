import { Color, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { clamp, damp, lerp } from '../core/math.ts';
import { shelter, type Models } from './assets.ts';

/** Joint angles in radians, XYZ order, by bone name. */
type Pose = Record<string, [number, number, number]>;

export interface PilotSidecar {
  bones: Record<string, { length: number }>;
  seats: Record<string, { hip: [number, number, number]; euler: Pose }>;
  poses: {
    stand: Pose;
    stand_tablet: Pose;
    wave: Pose;
    walk: (Pose & { hipY: number })[];
  };
}

export type SuitTint = 'pilot' | 'deck' | 'loader';
const TINTS: Record<SuitTint, [number, number, number]> = {
  pilot: [1, 1, 1],
  deck: [1, 0.62, 0.3],
  loader: [0.62, 0.8, 1],
};

/** Metres covered by one full cycle of the walk. */
const STRIDE = 1.15;
/** Beyond this many metres the light model stands in. */
const FAR = 26;

const suits = new Map<string, MeshStandardMaterial>();

/** Suits come in a few colours, and need their own light when worn inside a ship. */
function suit(m: MeshStandardMaterial, tint: SuitTint, inside: boolean): MeshStandardMaterial {
  const key = `${m.uuid}/${tint}/${inside}`;
  let own = suits.get(key);
  if (!own) {
    own = inside ? shelter(m) : m.clone();
    if (m.name === 'SUIT') own.color.multiply(new Color(...TINTS[tint]));
    suits.set(key, own);
  }
  return own;
}

/** A person in a flight suit, posed joint by joint. */
export class Pilot {
  readonly root = new Object3D();
  private readonly full: Object3D;
  private readonly far: Object3D;
  private readonly bones = new Map<string, Object3D[]>();
  private readonly standing: number;
  private phase = Math.random() * 6;

  constructor(
    private readonly models: Models,
    tint: SuitTint = 'pilot',
    inside = false,
  ) {
    this.full = models.clone('pilot');
    this.far = models.clone('pilot_lod');
    this.root.add(this.full, this.far);
    for (const tree of [this.full, this.far])
      tree.traverse((o) => {
        if (o instanceof Mesh) {
          o.material = suit(o.material as MeshStandardMaterial, tint, inside);
          o.receiveShadow = true;
        }
        if (o.name in models.pilot.bones)
          this.bones.set(o.name, [...(this.bones.get(o.name) ?? []), o]);
      });
    this.standing = this.bones.get('pelvis')![0]!.position.y;
  }

  private bone(name: string, x: number, y: number, z: number): void {
    for (const b of this.bones.get(name) ?? []) b.rotation.set(x, y, z);
  }

  private hips(x: number, y: number, z: number): void {
    for (const b of this.bones.get('pelvis')!) b.position.set(x, y, z);
  }

  /** Strikes a pose, or something between two of them. */
  pose(a: Pose, b: Pose = a, t = 0): void {
    for (const name of Object.keys(this.models.pilot.bones)) {
      const p = a[name];
      const q = b[name];
      if (p && q) this.bone(name, lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t));
    }
  }

  detail(distance: number): void {
    this.full.visible = distance < FAR;
    this.far.visible = !this.full.visible;
  }

  /** Belts in: hips on the cushion, hands on the controls of this ship. */
  sit(ship: string): void {
    const seat = this.models.pilot.seats[ship]!;
    this.hips(...seat.hip);
    this.pose(seat.euler);
  }

  /** Watches where the ship is going and rides out its pushes. */
  fly(ship: string, look: { yaw: number; pitch: number }, push: Vector3, time: number): void {
    const { euler } = this.models.pilot.seats[ship]!;
    const [hx, hy, hz] = euler.head!;
    const [sx, sy, sz] = euler.spine!;
    const breath = Math.sin(time * 1.5 + this.phase) * 0.006;
    // Hands stay on the controls, so the back moves only a little and the head does the rest.
    const back = clamp(push.z / 200, -1, 1);
    this.bone('spine', sx + breath - back * 0.018, sy, sz);
    this.bone(
      'head',
      hx + clamp(look.pitch, -0.7, 0.6) + clamp(push.z / 260, -1, 1) * -0.12 - breath,
      hy + clamp(look.yaw, -1.2, 1.2),
      hz + clamp(push.x / 120, -1, 1) * 0.1,
    );
  }

  /** From inside the helmet there is no helmet to see. */
  set headless(on: boolean) {
    for (const b of this.bones.get('head')!) b.visible = !on;
  }

  /** On foot. `pace` is metres walked so far. */
  walk(pace: number): void {
    const keys = this.models.pilot.poses.walk;
    const at = (((pace / STRIDE) % 1) + 1) % 1;
    const i = Math.floor(at * keys.length);
    const a = keys[i]!;
    const b = keys[(i + 1) % keys.length]!;
    const t = at * keys.length - i;
    this.pose(a, b, t);
    this.hips(0, lerp(a.hipY, b.hipY, t), 0);
  }

  /** `wave` and `tablet` are 0..1 blends away from standing at ease. */
  stand(wave: number, tablet: number, time: number): void {
    const { stand, stand_tablet: read, wave: hello } = this.models.pilot.poses;
    if (wave > 0) {
      this.pose(tablet > 0.5 ? read : stand, hello, wave);
      const swing = Math.sin(time * 9 + this.phase) * 0.28 * wave;
      const [x, y, z] = hello.forearm_r!;
      this.bone('forearm_r', x * wave, y * wave, (z + swing) * wave);
    } else this.pose(stand, read, tablet);
    const sway = Math.sin(time * 0.7 + this.phase) * 0.012;
    if (!wave) {
      const [x, y, z] = tablet ? read.head! : stand.head!;
      const glance = Math.sin(time * 0.31 + this.phase) ** 5 * 0.5;
      this.bone('head', x * tablet, y * tablet + glance, z * tablet);
    }
    this.hips(sway * 0.4, this.standing, 0);
  }
}

/** Someone working on a deck: walks a beat, stops to read, waves at whoever flies past. */
export class Crew {
  readonly pilot: Pilot;
  private leg = 1;
  private pace = 0;
  private pause: number;
  private hello = 0;
  private greeted = 0;
  private turn = 0;
  private readonly to = new Vector3();

  /** `route` is in the frame the crew stands in; one stop means they stay put. */
  constructor(
    models: Models,
    tint: SuitTint,
    private readonly route: Vector3[],
    facing: number,
  ) {
    this.pilot = new Pilot(models, tint);
    this.pilot.root.position.copy(route[0]!);
    this.turn = facing;
    this.pilot.root.rotation.y = facing;
    this.pause = 2 + Math.random() * 6;
  }

  /** `eye` is the viewer in the same frame; `guest` a ship worth greeting, if one is near. */
  update(eye: Vector3, guest: Vector3 | null, time: number, dt: number): void {
    const { root } = this.pilot;
    const d = root.position.distanceTo(eye);
    root.visible = d < 420;
    if (!root.visible) return;
    this.pilot.detail(d);
    const near = guest && root.position.distanceTo(guest) < 55 ? guest : null;
    if (near && this.greeted < 0) {
      this.greeted = 40;
      this.hello = 3.4;
    }
    this.greeted -= dt;
    this.hello -= dt;
    let face = this.turn;
    if (this.hello > 0 && near) {
      face = Math.atan2(root.position.x - near.x, root.position.z - near.z);
      this.pilot.stand(clamp(this.hello * 2, 0, 1), 0, time);
    } else if (this.route.length < 2 || this.pause > 0) {
      this.pause -= dt;
      this.pilot.stand(0, 1, time);
    } else {
      const goal = this.route[this.leg]!;
      this.to.copy(goal).sub(root.position).setY(0);
      const left = this.to.length();
      const step = Math.min(left, 1.25 * dt);
      if (left < 0.05) {
        this.leg = (this.leg + 1) % this.route.length;
        this.pause = Math.random() < 0.5 ? 4 + Math.random() * 7 : 0.01;
      } else {
        this.turn = face = Math.atan2(-this.to.x, -this.to.z);
        root.position.addScaledVector(this.to, step / left);
        this.pace += step;
      }
      this.pilot.walk(this.pace);
    }
    const off = Math.atan2(Math.sin(face - root.rotation.y), Math.cos(face - root.rotation.y));
    root.rotation.y += off * damp(5, dt);
  }
}
