import { Quaternion, Vector3 } from 'three';
import { clamp, damp, saturate, smoothstep } from '../core/math.ts';
import type { StarRef, StarSystem } from '../galaxy/types.ts';
import { lookAlong } from './combat.ts';
import type { Craft } from './craft.ts';
import type { StationView } from './places.ts';

const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** In-system jump along a line that bends around whatever is in the way. */
export class Fold {
  t = 0;
  readonly duration: number;
  readonly from: Vector3;
  readonly distance: number;
  private readonly last = new Vector3();
  private readonly clear: { at: Vector3; radius: number; start: number }[];

  constructor(
    craft: Craft,
    readonly to: Vector3,
    readonly lookAt: Vector3,
    readonly name: string,
    system: StarSystem,
    /** Seconds for a short hop, whatever the distance. */
    quick?: number,
  ) {
    this.from = craft.pos.clone();
    this.distance = this.from.distanceTo(to);
    this.duration = quick ?? clamp(7 + 2.7 * Math.log10(this.distance / 1e6), 7, 24);
    this.clear = [
      ...system.bodies.map((b) => ({ at: b.position, radius: b.radius * 1.12 })),
      ...system.stars.map((s) => ({ at: s.position, radius: s.radius * 1.6 })),
    ].map((c) => ({ ...c, start: this.from.distanceTo(c.at) }));
  }

  private point(t: number, out: Vector3): Vector3 {
    const s = smoother(t);
    out.lerpVectors(this.from, this.to, s);
    for (const c of this.clear) {
      const d = out.distanceTo(c.at);
      const end = this.to.distanceTo(c.at);
      // Start and arrival may sit closer in than the detour does.
      const gone = this.from.distanceTo(out);
      const left = this.to.distanceTo(out);
      const r = Math.min(c.radius, c.start + gone * 0.5, end + left * 0.5);
      if (d < r) out.sub(c.at).setLength(r).add(c.at);
    }
    return out;
  }

  /** Moves the craft; returns true on arrival. */
  step(craft: Craft, dt: number): boolean {
    this.t = Math.min(1, this.t + dt / this.duration);
    this.last.copy(craft.pos);
    this.point(this.t, craft.pos);
    const moved = craft.pos.clone().sub(this.last);
    const ahead = this.point(Math.min(1, this.t + 0.01), new Vector3()).sub(craft.pos);
    const end = smoothstep(0.9, 1, this.t);
    if (ahead.lengthSq() > 1) {
      const dir = ahead.normalize().lerp(this.lookAt.clone().sub(craft.pos).normalize(), end);
      craft.rot.slerp(lookAlong(dir.normalize(), craft.up), damp(3 + end * 3, dt));
    }
    craft.vel.copy(moved).divideScalar(Math.max(dt, 1e-3));
    craft.rate.multiplyScalar(0.9);
    craft.thrust = 1;
    craft.boosting = 1;
    if (this.t < 1) return false;
    craft.vel.copy(craft.forward).multiplyScalar(180);
    craft.cruiseSpeed = 180;
    return true;
  }

  /** 0 at both ends, 1 in the middle. */
  get depth(): number {
    return smoothstep(0, 0.14, this.t) * (1 - smoothstep(0.82, 0.97, this.t));
  }
}

/** Interstellar jump: a tunnel with a change of scenery in the middle. */
export class Jump {
  t = 0;
  readonly duration = 9.5;
  swapped = false;
  ready = false;
  constructor(readonly star: StarRef) {}
  get depth(): number {
    return smoothstep(0, 0.12, this.t) * (1 - smoothstep(0.9, 1, this.t));
  }
}

/** Automatic landing: a flown path of a few points, then straight down. */
export class Autoland {
  private leg = 0;
  private speed: number;
  constructor(
    readonly points: { at: Vector3; face: Quaternion | null; speed: number }[],
    craft: Craft,
    /** Which way is up, over ground. Keeps the wings level. */
    private readonly up: Vector3 | null = null,
  ) {
    this.speed = Math.max(20, Math.min(2200, craft.vel.length()));
  }

  static station(s: StationView, craft: Craft, pad: Vector3, clearance: number, approach: Vector3) {
    const w = (x: number, y: number, z: number) =>
      new Vector3(x, y, z).applyQuaternion(s.station.rotation).add(s.station.position);
    const out = s.station.rotation.clone();
    const inward = out
      .clone()
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI));
    const local = craft.pos
      .clone()
      .sub(s.station.position)
      .applyQuaternion(s.station.rotation.clone().invert());
    const points: { at: Vector3; face: Quaternion | null; speed: number }[] = [];
    // Behind or beside the station: swing wide round it first.
    if (local.z > -420) {
      const side = local.x >= 0 ? 1 : -1;
      if (local.z > 200) points.push({ at: w(side * 620, 120, 300), face: null, speed: 320 });
      points.push({ at: w(side * 560, 60, -520), face: null, speed: 320 });
    }
    points.push(
      { at: w(approach.x, approach.y, approach.z), face: inward, speed: 260 },
      { at: w(0, 0, -270), face: inward, speed: 90 },
      { at: w(pad.x, pad.y + clearance + 14, pad.z), face: out, speed: 26 },
      { at: w(pad.x, pad.y + clearance, pad.z), face: out, speed: 6 },
    );
    return new Autoland(points, craft);
  }

  static surface(
    craft: Craft,
    up: Vector3,
    altitude: number,
    clearance: number,
    to: Vector3 | null,
    /** Height of a point over the ground below it. */
    over: (p: Vector3) => number = () => Infinity,
  ) {
    const points: { at: Vector3; face: Quaternion | null; speed: number }[] = [];
    const flat = craft.forward.addScaledVector(up, -craft.forward.dot(up));
    if (flat.lengthSq() < 0.01) flat.copy(craft.up).addScaledVector(up, -craft.up.dot(up));
    const face = lookAlong(flat.normalize(), up);
    if (to) {
      const above = to.clone().addScaledVector(up, 90);
      // Look along the way and fly higher by as much as the worst ridge asks for.
      let raise = 0;
      for (let i = 0; i < 48; i++)
        raise = Math.max(raise, 110 - over(craft.pos.clone().lerp(above, i / 50)));
      if (raise > 110 - Math.min(110, altitude) + 1) {
        points.push(
          { at: craft.pos.clone().addScaledVector(up, raise), face: null, speed: 160 },
          { at: above.clone().addScaledVector(up, raise), face: null, speed: 260 },
        );
      }
      points.push(
        { at: above, face: null, speed: points.length ? 120 : 260 },
        { at: to.clone().addScaledVector(up, clearance), face, speed: 24 },
      );
    } else
      points.push({
        at: craft.pos.clone().addScaledVector(up, clearance - altitude),
        face,
        speed: clamp(altitude / 6, 12, 160),
      });
    return new Autoland(points, craft, up);
  }

  private heading(craft: Craft): Quaternion {
    const way = craft.vel.clone().normalize();
    const { up } = this;
    if (!up) return lookAlong(way, craft.up);
    // Going nearly straight up or down, keep the nose toward the next point and rise level.
    const steep = way.dot(up);
    if (Math.abs(steep) > 0.6) {
      way.copy(this.points[this.points.length - 1]!.at).sub(craft.pos);
      way.addScaledVector(up, -way.dot(up));
      if (way.length() < 60) way.copy(craft.forward).addScaledVector(up, -craft.forward.dot(up));
      way
        .normalize()
        .addScaledVector(up, clamp(steep, -0.3, 0.3))
        .normalize();
    }
    return lookAlong(way, up);
  }

  /** Flies the craft; true once the last point is reached. */
  step(craft: Craft, dt: number): boolean {
    const p = this.points[this.leg]!;
    const last = this.leg === this.points.length - 1;
    const rel = p.at.clone().sub(craft.pos);
    const d = rel.length();
    const next = this.points[this.leg + 1];
    const exit = next ? Math.min(next.speed, p.speed) : 1.6;
    const want = Math.min(p.speed, exit + d * 0.55);
    // Arriving on boost brakes hard first instead of losing the speed in one frame.
    this.speed += clamp(want - this.speed, -Math.max(140, this.speed * 1.6) * dt, 60 * dt);
    const dir = rel.multiplyScalar(1 / Math.max(d, 1e-6));
    const v = dir.multiplyScalar(this.speed);
    craft.vel.lerp(v, damp(last ? 5 : 2.6, dt));
    craft.pos.addScaledVector(craft.vel, dt);
    const face = p.face && d < 420 ? p.face : this.heading(craft);
    craft.rot.slerp(face, damp(1.5, dt));
    craft.rate.set(0, 0, 0);
    craft.thrust += (saturate(this.speed / 260) * 0.6 - craft.thrust) * damp(3, dt);
    craft.hover += ((this.speed < 60 ? 0.7 : 0.2) - craft.hover) * damp(3, dt);
    craft.boosting *= 1 - damp(4, dt);
    const near = last ? 0.35 : Math.max(8, this.speed * 0.35);
    if (d < near) {
      this.leg++;
      if (last) return true;
    }
    return false;
  }
}
