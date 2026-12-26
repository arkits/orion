import { Quaternion, Vector3 } from 'three';
import { approach, clamp, damp } from '../core/math.ts';
import type { Ground } from './places.ts';
import type { ShipModel } from './ship-model.ts';

export interface Performance {
  speed: number;
  boost: number;
  accel: number;
  strafe: number;
  turn: readonly [number, number, number];
  agility: number;
}

export interface Controls {
  /** -1..1 each: nose up, nose left, roll left. */
  pitch: number;
  yaw: number;
  roll: number;
  /** -1..1 sideways and vertical thrust. */
  x: number;
  y: number;
  /** -0.3..1 share of top speed, or of forward thrust when decoupled. */
  throttle: number;
  boost: boolean;
  decoupled: boolean;
  cruise: boolean;
}

export const idleControls = (): Controls => ({
  pitch: 0,
  yaw: 0,
  roll: 0,
  x: 0,
  y: 0,
  throttle: 0,
  boost: false,
  decoupled: false,
  cruise: false,
});

/** Seconds of boost in a full reserve, and seconds to fill it again. */
const BOOST_LASTS = 9;
const BOOST_FILLS = 7;
/** Reserve a new burst needs, so a nearly empty one does not cough. */
const BOOST_START = 0.15;

const tmp = new Vector3();
const tmp2 = new Vector3();
const tmp3 = new Vector3();
const dq = new Quaternion();
const axis = new Vector3();
/** How far a turn drags the flight path along, as a share of how nimble the ship is. */
const CARVE = 0.17;

/** The flying part of any ship: position, motion, shields and hull. */
export class Craft {
  readonly pos = new Vector3();
  readonly rot = new Quaternion();
  readonly vel = new Vector3();
  /** Body rates in rad/s: pitch, yaw, roll. */
  readonly rate = new Vector3();
  hull: number;
  shield: number;
  /** Seconds since the last hit, which hold back the shield. */
  quiet = 99;
  heat = 0;
  overheated = false;
  boostCharge = 1;
  /** Boost is burning right now. */
  boostOn = false;
  /** The reserve ran dry with the key held; let go before the next burst. */
  boostSpent = false;
  /** Coming off cruise and still far too fast to steer. */
  shedding = false;
  /** Push felt in the seat, in ship axes and m/s2, smoothed. */
  readonly felt = new Vector3();
  /** Shown thrust, 0..1. */
  thrust = 0;
  hover = 0;
  boosting = 0;
  cruiseSpeed = 0;
  cruising = false;
  landed: Ground | null = null;
  dead = false;
  /** Share of the turning help this ship gets; other pilots have less than the player. */
  carving = 1;

  constructor(
    readonly model: ShipModel,
    readonly perf: Performance,
    public maxHull: number,
    public maxShield: number,
    public recharge: number,
  ) {
    this.hull = maxHull;
    this.shield = maxShield;
  }

  get forward(): Vector3 {
    return new Vector3(0, 0, -1).applyQuaternion(this.rot);
  }
  get up(): Vector3 {
    return new Vector3(0, 1, 0).applyQuaternion(this.rot);
  }
  get radius(): number {
    return this.model.radius;
  }

  toWorld(local: Vector3): Vector3 {
    return local.applyQuaternion(this.rot).add(this.pos);
  }

  /** Takes damage; returns true when it came through the shield. */
  hit(amount: number): boolean {
    this.quiet = 0;
    const absorbed = Math.min(this.shield, amount);
    this.shield -= absorbed;
    const rest = amount - absorbed;
    if (rest <= 0) return false;
    this.hull = Math.max(0, this.hull - rest);
    return true;
  }

  /**
   * Swings the velocity towards where it is wanted, keeping its length. Side
   * thrust alone takes a boosting ship tens of kilometres to turn round.
   */
  private carve(want: Vector3, dt: number): void {
    if (want.lengthSq() < 100 || this.vel.lengthSq() < 100) return;
    const angle = this.vel.angleTo(want);
    // Flying backwards is braking, not turning.
    if (angle < 1e-4 || angle > 2) return;
    axis.crossVectors(this.vel, want).normalize();
    this.vel.applyAxisAngle(axis, Math.min(angle, this.perf.agility * CARVE * this.carving * dt));
  }

  /** `limit` is the cruise ceiling for this place, `gravity` in m/s2 along `down`. */
  step(c: Controls, dt: number, limit: number, gravity: number, down: Vector3, air: number): void {
    this.quiet += dt;
    if (this.quiet > 4) this.shield = Math.min(this.maxShield, this.shield + this.recharge * dt);
    this.heat = Math.max(0, this.heat - dt * (this.overheated ? 0.42 : 0.3));
    if (this.heat <= 0.02) this.overheated = false;

    const { perf } = this;
    const [tp, ty, tr] = perf.turn;
    const slow = c.cruise ? 0.6 : 1;
    const k = damp(perf.agility * (c.cruise ? 0.7 : 1), dt);
    this.rate.x += (c.pitch * tp * slow - this.rate.x) * k;
    this.rate.y += (c.yaw * ty * slow - this.rate.y) * k;
    this.rate.z += (c.roll * tr - this.rate.z) * k;
    const w = tmp.copy(this.rate).multiplyScalar(dt);
    const angle = w.length();
    if (angle > 1e-7) {
      dq.setFromAxisAngle(w.divideScalar(angle), angle);
      this.rot.multiply(dq).normalize();
    }
    const fwd = this.forward;

    this.cruising = c.cruise;
    if (c.cruise) {
      this.shedding = true;
      this.boostOn = false;
      if (!c.boost) this.boostSpent = false;
      this.felt.multiplyScalar(Math.exp(-3 * dt));
      const want = Math.max(0, c.throttle) * limit;
      // Slowing down has to win against a planet coming up fast.
      const rate = want < this.cruiseSpeed ? 2.6 : 0.75;
      this.cruiseSpeed += (want - this.cruiseSpeed) * damp(rate, dt);
      if (this.cruiseSpeed < perf.speed && want > perf.speed)
        this.cruiseSpeed = Math.min(want, this.cruiseSpeed + perf.accel * 3 * dt);
      this.vel.lerp(tmp.copy(fwd).multiplyScalar(this.cruiseSpeed), damp(3.2, dt));
      this.thrust += (0.35 + 0.65 * Math.max(0, c.throttle) - this.thrust) * damp(4, dt);
      this.boosting += (0.6 - this.boosting) * damp(3, dt);
      this.hover += (0 - this.hover) * damp(5, dt);
      this.boostCharge = Math.min(1, this.boostCharge + dt * 0.16);
      return;
    }
    this.cruiseSpeed = Math.max(0, this.vel.dot(fwd));

    const boost = this.burn(c.boost && c.throttle >= 0, c.boost, dt);
    // Quick to bite, slower to let go.
    this.boosting += ((boost ? 1 : 0) - this.boosting) * damp(boost ? 7 : 2.2, dt);
    const speed = this.vel.length();
    const top = boost ? perf.boost : perf.speed;
    // Dropping out of cruise sheds speed far faster than engines could, all the way down to
    // something a pilot can fly, or the ground arrives first.
    if (this.shedding) {
      if (speed > top * 1.05) this.vel.multiplyScalar(Math.max(top / speed, Math.exp(-2.6 * dt)));
      else this.shedding = false;
    }
    const before = tmp3.copy(this.vel);

    // The first moment of a boost kicks hardest.
    const accel = perf.accel * (boost ? 2.8 + 1.8 * (1 - this.boosting) : 1);
    if (c.decoupled) {
      tmp.set(
        c.x * perf.strafe,
        c.y * perf.strafe,
        -Math.max(-0.5, boost ? 1 : c.throttle) * accel,
      );
      this.vel.addScaledVector(tmp.applyQuaternion(this.rot), dt);
      this.vel.addScaledVector(down, gravity * dt);
      if (this.vel.length() > perf.boost) this.vel.setLength(perf.boost);
      this.thrust += (clamp(boost ? 1 : Math.abs(c.throttle), 0, 1) - this.thrust) * damp(7, dt);
      this.hover += (Math.min(1, Math.abs(c.y) + Math.abs(c.x)) - this.hover) * damp(7, dt);
    } else {
      const side = perf.speed * 0.55;
      tmp.set(c.x * side, c.y * side, -(boost ? 1 : c.throttle) * top).applyQuaternion(this.rot);
      this.carve(tmp, dt);
      tmp.sub(this.vel).applyQuaternion(dq.copy(this.rot).invert());
      const push = accel * dt;
      const strafe = perf.strafe * (boost ? 1.6 : 1.25) * dt;
      tmp2.set(
        clamp(tmp.x, -strafe, strafe),
        clamp(tmp.y, -strafe, strafe),
        clamp(tmp.z, -push, push),
      );
      const forwardShare = clamp(-tmp2.z / (perf.accel * dt), 0, 1);
      const idle = clamp(Math.abs(c.throttle), 0, 1) * 0.55;
      this.thrust += (Math.max(forwardShare, idle, boost ? 1 : 0) - this.thrust) * damp(8, dt);
      const lift = clamp((Math.abs(tmp2.x) + Math.abs(tmp2.y)) / strafe, 0, 1);
      const hold = gravity > 0.5 ? clamp(gravity / 14, 0.2, 0.7) * (speed < 120 ? 1 : 0.3) : 0;
      this.hover += (Math.max(lift, hold) - this.hover) * damp(8, dt);
      this.vel.add(tmp2.applyQuaternion(this.rot));
    }
    if (dt > 0) {
      before.sub(this.vel).multiplyScalar(-1 / dt);
      before.applyQuaternion(dq.copy(this.rot).invert());
      this.felt.lerp(before, damp(7, dt));
    }
    if (air > 0.02) {
      // Thick air trims anything above boost speed.
      const over = Math.max(0, this.vel.length() - perf.boost);
      if (over > 0) this.vel.setLength(this.vel.length() - over * damp(air * 0.8, dt));
    }
  }

  /** Spends or refills the boost reserve; true while it burns. */
  private burn(want: boolean, held: boolean, dt: number): boolean {
    if (!held) this.boostSpent = false;
    if (this.boostOn) this.boostOn = want && this.boostCharge > 0;
    else this.boostOn = want && !this.boostSpent && this.boostCharge >= BOOST_START;
    this.boostCharge = clamp(
      this.boostCharge + (this.boostOn ? -dt / BOOST_LASTS : dt / BOOST_FILLS),
      0,
      1,
    );
    if (this.boostOn && this.boostCharge === 0) this.boostSpent = true;
    return this.boostOn;
  }

  /** Eases a landed ship upright on its gear. */
  settle(g: Ground, clearance: number, dt: number): void {
    const up = this.up;
    dq.setFromUnitVectors(up, g.normal);
    const target = dq.multiply(this.rot);
    this.rot.slerp(target, damp(6, dt)).normalize();
    this.pos.addScaledVector(g.up, approach(0, clearance - g.altitude, dt * 3));
    this.vel.set(0, 0, 0);
    this.rate.set(0, 0, 0);
    this.felt.multiplyScalar(Math.exp(-6 * dt));
    this.shedding = false;
    this.boostOn = this.boostSpent = false;
    this.boostCharge = Math.min(1, this.boostCharge + dt / BOOST_FILLS);
    this.thrust += (0 - this.thrust) * damp(4, dt);
    this.hover += (0 - this.hover) * damp(3, dt);
    this.boosting += (0 - this.boosting) * damp(5, dt);
    this.cruiseSpeed = 0;
  }
}

/**
 * Steering toward a direction. Returns stick deflections for a ship at `rot`,
 * rolling so the turn is mostly pitch when `bank` is set.
 */
export function steer(
  rot: Quaternion,
  rate: Vector3,
  dir: Vector3,
  gain: number,
  bank: Vector3 | null,
): { pitch: number; yaw: number; roll: number } {
  const l = tmp.copy(dir).applyQuaternion(dq.copy(rot).invert());
  const yaw = Math.atan2(-l.x, -l.z);
  const pitch = Math.atan2(l.y, Math.hypot(l.x, l.z));
  let roll = 0;
  if (bank) {
    const b = tmp2.copy(bank).applyQuaternion(dq);
    roll = clamp(Math.atan2(-b.x, b.y) * 1.4 - rate.z * 0.25, -1, 1);
  }
  return {
    pitch: clamp(pitch * gain - rate.x * 0.3, -1, 1),
    yaw: clamp(yaw * gain - rate.y * 0.3, -1, 1),
    roll,
  };
}
