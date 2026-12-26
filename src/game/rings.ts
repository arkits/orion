import { Quaternion, Vector3 } from 'three';
import { clamp } from '../core/math.ts';
import { lookAlong } from './combat.ts';
import type { Game } from './game.ts';
import type { Prop } from './scenery.ts';

/** Radius of a gate's opening at scale one, in metres. */
const OPENING = 32;
/** Seconds added for a gate flown past. */
export const MISS = 3;

export interface Gate {
  at: Vector3;
  rot: Quaternion;
  state: 'ahead' | 'hit' | 'missed';
  prop: Prop;
}

/** Whether a move from `a` to `b` crossed a gate's plane, and how far from its middle. */
export function crossing(a: Vector3, b: Vector3, at: Vector3, rot: Quaternion): number | null {
  const normal = new Vector3(0, 0, -1).applyQuaternion(rot);
  const da = a.clone().sub(at).dot(normal);
  const db = b.clone().sub(at).dot(normal);
  if (da > 0 || db <= 0) return null;
  const t = da / (da - db);
  return a.clone().lerp(b, t).distanceTo(at);
}

/** A winding line of points for gates, never turning more sharply than a ship can. */
export function winding(from: Vector3, dir: Vector3, up: Vector3, n: number): Vector3[] {
  const out: Vector3[] = [];
  const at = from.clone();
  const way = dir.clone().normalize();
  const side = new Vector3().crossVectors(way, up).normalize();
  let yaw = 0;
  let pitch = 0;
  for (let i = 0; i < n; i++) {
    out.push(at.clone());
    yaw = clamp(yaw + (Math.random() - 0.5) * 1.1, -0.42, 0.42);
    pitch = clamp(pitch + (Math.random() - 0.5) * 0.9, -0.32, 0.32);
    way.applyAxisAngle(up, yaw).applyAxisAngle(side, pitch).normalize();
    at.addScaledVector(way, 1900 + Math.random() * 800);
  }
  return out;
}

/** A timed run through a line of gates. */
export class RingRun {
  readonly gates: Gate[] = [];
  next = 0;
  /** Seconds since the first gate, penalties included; it starts there. */
  clock = 0;
  missed = 0;
  /** Gates taken since the last one missed. */
  streak = 0;
  readonly length: number;
  /** The clock as each gate was passed. */
  readonly splits: number[] = [];
  private readonly last = new Vector3();

  constructor(
    private readonly g: Game,
    points: Vector3[],
    up: (at: Vector3) => Vector3,
    private readonly size = 2,
  ) {
    const { models, scenery } = g;
    let length = 0;
    points.forEach((at, i) => {
      const a = points[Math.max(0, i - 1)]!;
      const b = points[Math.min(points.length - 1, i + 1)]!;
      if (i) length += at.distanceTo(a);
      const rot = lookAlong(b.clone().sub(a).normalize(), up(at));
      const prop = scenery.add(models.part('frontier', 'gate'), at, {
        far: models.part('frontier', 'gate_lod'),
        rot,
        scale: size,
      });
      this.gates.push({ at, rot, state: 'ahead', prop });
    });
    this.length = length;
    this.last.copy(g.craft.pos);
    this.light();
  }

  get done(): boolean {
    return this.next >= this.gates.length;
  }
  get hits(): number {
    return this.gates.filter((x) => x.state === 'hit').length;
  }

  update(dt: number): void {
    if (this.done) return;
    const { g } = this;
    const c = g.craft;
    if (this.next > 0) this.clock += dt;
    const gate = this.gates[this.next]!;
    const off = crossing(this.last, c.pos, gate.at, gate.rot);
    this.last.copy(c.pos);
    const normal = new Vector3(0, 0, -1).applyQuaternion(gate.rot);
    const past = c.pos.clone().sub(gate.at).dot(normal);
    const hit = off !== null && off < OPENING * this.size;
    // The first gate starts the clock, so it cannot be skipped.
    if (!hit && (this.next === 0 || past < 60 || past > 4000)) return;
    gate.state = hit ? 'hit' : 'missed';
    if (hit) {
      this.streak++;
      c.boostCharge = Math.min(1, c.boostCharge + 0.35);
      c.boostSpent = false;
      g.audio.play('confirm', 0.9);
      g.fx.puff('ring', gate.at, new Vector3(), 40, 0.7, [0.8, 1, 0.3], 5, 1.6);
    } else {
      this.missed++;
      this.streak = 0;
      this.clock += MISS;
      g.audio.play('deny', 0.8);
      g.notice(`Gate missed: +${MISS} s`, 'warn', 2);
    }
    this.next++;
    this.splits.push(this.clock);
    this.light();
  }

  /** Back to the start, with every gate lit again. */
  rewind(): void {
    this.next = this.clock = this.missed = this.streak = this.splits.length = 0;
    for (const gate of this.gates) gate.state = 'ahead';
    this.last.copy(this.g.craft.pos);
    this.light();
  }

  /** The next gate burns bright, the one after it less, and those behind go out. */
  private light(): void {
    this.gates.forEach((gate, i) => {
      const k = i - this.next;
      const gain = k < 0 ? 0.04 : k === 0 ? 2.6 : k === 1 ? 0.8 : 0.35;
      for (const glow of gate.prop.glow) {
        glow.gain = gain;
        glow.material.emissive.set(
          k < 0 ? (gate.state === 'hit' ? '#d4ff3a' : '#ff3b22') : k === 0 ? '#d4ff3a' : '#7fd8ff',
        );
      }
    });
  }

  beacons(): { at: Vector3; name: string; tone: 'go' | 'dim'; bare: boolean }[] {
    return this.gates.slice(this.next, this.next + 2).map((gate, i) => ({
      at: gate.at,
      name: i ? '' : `${this.next + 1} of ${this.gates.length}`,
      tone: i ? 'dim' : 'go',
      // The gate shows itself, so its number would only be in the way.
      bare: this.next > 0,
    }));
  }

  clear(): void {
    for (const gate of this.gates) this.g.scenery.remove(gate.prop);
  }
}

export const formatClock = (s: number): string =>
  `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
