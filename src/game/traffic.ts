import { Quaternion, Vector3 } from 'three';
import { clamp, damp } from '../core/math.ts';
import { lookAlong, type Npc } from './combat.ts';
import type { Game } from './game.ts';
import type { OutpostView, StationView } from './places.ts';
import type { Rock } from './rocks.ts';
import { Autoland } from './travel.ts';

type Brain = NonNullable<Npc['brain']>;
const UP = new Vector3(0, 1, 0);
const BLUE: [number, number, number] = [0.6, 1.2, 3];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
const spread = (r: number) =>
  new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(r * 2);

/** Moves a slow ship like the mass it is. Returns the distance left. */
export function glide(
  n: Npc,
  to: Vector3,
  look: Vector3 | null,
  top: number,
  dt: number,
  up = UP,
): number {
  const c = n.craft;
  const rel = to.clone().sub(c.pos);
  const d = rel.length();
  const want = rel.setLength(Math.min(top, d * 0.4));
  c.vel.lerp(want, damp(0.7, dt));
  c.pos.addScaledVector(c.vel, dt);
  const dir = look ? look.clone().sub(c.pos) : c.vel.clone();
  if (dir.lengthSq() > 4) c.rot.slerp(lookAlong(dir.normalize(), up), damp(look ? 0.8 : 1.4, dt));
  const pace = c.vel.length() / Math.max(top, 1);
  c.thrust += (clamp(pace * 0.7 + 0.08, 0, 1) - c.thrust) * damp(2, dt);
  c.hover += ((look ? 0.35 : 0.05) - c.hover) * damp(2, dt);
  c.boosting *= 1 - damp(3, dt);
  return d;
}

/** Everyone else out there, going about their day near the player. */
export class Traffic {
  private pass = 25;
  private readonly settled = new Set<string>();

  constructor(private readonly g: Game) {}

  reset(): void {
    this.settled.clear();
    this.pass = rnd(15, 35);
  }

  /** A ship drops out of a fold with a flash, right where it is wanted. */
  foldIn(n: Npc, at: Vector3, face: Vector3, speed = 160): void {
    const c = n.craft;
    const dir = face.clone().normalize();
    const then = n.brain;
    let t = 0;
    n.busy = true;
    c.model.root.visible = false;
    n.brain = (_, dt) => {
      if (t === 0) {
        c.model.root.visible = true;
        c.rot.copy(lookAlong(dir, UP));
      }
      t = Math.min(1, t + dt / 0.55);
      const left = 6000 * (1 - t) ** 3;
      c.pos.copy(at).addScaledVector(dir, -left);
      c.vel.copy(dir).multiplyScalar(speed);
      c.thrust = c.boosting = 1;
      this.g.fx.beam(
        at.clone().addScaledVector(dir, -6000),
        c.pos,
        [BLUE[0] * (1 - t), BLUE[1] * (1 - t), BLUE[2] * (1 - t)],
        c.radius * 0.25,
      );
      if (t < 1) return true;
      this.flash(n);
      n.busy = false;
      n.brain = then;
      return true;
    };
  }

  /** Runs up and folds away; the ship is gone afterwards. */
  foldOut(n: Npc): void {
    const c = n.craft;
    let t = 0;
    n.busy = true;
    n.brain = (_, dt) => {
      t += dt;
      c.thrust = c.boosting = 1;
      const dir = c.forward;
      const v = Math.max(60, c.vel.length()) + 60 * dt;
      c.vel.lerp(dir.clone().multiplyScalar(t < 1.6 ? v : 14000), damp(t < 1.6 ? 2 : 7, dt));
      c.pos.addScaledVector(c.vel, dt);
      if (t > 1.6 && t - dt <= 1.6) this.flash(n);
      if (t > 2.3) this.g.combat.remove(n);
      return true;
    };
  }

  flash(n: Npc): void {
    const c = n.craft;
    const { fx } = this.g;
    fx.puff('glow', c.pos, c.vel, c.radius * 3.4, 0.4, [0.55, 0.75, 1], 12, 0.5);
    fx.puff('ring', c.pos, c.vel, c.radius * 1.1, 0.8, [0.5, 0.75, 1], 4, 4);
    this.g.hear('arrive', c.pos, 7000, 0.7);
  }

  update(dt: number): void {
    const { g } = this;
    const { combat, craft: c } = g;
    for (const n of combat.npcs.slice()) {
      const mine = ['event', 'sortie', 'crew', 'job'].includes(n.tag);
      const far = mine ? 200000 : n.stance === 'civil' ? 24000 : 60000;
      if (n.craft.pos.distanceTo(c.pos) > far) combat.remove(n);
    }
    if (g.sortie || g.fold || g.jump || c.dead) return;
    const near = <T extends { at: Vector3 }>(list: T[], reach: number) =>
      list.find((x) => x.at.distanceTo(c.pos) < reach);
    const station = near(
      g.places.stations.map((view) => ({ view, at: view.station.position })),
      14000,
    );
    if (station) this.port(station.view);
    const town = near(
      [...g.places.outposts.values()].map((view) => ({ view, at: view.origin })),
      9000,
    );
    if (town) this.town(town.view);
    if (g.fields.field && g.fields.rocks.length && !g.jobs.active) this.diggers();
    if (station || town || c.landed || c.cruising || g.signals.scene || g.jobs.active) return;
    if (combat.hostiles.length || (g.ground && g.ground.altitude < 9000)) return;
    this.pass -= dt;
    if (this.pass > 0) return;
    this.pass = rnd(70, 150);
    this.convoy();
  }

  private count(tag: string): Npc[] {
    return this.g.combat.npcs.filter((n) => n.tag === tag);
  }

  // ------------------------------------------------------------------ stations

  private port(s: StationView): void {
    const { g } = this;
    const id = `port:${s.station.id}`;
    const here = this.count(id);
    // Whoever is already there when the player turns up did not just arrive.
    const first = !this.settled.has(id);
    this.settled.add(id);
    const w = (x: number, y: number, z: number) => g.places.fromStation(s, new Vector3(x, y, z));
    const out = new Vector3(0, 0, -1).applyQuaternion(s.station.rotation);
    const has = (role: Npc['role']) => here.filter((n) => n.role === role).length;
    if (has('patrol') < 2) {
      const k = has('patrol');
      const at = w(1400 - k * 260, 380 + k * 60, -1900);
      const n = g.combat.spawn('patrol', at, out);
      n.tag = id;
      n.home.copy(w(k ? -500 : 700, 640, -1500));
      if (!first) this.foldIn(n, at, out.clone().negate());
    }
    if (!has('freighter')) {
      const hold = w(-1500, 260, -2100);
      const from = w(-3300, 420, -5200);
      const n = g.combat.spawn('freighter', first ? hold : from, out);
      n.tag = id;
      n.brain = this.hold(hold, w(0, 0, -3000), rnd(90, 200));
      if (!first) this.foldIn(n, from, hold.clone().sub(from), 90);
      else n.craft.rot.copy(lookAlong(w(0, 0, -3000).sub(hold).normalize(), UP));
    }
    for (const pad of [1, 2]) {
      const tag = `${id}:${pad}`;
      if (this.count(tag).length) continue;
      const role = pad === 1 ? 'shuttle' : pick(['pilot', 'miner', 'shuttle'] as const);
      const look = role === 'pilot' ? pick(['mintaka', 'alnitak'] as const) : undefined;
      const from = w(rnd(-1600, 1600), rnd(200, 700), -4600);
      const n = g.combat.spawn(role, from, out.clone().negate(), look);
      n.tag = tag;
      n.brain = this.docker(s, pad, first);
      if (!first) this.foldIn(n, from, w(0, 0, -900).sub(from), 220);
    }
  }

  /** Waits off the station, then goes. */
  private hold(at: Vector3, look: Vector3, wait: number): Brain {
    let left = wait;
    return (n, dt) => {
      const d = glide(n, at, n.craft.pos.distanceTo(at) < 900 ? look : null, 70, dt);
      if (d < 60) left -= dt;
      if (left < 0) this.foldOut(n);
      return true;
    };
  }

  /** Comes in to a pad, stays a while and leaves again. */
  private docker(s: StationView, padIndex: number, parked: boolean): Brain {
    const { g } = this;
    const pad = new Vector3(...g.places.pads[padIndex]!.pos);
    const w = (x: number, y: number, z: number) => g.places.fromStation(s, new Vector3(x, y, z));
    const wait = w(padIndex === 1 ? -900 : 950, 330, -2500);
    const facing = s.station.rotation.clone();
    let phase: 'wait' | 'in' | 'down' | 'out' = parked ? 'down' : 'wait';
    let left = rnd(18, 70);
    let auto: Autoland | null = null;
    /** Nobody uses the bay mouth while the player is flying through it. */
    const clear = () => g.craft.landed || g.craft.pos.distanceTo(s.station.position) > 1700;
    return (n, dt) => {
      const c = n.craft;
      const clearance = -c.model.sidecar.groundY;
      const m = c.model;
      if (phase === 'wait') {
        const d = glide(n, wait, d2(c.pos, wait) < 500 ? w(0, 0, -600) : null, 220, dt);
        if (d < 500 && clear()) {
          const approach = new Vector3(pad.x * 0.3, 0, -850);
          auto = Autoland.station(s, c, pad, clearance, approach);
          m.gearDown = true;
          phase = 'in';
        }
      } else if (phase === 'in') {
        if (auto!.step(c, dt)) {
          phase = 'down';
          left = rnd(30, 90);
        }
      } else if (phase === 'down') {
        if (left > 0 || !c.landed) {
          c.pos.copy(w(pad.x, pad.y + clearance, pad.z));
          c.rot.copy(facing);
          c.vel.set(0, 0, 0);
          c.landed = g.places.ground(c.pos);
          m.gearDown = true;
          m.gear = 1;
          c.thrust *= 1 - damp(2, dt);
          c.hover *= 1 - damp(2, dt);
        }
        left -= dt;
        if (left < 0 && clear()) {
          c.landed = null;
          const side = padIndex === 1 ? -1 : 1;
          const at = (x: number, y: number, z: number, speed: number, face: Quaternion | null) => ({
            at: w(x, y, z),
            face,
            speed,
          });
          auto = new Autoland(
            [
              at(pad.x, pad.y + clearance + 15, pad.z, 9, facing),
              at(pad.x * 0.6, 0, -275, 45, facing),
              at(side * 160, 60, -1000, 190, null),
              at(side * 700, 260, -2900, 340, null),
            ],
            c,
          );
          g.hear('takeoff', c.pos, 500, 0.7);
          phase = 'out';
        }
      } else {
        if (c.pos.distanceTo(w(pad.x, pad.y, pad.z)) > 90) m.gearDown = false;
        if (auto!.step(c, dt)) this.foldOut(n);
      }
      return true;
    };
  }

  // --------------------------------------------------------------- settlements

  private town(o: OutpostView): void {
    const { g } = this;
    const tag = `town:${o.settlement.id}`;
    const here = this.count(tag);
    if (here.length >= 2) return;
    const up = UP.clone().applyQuaternion(o.rotation);
    const n0 = here.length;
    const role = n0 ? pick(['pilot', 'miner'] as const) : 'shuttle';
    const turn = rnd(0, 6.28);
    const ring = (a: number, r: number, h: number) =>
      new Vector3(Math.cos(a) * r, h, Math.sin(a) * r).applyQuaternion(o.rotation).add(o.origin);
    const r = rnd(500, 950) + n0 * 350;
    const h = rnd(140, 260) + n0 * 90;
    const n = g.combat.spawn(role, ring(turn, r, h), ring(turn + 1.5, r, h).sub(ring(turn, r, h)));
    n.tag = tag;
    let a = turn;
    let lift = 0;
    n.brain = (npc, dt) => {
      a += (dt * 75) / r;
      // Climb over whatever the ground does under the way ahead.
      const low = g.places.ground(npc.craft.pos)?.altitude ?? 999;
      lift += (Math.max(0, 110 - low + lift * 0.5) - lift) * damp(0.8, dt);
      glide(npc, ring(a + 0.35, r, h + lift), null, 110, dt, up);
      return true;
    };
  }

  // -------------------------------------------------------------------- fields

  private diggers(): void {
    const { g } = this;
    if (this.count('digger').length >= 2) return;
    const rock = pick(
      g.fields
        .around(g.craft.pos, 2600)
        .filter((r) => r.size > 14 && r.size < 80)
        .filter((r) => r.pos.distanceTo(g.craft.pos) > 500)
        .slice(0, 12),
    );
    if (!rock) return;
    const away = spread(1).normalize();
    const at = rock.pos.clone().addScaledVector(away, rock.size + 75);
    const n = g.combat.spawn('miner', at, away.negate());
    n.tag = 'digger';
    n.brain = this.dig(rock);
  }

  /** Works a rock with a beam, then looks for the next one. */
  dig(first: Rock): Brain {
    const { g } = this;
    let rock = first;
    let side = spread(1).normalize();
    let charge = 0;
    let cracks = 0;
    return (n, dt) => {
      const c = n.craft;
      const at = rock.pos.clone().addScaledVector(side, rock.size + 60);
      const d = glide(n, at, c.pos.distanceTo(at) < 260 ? rock.pos : null, 80, dt);
      const push = g.fields.collide(c.pos, c.radius * 0.5);
      if (push) c.pos.add(push.multiplyScalar(Math.min(1, dt * 4)));
      const facing = c.forward.dot(rock.pos.clone().sub(c.pos).normalize());
      if (d < 40 && facing > 0.97) {
        charge += dt;
        const from = c.toWorld(c.model.anchor(c.model.sidecar.anchors.mining ? 'mining' : 'gun_0'));
        const to = rock.pos
          .clone()
          .addScaledVector(from.clone().sub(rock.pos).normalize(), rock.size * 0.9);
        const on = charge % 7 < 5.4;
        if (on && c.pos.distanceTo(g.camera) < 6000) {
          const k = 0.8 + 0.2 * Math.sin(charge * 50);
          g.fx.beam(from, to, [5 * k, 2 * k, 0.5], 0.14);
          g.fx.beam(from, to, [1.4, 0.6, 0.15], 0.6);
          if (Math.random() < dt * 20) g.fx.impact(to, new Vector3(), [1, 0.7, 0.3], 1);
        }
        if (charge % 7 < dt && charge > 1) {
          cracks++;
          g.fx.dust(to, side, rock.size * 0.3, 8, [0.3, 0.28, 0.26]);
        }
      }
      if (cracks >= 3 || rock.left <= 0) {
        cracks = 0;
        charge = 0;
        const next = g.fields.around(c.pos, 1500).find((r) => r !== rock && r.size > 12);
        if (next) {
          rock = next;
          side = spread(1).normalize();
        } else this.foldOut(n);
      }
      return true;
    };
  }

  // --------------------------------------------------------------- open space

  /** A freighter and its escort cross ahead of the player and go on their way. */
  convoy(): void {
    const { g } = this;
    const c = g.craft;
    const f = c.forward;
    const right = new Vector3(1, 0, 0).applyQuaternion(c.rot);
    const s = Math.random() < 0.5 ? -1 : 1;
    const middle = c.pos
      .clone()
      .addScaledVector(c.vel, 14)
      .addScaledVector(f, 1500)
      .addScaledVector(c.up, rnd(-120, 260));
    const way = right.clone().multiplyScalar(-s).addScaledVector(f, rnd(-0.3, 0.5)).normalize();
    const start = middle.clone().addScaledVector(way, -1700);
    const end = middle.clone().addScaledVector(way, 16000);
    const up = c.up;
    const lead = g.combat.spawn('freighter', start, way);
    lead.tag = 'pass';
    let hailed = false;
    let t = 0;
    lead.brain = (n, dt) => {
      t += dt;
      const { pos } = n.craft;
      glide(n, end, null, 105, dt);
      if (!hailed && pos.distanceTo(g.craft.pos) < 1500) {
        hailed = true;
        g.comms.say('helloPilot', n.name, g.time, { gap: 600 });
      }
      if (t > 95 || pos.distanceTo(end) < 600) this.foldOut(n);
      return true;
    };
    this.foldIn(lead, start, way, 105);
    const wings = [
      ['patrol', right, 210, 60],
      ['patrol', right, -210, 60],
      ['shuttle', up, 150, -260],
    ] as const;
    for (const [role, axis, off, back] of wings) {
      const slot = () =>
        lead.craft.pos
          .clone()
          .addScaledVector(axis, off)
          .addScaledVector(way, back - 40);
      const n = g.combat.spawn(role, slot(), way);
      n.tag = 'pass';
      n.brain = (npc, dt) => {
        if (!g.combat.npcs.includes(lead)) {
          this.foldOut(npc);
          return true;
        }
        // Aim where the slot will be, so nobody trails behind.
        glide(npc, slot().addScaledVector(lead.craft.vel, 2.5), null, 260, dt);
        npc.home.copy(npc.craft.pos);
        return true;
      };
      this.foldIn(n, slot(), way, 105);
    }
  }
}

const d2 = (a: Vector3, b: Vector3) => a.distanceTo(b);
