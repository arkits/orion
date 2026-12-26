import { clamp, saturate, smoothstep } from '../core/math.ts';
import { noise3 } from '../core/noise.ts';
import { Rng } from '../core/rng.ts';
import type { CourseSpec, CutParams } from '../galaxy/types.ts';

type Vec = [number, number, number];

/** Metres between the points of a line. */
const STEP = 110;
/** Metres over which a passage sinks from open ground to full depth. */
const RAMP = 1100;
/** Metres of banked-up ground outside the rim where the land would otherwise fall away. */
const BANK = 620;
/** Points covered by one bounding sphere. */
const GROUP = 12;

const SHAPE = {
  canyon: { half: 82, wall: 78, depth: 235, heave: 20 },
  cave: { half: 66, wall: 42, depth: 158, heave: 13 },
} as const;

/** Points of the line on the unit sphere. It winds about its heading and never crosses itself. */
export function courseLine(spec: CourseSpec, radius: number): number[] {
  const rng = new Rng(spec.seed);
  const canyon = spec.kind === 'canyon';
  // Swing in radians, and metres per swing. Together they keep every bend flyable.
  const swings = (
    canyon
      ? [
          [0.78, 5400],
          [0.3, 2700],
        ]
      : [
          [0.62, 6200],
          [0.17, 2900],
        ]
  ).map(([size, length]) => ({
    size: size!,
    k: (Math.PI * 2) / (length! * rng.range(0.92, 1.1)),
    phase: rng.range(0, Math.PI * 2),
  }));
  const calm = rng.range(0, Math.PI * 2);
  const [x, y, z] = spec.dir;
  let dir: Vec = [x, y, z];
  // North on the sphere, turned to the heading.
  const east = unit([z, 0, -x]);
  const north = cross(dir, east);
  let way = unit(add(scale(north, Math.cos(spec.heading)), scale(east, Math.sin(spec.heading))));
  const out: number[] = [];
  const angle = STEP / radius;
  const n = Math.round(spec.length / STEP) + 1;
  let before = 0;
  for (let i = 0; i < n; i++) {
    out.push(...dir);
    const s = i * STEP;
    // Tight stretches and open ones take turns.
    const mood =
      (0.55 + 0.45 * Math.sin(s / 2600 + calm)) *
      // Straight for the first stretch, so a run can be lined up from outside.
      smoothstep(500, 2400, s);
    let turn = 0;
    for (const w of swings) turn += w.size * mood * Math.sin(s * w.k + w.phase);
    way = rotate(way, dir, before - turn);
    before = turn;
    const axis = cross(dir, way);
    dir = unit(rotate(dir, axis, angle));
    way = unit(rotate(way, axis, angle));
  }
  return out;
}

/** Works out how deep the passage runs, given the ground it is cut into. */
export function carveCourse(
  spec: CourseSpec,
  radius: number,
  ground: (x: number, y: number, z: number) => number,
  sea: boolean,
): CutParams {
  const dirs = courseLine(spec, radius);
  const n = dirs.length / 3;
  const shape = SHAPE[spec.kind];
  const rng = new Rng(spec.seed ^ 0x5bd1e995);
  const land: number[] = [];
  for (let i = 0; i < n; i++) land.push(ground(dirs[i * 3]!, dirs[i * 3 + 1]!, dirs[i * 3 + 2]!));
  // The floor follows the lie of the land and ignores its bumps.
  const reach = 14;
  const level = land.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let k = -reach; k <= reach; k++) {
      const w = Math.exp(-((k / 6.5) ** 2));
      sum += land[clamp(i + k, 0, n - 1)]! * w;
      weight += w;
    }
    return sum / weight;
  });
  const steepest = STEP * 0.11;
  for (let i = 1; i < n; i++)
    level[i] = clamp(level[i]!, level[i - 1]! - steepest, level[i - 1]! + steepest);
  const phase = rng.range(0, 6.28);
  const depth: number[] = [];
  const floor = level.map((h, i) => {
    const s = i * STEP;
    const deep = smoothstep(0, RAMP, s) * smoothstep(0, RAMP, (n - 1) * STEP - s);
    depth.push(shape.depth * deep);
    const f = h - shape.depth * deep + shape.heave * deep * Math.sin(s / 330 + phase);
    return sea ? Math.max(5, f) : f;
  });
  const roofs: CutParams['roofs'] = [];
  if (spec.kind === 'cave') {
    // Roofed from where it is deep enough, with holes where the roof has fallen in.
    const first = RAMP / STEP + 0.5;
    const last = n - 1 - first;
    let from = first;
    while (from < last - 6) {
      const to = Math.min(last, from + rng.range(17, 27));
      const end = last - to < 9 ? last : to;
      roofs.push([from, end]);
      from = end + rng.range(1.5, 2.5);
    }
  }
  return {
    kind: spec.kind,
    seed: spec.seed,
    dirs,
    floor,
    depth,
    step: STEP,
    half: shape.half,
    wall: shape.wall,
    roofs,
    ice: spec.ice,
  };
}

/** Where a point lies along a passage. */
export interface Along {
  /** Points along the line, with a fraction. */
  u: number;
  /** Metres to the side, positive to the right of travel. */
  side: number;
  floor: number;
  depth: number;
}

/** One passage, ready to answer questions about the ground around it. */
export class Cut {
  readonly count: number;
  private readonly groups: { x: number; y: number; z: number; r2: number; from: number }[] = [];
  private readonly all: { x: number; y: number; z: number; r2: number };
  /** Distances from the line past which nothing changes. */
  private readonly reach: number;
  private readonly o: Along = { u: 0, side: 0, floor: 0, depth: 0 };
  private readonly jog: number;

  constructor(
    readonly p: CutParams,
    readonly radius: number,
  ) {
    const { dirs } = p;
    this.count = dirs.length / 3;
    this.jog = (p.seed % 977) + 0.37;
    this.reach = p.half * 1.4 + p.wall + BANK;
    const sphere = (a: number, b: number) => {
      const m = Math.floor((a + b) / 2) * 3;
      const [x, y, z] = [dirs[m]!, dirs[m + 1]!, dirs[m + 2]!];
      let r = 0;
      for (let i = a; i <= b; i++)
        r = Math.max(r, Math.hypot(dirs[i * 3]! - x, dirs[i * 3 + 1]! - y, dirs[i * 3 + 2]! - z));
      return { x, y, z, r2: (r + this.reach / radius) ** 2 };
    };
    for (let from = 0; from < this.count - 1; from += GROUP)
      this.groups.push({ ...sphere(from, Math.min(this.count - 1, from + GROUP)), from });
    this.all = sphere(0, this.count - 1);
  }

  /** Finds the nearest place on the line, or null when it is too far off to matter. */
  near(x: number, y: number, z: number): Along | null {
    if (far(this.all, x, y, z)) return null;
    const { dirs } = this.p;
    let best = (this.reach / this.radius) ** 2;
    let at = -1;
    let part = 0;
    for (const g of this.groups) {
      if (far(g, x, y, z)) continue;
      const end = Math.min(this.count - 1, g.from + GROUP);
      for (let i = g.from; i < end; i++) {
        const k = i * 3;
        const ax = dirs[k]!;
        const ay = dirs[k + 1]!;
        const az = dirs[k + 2]!;
        const bx = dirs[k + 3]! - ax;
        const by = dirs[k + 4]! - ay;
        const bz = dirs[k + 5]! - az;
        const px = x - ax;
        const py = y - ay;
        const pz = z - az;
        const t = saturate((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
        const d2 = (px - bx * t) ** 2 + (py - by * t) ** 2 + (pz - bz * t) ** 2;
        if (d2 < best) {
          best = d2;
          at = i;
          part = t;
        }
      }
    }
    if (at < 0) return null;
    const k = at * 3;
    const bx = dirs[k + 3]! - dirs[k]!;
    const by = dirs[k + 4]! - dirs[k + 1]!;
    const bz = dirs[k + 5]! - dirs[k + 2]!;
    // Right of travel: forward x up.
    const right =
      (by * z - bz * y) * (x - dirs[k]!) +
      (bz * x - bx * z) * (y - dirs[k + 1]!) +
      (bx * y - by * x) * (z - dirs[k + 2]!);
    const { o } = this;
    o.u = at + part;
    o.side = Math.sqrt(best) * this.radius * (right < 0 ? -1 : 1);
    o.floor = mix(this.p.floor, at, part);
    o.depth = mix(this.p.depth, at, part);
    return o;
  }

  /** Direction of a place given by its distance along the line and to the side of it. */
  place(u: number, side: number, out: { x: number; y: number; z: number }): void {
    const { dirs } = this.p;
    const i = clamp(Math.floor(u), 0, this.count - 2);
    const t = u - i;
    const c = [0, 1, 2].map((a) => dirs[i * 3 + a]! * (1 - t) + dirs[i * 3 + 3 + a]! * t) as Vec;
    const way = this.way(u);
    const right = unit(cross(way, c));
    const p = unit(add(unit(c), scale(right, side / this.radius)));
    out.x = p[0];
    out.y = p[1];
    out.z = p[2];
  }

  /** The way the line runs, eased between its points. */
  way(u: number): Vec {
    const { dirs } = this.p;
    const i = clamp(Math.floor(u), 0, this.count - 2);
    const at = (k: number): Vec => {
      const a = Math.max(0, k - 1) * 3;
      const b = Math.min(this.count - 1, k + 1) * 3;
      return [dirs[b]! - dirs[a]!, dirs[b + 1]! - dirs[a + 1]!, dirs[b + 2]! - dirs[a + 2]!];
    };
    const t = clamp(u - i, 0, 1);
    return unit(add(scale(unit(at(i)), 1 - t), scale(unit(at(i + 1)), t)));
  }

  floorAt(u: number): number {
    const i = clamp(Math.floor(u), 0, this.count - 2);
    return mix(this.p.floor, i, clamp(u - i, 0, 1));
  }
  depthAt(u: number): number {
    const i = clamp(Math.floor(u), 0, this.count - 2);
    return mix(this.p.depth, i, clamp(u - i, 0, 1));
  }

  /** Metres of rock above the floor at a distance to the side. */
  wall(x: number, y: number, z: number, side: number, depth: number): number {
    const { p } = this;
    const R = this.radius;
    const j = this.jog;
    const d = Math.abs(side);
    const canyon = p.kind === 'canyon';
    const slow = noise3((x * R) / 430 + j, (y * R) / 430, (z * R) / 430);
    const quick = noise3((x * R) / 74, (y * R) / 74 + j, (z * R) / 74);
    const half = p.half * (1 + slow * (canyon ? 0.42 : 0.24)) + quick * (canyon ? 15 : 8);
    const fine = noise3((x * R) / 21, (y * R) / 21, (z * R) / 21 + j);
    if (d < half) {
      // Scree piles up at the foot of the walls.
      const edge = saturate(d / half - 0.62) / 0.38;
      return edge * edge * (canyon ? 15 : 9) + quick * 2.4 + fine * 1.1;
    }
    const width = p.wall * (0.35 + (0.65 * depth) / SHAPE[p.kind].depth);
    const t = (d - half) / width;
    const foot = canyon ? 15 : 9;
    if (t >= 1) return depth + (d - half - width) * 1.7 + fine;
    // Hard beds stand as cliffs and soft ones weather back into ledges.
    const beds = canyon ? 3 : 2;
    const q = t * beds + quick * 0.22;
    const f = q - Math.floor(q);
    const ledge = (Math.floor(q) + smoothstep(0.2, 0.86, f)) / beds;
    return Math.max(foot, foot + (depth - foot) * saturate(ledge * 0.78 + t * 0.22)) + fine * 1.6;
  }

  onWall(x: number, y: number, z: number): boolean {
    const at = this.near(x, y, z);
    if (!at || at.depth < 15) return false;
    const d = Math.abs(at.side);
    return d > this.p.half * 0.72 && d < this.p.half * 1.5 + this.p.wall;
  }

  /** Land beside the passage, banked up wherever it would leave the walls too low. */
  land(natural: number, at: Along): number {
    const d = Math.abs(at.side) - this.p.half - this.p.wall;
    const need = at.floor + at.depth * 0.95 - natural;
    if (need <= 0) return natural;
    return natural + need * (1 - smoothstep(0, BANK, d)) * smoothstep(20, 90, at.depth);
  }

  /** The ground once the passage is cut into it. */
  ground(x: number, y: number, z: number, natural: number): number {
    const at = this.near(x, y, z);
    if (!at) return natural;
    const { side, floor, depth } = at;
    const land = this.land(natural, at);
    if (Math.abs(side) > this.p.half * 1.6 + this.p.wall + 260) return land;
    const cut = Math.min(land, floor + this.wall(x, y, z, side, depth));
    return land + (cut - land) * smoothstep(4, 45, depth);
  }

  /** The ragged end of a roof: how far it runs past its nominal place at one side. */
  private lip(end: number, side: number): number {
    return noise3(side / 34 + end, end * 7.3, this.jog) * 0.34;
  }

  /** Where one roof starts and stops at a given side, in points along the line. */
  roofSpan(index: number, side: number): [number, number] {
    const [a, b] = this.p.roofs[index]!;
    return [a + this.lip(a, side), b + this.lip(b, side)];
  }

  /** Metres from here to the nearest open sky along the passage; 0 when it is overhead. */
  under(u: number, side: number): number {
    const { roofs } = this.p;
    if (Math.abs(side) > this.span) return 0;
    for (let i = 0; i < roofs.length; i++) {
      const roof = roofs[i]!;
      if (u < roof[0] - 1 || u > roof[1] + 1) continue;
      const [a, b] = this.roofSpan(i, side);
      if (u > a && u < b) return Math.min(u - a, b - u) * this.p.step;
    }
    return 0;
  }

  /** Half the width of the vault, which always ends inside the walls. */
  get span(): number {
    return this.p.half * 1.24 + 8 + this.p.wall * 0.8;
  }

  /** Underside of the roof in metres above the floor, for a place to the side of the line. */
  vault(x: number, y: number, z: number, side: number, depth: number): number {
    const R = this.radius;
    const s = Math.min(1, Math.abs(side) / this.span);
    const rough =
      noise3((x * R) / 64, (y * R) / 64, (z * R) / 64 + this.jog) * 10 +
      noise3((x * R) / 19, (y * R) / 19 + this.jog, (z * R) / 19) * 3.4;
    return depth * (0.42 + 0.38 * Math.sqrt(1 - s * s)) + rough;
  }

  /**
   * Light reaching a place at height `h`: from 0.5 up that is direct sun, below it only
   * what the sky sends in, down to nothing deep under the roof.
   */
  light(at: Along, h: number, sun: Readonly<Vec> | undefined, up: Vec): number {
    const { p } = this;
    const { side, floor, depth, u } = at;
    const d = Math.abs(side);
    const rise = h - floor;
    if (depth < 8 || rise > depth * 0.97 || d > p.half * 1.5 + p.wall) return 1;
    const deep = this.under(u, side);
    if (deep > 0) return 0.5 * Math.max(0, 1 - deep / 190) ** 2;
    if (!sun) return 1;
    const high = dot(sun, up);
    if (high <= 0) return 0.5;
    const right = unit(cross(this.way(u), up));
    const across = dot(sun, right);
    // Follow the light back to the rim on the sunny side.
    const gap = p.half + p.wall * 0.8 - side * Math.sign(across);
    const lift = rise + (Math.max(0, gap) * high) / Math.max(0.02, Math.abs(across));
    return 0.5 + 0.5 * smoothstep(depth * 0.86, depth * 1.06, lift);
  }

  private line: GateSpot[] | null = null;
  /** Where gates hang for a race, first to last. Fixed, so times can be compared. */
  get gates(): GateSpot[] {
    if (this.line) return this.line;
    const rng = new Rng(this.p.seed ^ 0x6c8e9cf5);
    const canyon = this.p.kind === 'canyon';
    const out: GateSpot[] = [];
    const last = this.count - 1 - (canyon ? 9 : 5);
    for (let u = canyon ? 9 : 6; u <= last; u += rng.range(7.2, 9.6)) {
      const wander = canyon ? 24 : 13;
      out.push({
        u,
        side: rng.range(-wander, wander),
        rise: canyon ? rng.range(52, 118) : rng.range(46, 60),
      });
    }
    this.line = out;
    return out;
  }

  private made: Prop[] | null = null;
  /** What stands and grows along the way, the same every time. In order along the line. */
  get props(): Prop[] {
    if (this.made) return this.made;
    const rng = new Rng(this.p.seed ^ 0x1f3a77);
    const { half, roofs } = this.p;
    const out: Prop[] = [];
    const { gates } = this;
    const gap = (u: number) => Math.min(...gates.map((g) => Math.abs(g.u - u)));
    let hand = 1;
    // Bridges of rock across the way, between gates rather than on them.
    if (this.p.kind === 'canyon')
      for (let u = 17; u < this.count - 15; u += rng.range(26, 46)) {
        let best = u;
        for (let k = -4; k <= 4; k++) if (gap(u + k) > gap(best)) best = u + k;
        out.push({
          part: `rib_${rng.chance(0.65) ? 0 : 1}`,
          u: best,
          side: 0,
          roof: false,
          scale: rng.range(1.5, 1.7),
          spin: 0,
          lean: 0,
          light: 0,
        });
      }
    for (const [a, b] of roofs) {
      for (let u = a + 0.9; u < b - 0.7; u += rng.range(1.5, 2.9)) {
        hand = rng.chance(0.75) ? -hand : hand;
        const n = rng.int(3, 6);
        for (let i = 0; i < n; i++)
          out.push({
            part: `crystal_${i ? rng.int(0, 1) : 2}`,
            u: u + rng.range(-0.2, 0.2),
            side: hand * half * rng.range(0.86, 1.08),
            roof: false,
            scale: i ? rng.range(0.5, 0.95) : rng.range(0.85, 1.2),
            spin: rng.range(0, 6.28),
            lean: rng.range(0.15, 0.7),
            light: i ? 0 : 1,
          });
      }
      for (let u = a + 0.5; u < b - 0.4; u += rng.range(0.55, 1.6)) {
        const n = rng.int(1, 3);
        for (let i = 0; i < n; i++) {
          const at = u + rng.range(-0.3, 0.3);
          // Not in the mouth of a gate.
          if (gap(at) < 0.55) continue;
          out.push({
            part: `spike_${rng.int(0, 2)}`,
            u: at,
            side: half * rng.range(0.16, 0.86) * (rng.chance(0.5) ? 1 : -1),
            roof: true,
            scale: rng.range(0.6, 1.15),
            spin: rng.range(0, 6.28),
            lean: rng.range(0, 0.1),
            light: 0,
          });
        }
      }
    }
    this.made = out.sort((p, q) => p.u - q.u);
    return out;
  }

  /** Glow from the crystals at a point near the line, given its height above the floor. */
  glow(at: Along, rise: number): number {
    if (!this.p.roofs.length) return 0;
    const { props } = this;
    const { u, side } = at;
    // First prop within reach, found by halving.
    let lo = 0;
    let hi = props.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (props[m]!.u < u - 2.2) lo = m + 1;
      else hi = m;
    }
    let sum = 0;
    for (let i = lo; i < props.length && props[i]!.u < u + 2.2; i++) {
      const q = props[i]!;
      if (!q.light) continue;
      const along = (q.u - u) * this.p.step;
      const d2 = along * along + (q.side * 0.85 - side) ** 2 + (rise - 14) ** 2;
      sum += Math.max(0, 1 - d2 / 58000) ** 2 / (1 + d2 / 900);
    }
    return Math.min(1, sum);
  }
}

/** A gate: metres to the side of the line, and above the floor. */
export interface GateSpot {
  u: number;
  side: number;
  rise: number;
}

/** Something standing on the floor or hanging from the roof of a cave. */
export interface Prop {
  part: string;
  u: number;
  side: number;
  roof: boolean;
  scale: number;
  spin: number;
  lean: number;
  light: number;
}

const far = (s: { x: number; y: number; z: number; r2: number }, x: number, y: number, z: number) =>
  (x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2 > s.r2;
const mix = (list: number[], i: number, t: number) => list[i]! * (1 - t) + list[i + 1]! * t;
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly [number, number, number], b: Vec) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec): Vec => scale(a, 1 / Math.max(1e-12, Math.hypot(...a)));
/** Turns a vector about a unit axis. */
function rotate(v: Vec, axis: Vec, angle: number): Vec {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
}
