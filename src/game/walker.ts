import { Quaternion, Vector3 } from 'three';
import { clamp, damp, saturate } from '../core/math.ts';
import type { WalkArea } from './assets.ts';
import type { Craft } from './craft.ts';
import type { Ground, Places } from './places.ts';

const EYE = 1.68;

/** Floor height of a walk area at a point, or null outside it. */
export function floorAt(a: WalkArea, x: number, z: number, slack = 0): number | null {
  if (x < a.min[0] - slack || x > a.max[0] + slack || z < a.min[1] - slack || z > a.max[1] + slack)
    return null;
  if (typeof a.floor === 'number') return a.floor;
  const [lo, hi] = a.floor;
  const t =
    a.axis === 'x'
      ? (x - a.min[0]) / (a.max[0] - a.min[0])
      : (z - a.min[1]) / (a.max[1] - a.min[1]);
  return lo + (hi - lo) * saturate(t);
}

/** The pilot on foot, inside a ship or out in the open. */
export class Walker {
  /** Inside: feet in ship space. Outside: feet in system space. */
  readonly feet = new Vector3();
  readonly vel = new Vector3();
  inside = true;
  yaw = 0;
  pitch = 0;
  /** Frame the yaw is measured in when outside. */
  private readonly frame = new Quaternion();
  grounded = true;
  fuel = 1;
  /** Head bob phase and strength. */
  stride = 0;
  bob = 0;
  stepped = false;
  jetting = false;

  enterShip(at: Vector3, yaw: number): void {
    this.inside = true;
    this.feet.copy(at);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
  }

  private areaFloor(areas: WalkArea[], x: number, z: number, y: number): number | null {
    let best: number | null = null;
    for (const a of areas) {
      const f = floorAt(a, x, z);
      if (f === null || Math.abs(f - y) > 0.75) continue;
      if (best === null || Math.abs(f - y) < Math.abs(best - y)) best = f;
    }
    return best;
  }

  look(dx: number, dy: number): void {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - dy, -1.5, 1.5);
  }

  /** Walks inside the ship. Returns true on stepping off an open ramp. */
  stepInside(ship: Craft, fwd: number, side: number, run: boolean, dt: number): boolean {
    const areas = ship.model.sidecar.walk;
    const speed = run ? 4.2 : 2.3;
    const want = new Vector3(side, 0, -fwd);
    if (want.lengthSq() > 1) want.normalize();
    want.multiplyScalar(speed).applyAxisAngle(new Vector3(0, 1, 0), this.yaw);
    this.vel.lerp(want, damp(11, dt));
    this.vel.y = 0;
    const rampShut = ship.model.ramp < 0.9;
    const ok = (x: number, z: number) => {
      const f = this.areaFloor(areas, x, z, this.feet.y);
      if (f === null) return null;
      if (rampShut) {
        const ramp = areas.find((a) => a.id === 'ramp')!;
        if (z > ramp.min[1] + 0.35 && floorAt(ramp, x, z) !== null) return null;
      }
      for (const d of ship.model.doors)
        if (d.open < 0.6 && Math.abs(z - d.pos.z) < 0.25 && Math.abs(x - d.pos.x) < 1.2)
          return null;
      return f;
    };
    let nx = this.feet.x + this.vel.x * dt;
    let nz = this.feet.z + this.vel.z * dt;
    let floor = ok(nx, nz);
    const foot = areas.find((a) => a.id === 'ramp')!;
    if (floor === null && !rampShut && nz > foot.max[1] && Math.abs(nx) < foot.max[0] + 0.2)
      return true;
    if (floor === null && want.lengthSq() > 0.5) {
      // Walking into a door frame slides round it instead of stopping dead.
      const along = Math.abs(want.z) > Math.abs(want.x);
      const reach = 0.12 * Math.sign(along ? want.z : want.x);
      for (let k = 1; k <= 7; k++) {
        const side = [k * 0.12, -k * 0.12].find((s) =>
          along
            ? ok(this.feet.x + s, this.feet.z + reach) !== null
            : ok(this.feet.x + reach, this.feet.z + s) !== null,
        );
        if (side === undefined) continue;
        const slide = Math.sign(side) * Math.min(Math.abs(side), dt * speed * 0.8);
        const sx = this.feet.x + (along ? slide : 0);
        const sz = this.feet.z + (along ? 0 : slide);
        if (ok(sx, sz) !== null) {
          nx += sx - this.feet.x;
          nz += sz - this.feet.z;
          this.feet.set(sx, this.feet.y, sz);
        }
        break;
      }
      floor = ok(nx, nz);
    }
    if (floor !== null) this.feet.set(nx, this.feet.y, nz);
    else if ((floor = ok(nx, this.feet.z)) !== null) this.feet.x = nx;
    else if ((floor = ok(this.feet.x, nz)) !== null) this.feet.z = nz;
    if (floor !== null) this.feet.y += (floor - this.feet.y) * damp(16, dt);
    else this.vel.multiplyScalar(0.3);
    this.walkBob(dt);
    return false;
  }

  /** Puts the walker on the ground outside, facing the way they were. */
  stepOut(ship: Craft, ground: Ground): void {
    const at = ship.toWorld(this.feet.clone());
    const dir = new Vector3(0, 0, -1)
      .applyAxisAngle(new Vector3(0, 1, 0), this.yaw)
      .applyQuaternion(ship.rot);
    this.goOutside(at, dir, ground);
  }

  goOutside(at: Vector3, dir: Vector3, ground: Ground): void {
    this.inside = false;
    this.feet.copy(at);
    this.vel.set(0, 0, 0);
    this.frame.setFromUnitVectors(new Vector3(0, 1, 0), ground.up);
    const l = dir.clone().applyQuaternion(this.frame.clone().invert());
    this.yaw = Math.atan2(-l.x, -l.z);
    this.grounded = false;
  }

  /** Walks on terrain or a deck. */
  stepOutside(
    places: Places,
    ship: Craft,
    ground: Ground,
    gravity: number,
    fwd: number,
    side: number,
    run: boolean,
    jump: boolean,
    dt: number,
  ): 'ramp' | null {
    // Carry the heading along as "up" turns with the ground.
    const up = ground.up;
    const oldUp = new Vector3(0, 1, 0).applyQuaternion(this.frame);
    this.frame.premultiply(new Quaternion().setFromUnitVectors(oldUp, up)).normalize();

    const speed = run ? 6.4 : 3;
    const want = new Vector3(side, 0, -fwd);
    if (want.lengthSq() > 1) want.normalize();
    want
      .multiplyScalar(speed)
      .applyAxisAngle(new Vector3(0, 1, 0), this.yaw)
      .applyQuaternion(this.frame);
    const vy = this.vel.dot(up);
    const flat = this.vel.clone().addScaledVector(up, -vy);
    flat.lerp(want, damp(this.grounded ? 10 : 2.2, dt));
    let rise = vy - gravity * dt;
    this.jetting = false;
    if (jump && this.grounded) {
      rise = Math.min(4.4, 2.2 + gravity * 0.24);
      this.grounded = false;
    } else if (jump && this.fuel > 0) {
      rise += (gravity + 7) * dt;
      rise = Math.min(rise, 9);
      this.fuel = Math.max(0, this.fuel - dt * 0.34);
      this.jetting = true;
    } else this.fuel = Math.min(1, this.fuel + dt * (this.grounded ? 0.5 : 0.08));
    this.vel.copy(flat).addScaledVector(up, rise);
    this.feet.addScaledVector(this.vel, dt);

    const body = this.feet.clone().addScaledVector(up, 0.9);
    const push = places.collide(body, 0.42);
    if (push) this.feet.add(push.addScaledVector(up, -push.dot(up)));
    // The ship itself: keep out of the hull unless walking up the ramp.
    const local = this.feet.clone().sub(ship.pos).applyQuaternion(ship.rot.clone().invert());
    const ramp = ship.model.sidecar.walk.find((a) => a.id === 'ramp')!;
    const toShip = -this.vel.clone().applyQuaternion(ship.rot.clone().invert()).z;
    if (
      ship.model.ramp > 0.9 &&
      toShip > 0.5 &&
      Math.abs(local.x) < ramp.max[0] + 0.5 &&
      local.z < ramp.max[1] + 0.35 &&
      local.z > ramp.max[1] - 1.2 &&
      Math.abs(local.y - ship.model.sidecar.groundY) < 2.4
    ) {
      const heading = new Vector3(0, 0, -1)
        .applyAxisAngle(new Vector3(0, 1, 0), this.yaw)
        .applyQuaternion(this.frame)
        .applyQuaternion(ship.rot.clone().invert());
      this.inside = true;
      this.yaw = Math.atan2(-heading.x, -heading.z);
      this.feet.set(
        clamp(local.x, ramp.min[0] + 0.05, ramp.max[0] - 0.05),
        ship.model.sidecar.groundY,
        ramp.max[1] - 0.25,
      );
      this.feet.y = floorAt(ramp, this.feet.x, this.feet.z) ?? this.feet.y;
      this.vel.set(0, 0, 0);
      return 'ramp';
    }
    const now = places.ground(this.feet);
    if (now) {
      if (now.altitude <= 0.02 || (this.grounded && now.altitude < 0.4 && rise <= 0)) {
        this.feet.addScaledVector(now.up, -now.altitude);
        const v = this.vel.dot(now.up);
        if (v < 0) this.vel.addScaledVector(now.up, -v);
        this.grounded = true;
      } else this.grounded = false;
    }
    if (this.grounded) this.walkBob(dt);
    else this.bob *= 1 - damp(6, dt);
    return null;
  }

  private walkBob(dt: number): void {
    const v = this.vel.length();
    this.stepped = false;
    if (v > 0.5) {
      const before = Math.floor(this.stride / Math.PI);
      this.stride += dt * (3.4 + v * 1.5);
      if (Math.floor(this.stride / Math.PI) !== before) this.stepped = true;
    }
    this.bob += (clamp(v / 4, 0, 1) - this.bob) * damp(8, dt);
  }

  /** Eye position in system space and view rotation. */
  view(ship: Craft, eye: Vector3, rot: Quaternion): void {
    const y = EYE + Math.abs(Math.sin(this.stride)) * 0.045 * this.bob - 0.02 * this.bob;
    const look = new Quaternion()
      .setFromAxisAngle(new Vector3(0, 1, 0), this.yaw)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), this.pitch));
    if (this.inside) {
      ship.toWorld(eye.copy(this.feet).add(new Vector3(0, y, 0)));
      rot.copy(ship.rot).multiply(look);
    } else {
      eye.set(0, y, 0).applyQuaternion(this.frame).add(this.feet);
      rot.copy(this.frame).multiply(look);
    }
  }
}
